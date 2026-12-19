-- Unsigned, source-backed procurement planning and independent developer bid review.
create table public.precon_procurement_drafts(
 id uuid primary key default gen_random_uuid(),engagement_id uuid not null references public.service_engagements(id) on delete restrict,
 scope_id uuid references public.service_package_scopes(id) on delete restrict,quote_version_id uuid not null references public.rfp_bid_versions(id) on delete restrict,
 package_code text not null check(length(btrim(package_code)) between 1 and 100),revision integer not null check(revision>0),
 title text not null check(length(btrim(title)) between 1 and 150),responsible_party text not null check(length(btrim(responsible_party)) between 1 and 150),
 earliest_on date,needed_on date,lead_workdays integer not null check(lead_workdays between 0 and 3650),status text not null check(status in ('draft','reviewed')),
 scope_gaps text not null check(length(btrim(scope_gaps)) between 1 and 2000),source_url text not null check(source_url ~* '^https?://[^[:space:]]+$'),
 quote_cents bigint not null check(quote_cents>=0),created_by uuid not null default auth.uid() references public.profiles(id),created_at timestamptz not null default now(),
 unique(engagement_id,package_code,revision),check(needed_on is null or earliest_on is null or needed_on>=earliest_on)
);
create function public.precon_quote_eligible(p_quote uuid,p_engagement uuid) returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.rfp_bid_versions q join public.bd_opportunities o on o.id=q.opportunity_id join public.service_engagements e on e.id=p_engagement and (e.opportunity_id=o.id or (e.project_id is not null and e.project_id=o.project_id))
 where q.id=p_quote and not exists(select 1 from public.rfp_bid_versions later where later.bidder_id=q.bidder_id and later.confirmed_at>q.confirmed_at)
 and (e.operating_company<>'AMH' or exists(select 1 from public.bd_quote_vendor_reviews r join public.bd_vendor_revisions v on v.id=r.vendor_revision_id where r.quote_version_id=q.id and r.valid_until>=current_date and r.coverage_pct>0 and v.status='reviewed' and v.operating_company=e.operating_company and v.qualification_expires_on>=current_date and not exists(select 1 from public.bd_vendor_revisions newer where newer.operating_company=v.operating_company and newer.vendor_key=v.vendor_key and (newer.created_at,newer.id)>(v.created_at,v.id)))))
$$;
revoke execute on function public.precon_quote_eligible(uuid,uuid) from public,anon;
grant execute on function public.precon_quote_eligible(uuid,uuid) to authenticated;
create function public.validate_precon_procurement() returns trigger language plpgsql set search_path='' as $$
declare total numeric;
begin
 if new.scope_id is not null and not exists(select 1 from public.service_package_scopes where id=new.scope_id and engagement_id=new.engagement_id) then raise exception 'Choose a scope from this engagement';end if;
 if not public.precon_quote_eligible(new.quote_version_id,new.engagement_id) then raise exception 'Choose a current confirmed same-site quote with valid company qualification';end if;
 select sum((line->>'amount')::numeric) into total from public.rfp_bid_versions q cross join lateral jsonb_array_elements(q.snapshot->'lines') line where q.id=new.quote_version_id;
 if total is null or total<0 then raise exception 'Confirmed quote total unavailable';end if;
 new.quote_cents:=round(total*100);return new;
end $$;
create trigger precon_procurement_validate before insert on public.precon_procurement_drafts for each row execute function public.validate_precon_procurement();
create trigger precon_procurement_immutable before update or delete on public.precon_procurement_drafts for each row execute function public.bd_manifest_immutable();
alter table public.precon_procurement_drafts enable row level security;
revoke all on public.precon_procurement_drafts from public,anon,authenticated;
grant select on public.precon_procurement_drafts to authenticated;
grant insert(engagement_id,scope_id,quote_version_id,package_code,revision,title,responsible_party,earliest_on,needed_on,lead_workdays,status,scope_gaps,source_url,quote_cents) on public.precon_procurement_drafts to authenticated;
create policy precon_procurement_internal on public.precon_procurement_drafts for all to authenticated using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid()=created_by);

create table public.precon_developer_bid_reviews(
 id uuid primary key default gen_random_uuid(),engagement_id uuid not null references public.service_engagements(id) on delete restrict,
 revision text not null check(length(btrim(revision)) between 1 and 100),comparison_basis text not null check(length(btrim(comparison_basis)) between 1 and 2000),
 quote_versions uuid[] not null check(cardinality(quote_versions) between 2 and 10),recommended_quote uuid references public.rfp_bid_versions(id) on delete restrict,
 rationale text not null check(length(btrim(rationale)) between 1 and 2000),scope_gaps text not null check(length(btrim(scope_gaps)) between 1 and 2000),
 source_url text not null check(source_url ~* '^https?://[^[:space:]]+$'),snapshot jsonb not null default '[]',created_at timestamptz not null default now(),created_by uuid not null default auth.uid() references public.profiles(id),unique(engagement_id,revision),check(recommended_quote is null or recommended_quote=any(quote_versions))
);
create function public.validate_developer_bid_review() returns trigger language plpgsql set search_path='' as $$
declare quote uuid;
declare package text;
begin
 if cardinality(new.quote_versions)<>(select count(distinct x) from unnest(new.quote_versions) x) then raise exception 'Select distinct quote versions';end if;
 foreach quote in array new.quote_versions loop
  if not public.precon_quote_eligible(quote,new.engagement_id) then raise exception 'Use current confirmed same-site qualified EPC quotes';end if;
 end loop;
 if (select count(distinct q.bidder_id) from public.rfp_bid_versions q where q.id=any(new.quote_versions))<>cardinality(new.quote_versions) then raise exception 'Compare distinct EPC bidders';end if;
 if (select count(distinct coalesce(q.snapshot#>>'{bidder,package}','')) from public.rfp_bid_versions q where q.id=any(new.quote_versions))<>1 then raise exception 'Compare bids covering the same package';end if;
 select jsonb_agg(jsonb_build_object('quote_id',q.id,'firm',q.snapshot#>>'{bidder,firm}','package',q.snapshot#>>'{bidder,package}','confirmed_on',q.confirmed_at::date,'amount_cents',
     (select round(sum((line->>'amount')::numeric)*100) from jsonb_array_elements(q.snapshot->'lines') line),'recommended',q.id=new.recommended_quote)) into new.snapshot
 from public.rfp_bid_versions q where q.id=any(new.quote_versions);
 return new;
end $$;
create trigger developer_bid_review_validate before insert on public.precon_developer_bid_reviews for each row execute function public.validate_developer_bid_review();
create trigger developer_bid_review_immutable before update or delete on public.precon_developer_bid_reviews for each row execute function public.bd_manifest_immutable();
alter table public.precon_developer_bid_reviews enable row level security;
revoke all on public.precon_developer_bid_reviews from public,anon,authenticated;
grant select on public.precon_developer_bid_reviews to authenticated;
grant insert(engagement_id,revision,comparison_basis,quote_versions,recommended_quote,rationale,scope_gaps,source_url) on public.precon_developer_bid_reviews to authenticated;
create policy developer_bid_review_internal on public.precon_developer_bid_reviews for all to authenticated using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid()=created_by);

create or replace function public.precon_schedule_sources(p_engagement uuid)
returns table(key text,label text,kind text,duration integer,start_on date,due_on date,source_url text,dependencies text[],crew_pool text,crew_count integer,fingerprint text)
language sql stable security invoker set search_path='' as $$
 with e as (select * from public.service_engagements where id=p_engagement and public.current_user_role()::text='phil'),
 opp as (select o.id from public.bd_opportunities o join e on e.opportunity_id=o.id or (e.project_id is not null and e.project_id=o.project_id))
 select 'scope/'||w.scope_id||'/'||w.module_id,w.label,'scope',null::integer,null::date,w.due_on,coalesce(w.evidence_url,s.review_source),
 array(select 'scope/'||w.scope_id||'/'||d from unnest(w.dependency_ids) d),null::text,null::integer,md5(to_jsonb(w)::text)
 from public.service_scope_work w join public.service_package_scopes s on s.id=w.scope_id join e on e.id=s.engagement_id
 union all select 'permit/'||p.id,p.title,'permit',p.review_days+p.owner_extra_cycles*(p.review_days+p.turnaround_days),p.start_on,p.target_on,p.research_url,
 array(select 'permit/'||d.predecessor_id from public.service_permit_dependencies d where d.permit_id=p.id),null,null,md5(to_jsonb(p)::text||coalesce((select string_agg(d.predecessor_id::text,',' order by d.predecessor_id) from public.service_permit_dependencies d where d.permit_id=p.id),'')||coalesce((select public.current_utility_revision(c.id)::text from public.service_interconnection_cases c where c.permit_id=p.id),'')||coalesce((select string_agg(ev.id::text,',' order by ev.id) from public.service_utility_events ev join public.service_interconnection_cases c on c.id=ev.case_id where c.permit_id=p.id),''))
 from public.service_permits p join e on e.id=p.engagement_id
 union all select 'drawing/'||d.id,d.document_code||' '||d.title||' · '||d.revision,'drawing',null,null,d.due_on,d.source_url,'{}',null,null,md5(to_jsonb(d)::text)
 from public.engineering_deliverable_revisions d join e on e.id=d.engagement_id where d.status<>'superseded'
 union all select 'crew/'||c.id,'Crew estimate '||c.revision,'crew',c.workdays,c.schedule_start,null,c.source_url,'{}',c.crew_version_id::text,c.crew_count,md5(to_jsonb(c)::text||to_jsonb(l)::text)
 from public.crew_estimate_versions c join opp on opp.id=c.opportunity_id join public.crew_estimate_publications pub on pub.estimate_id=c.id join public.bid_sheet_lines l on l.id=c.line_id and l.carry_bidder_id=pub.bidder_id
 union all select 'quote/'||q.id,coalesce(q.snapshot#>>'{bidder,firm}','Confirmed quote')||' · '||q.confirmed_at::date,'quote',null,null,null,r.review_source,'{}',null,null,md5(to_jsonb(q)::text||to_jsonb(r)::text)
 from public.rfp_bid_versions q join opp on opp.id=q.opportunity_id join lateral (select * from public.bd_quote_vendor_reviews rev where rev.quote_version_id=q.id and rev.valid_until>=current_date order by rev.created_at desc limit 1) r on true
 union all select 'procurement/'||d.id,d.title||' · '||d.revision,'procurement',d.lead_workdays,d.earliest_on,d.needed_on,d.source_url,'{}',null,null,md5(to_jsonb(d)::text)
 from public.precon_procurement_drafts d join e on e.id=d.engagement_id where d.status='reviewed' and public.precon_quote_eligible(d.quote_version_id,d.engagement_id)
 and not exists(select 1 from public.precon_procurement_drafts later where later.engagement_id=d.engagement_id and later.package_code=d.package_code and later.revision>d.revision)
$$;
-- Owner-facing handoff retains procurement status and reviewed developer recommendation.
create function public.finalize_precon_procurement_handoff() returns trigger language plpgsql set search_path='' as $$
declare pending integer;
declare summary jsonb;
declare recommendation public.precon_developer_bid_reviews%rowtype;
begin
 select count(*) filter(where d.status<>'reviewed' or not public.precon_quote_eligible(d.quote_version_id,d.engagement_id)),
   coalesce(jsonb_agg(jsonb_build_object('package',d.package_code,'title',d.title,'status',d.status,'needed_on',d.needed_on,'lead_workdays',d.lead_workdays) order by d.package_code),'[]')
 into pending,summary from public.precon_procurement_drafts d where d.engagement_id=new.engagement_id and not exists(select 1 from public.precon_procurement_drafts later where later.engagement_id=d.engagement_id and later.package_code=d.package_code and later.revision>d.revision);
 new.snapshot:=new.snapshot||jsonb_build_object('procurement',summary,'pending_procurement',coalesce(pending,0));
 if pending>0 then new.snapshot:=jsonb_set(new.snapshot,'{readiness}','"blocked"');end if;
 if new.snapshot->>'perspective'='developer' then
  select * into recommendation from public.precon_developer_bid_reviews where engagement_id=new.engagement_id order by created_at desc,id desc limit 1;
  if recommendation.id is not null then
   if exists(select 1 from unnest(recommendation.quote_versions) quote where not public.precon_quote_eligible(quote,new.engagement_id)) then
    new.snapshot:=new.snapshot||jsonb_build_object('developer_review_current',false,'readiness','blocked');
   else
    new.snapshot:=new.snapshot||jsonb_build_object('developer_review_current',true,'developer_bid_review',jsonb_build_object('revision',recommendation.revision,'comparison_basis',recommendation.comparison_basis,'rationale',recommendation.rationale,'scope_gaps',recommendation.scope_gaps,'bids',recommendation.snapshot));
   end if;
  end if;
 end if;
 return new;
end $$;
create trigger zzzz_precon_procurement_handoff before insert on public.preaward_handoff_versions for each row execute function public.finalize_precon_procurement_handoff();

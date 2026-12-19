-- Reviewed engineering resource and partner quote basis, without creating an external commitment.
create table public.engineering_work_basis(
 id uuid primary key default gen_random_uuid(),deliverable_id uuid not null references public.engineering_deliverable_revisions(id) on delete restrict,
 revision integer not null check(revision>0),assignment_id uuid not null references public.engineering_assignments(id) on delete restrict,
 planning_hours numeric(12,2) check(planning_hours>=0),workdays integer not null check(workdays between 0 and 3650),
 earliest_on date,predecessor_ids uuid[] not null default '{}' check(cardinality(predecessor_ids)<=20),
 partner_quote_cents bigint check(partner_quote_cents between 0 and 100000000000),partner_quote_url text check(partner_quote_url ~* '^https?://[^[:space:]]+$'),
 assumptions text not null check(length(btrim(assumptions)) between 1 and 2000),review_url text not null check(review_url ~* '^https?://[^[:space:]]+$'),
 created_at timestamptz not null default now(),created_by uuid not null default auth.uid() references public.profiles(id),
 unique(deliverable_id,revision),check((partner_quote_cents is null)=(partner_quote_url is null))
);
create function public.validate_engineering_work_basis() returns trigger language plpgsql set search_path='' as $$
declare d public.engineering_deliverable_revisions%rowtype;
begin
 select * into d from public.engineering_deliverable_revisions where id=new.deliverable_id;
 if d.id is null or d.status='superseded' or not exists(select 1 from public.engineering_assignments a where a.id=new.assignment_id and a.engagement_id=d.engagement_id and a.discipline=d.discipline and a.reviewer_role in ('lead','partner','eor')) then raise exception 'Choose the same-site assigned discipline and current drawing revision';end if;
 if new.partner_quote_cents is not null and not exists(select 1 from public.engineering_assignments a where a.id=new.assignment_id and a.partner_org is not null) then raise exception 'Record the assigned partner before retaining a partner quote';end if;
 if new.deliverable_id=any(new.predecessor_ids) or cardinality(new.predecessor_ids)<>(select count(distinct p) from unnest(new.predecessor_ids) p) or exists(select 1 from unnest(new.predecessor_ids) p where not exists(select 1 from public.engineering_deliverable_revisions prior where prior.id=p and prior.engagement_id=d.engagement_id and prior.status<>'superseded')) then raise exception 'Drawing prerequisites must be distinct current same-site revisions';end if;
 return new;
end $$;
create trigger engineering_work_basis_validate before insert on public.engineering_work_basis for each row execute function public.validate_engineering_work_basis();
create trigger engineering_work_basis_immutable before update or delete on public.engineering_work_basis for each row execute function public.bd_manifest_immutable();
alter table public.engineering_work_basis enable row level security;
revoke all on public.engineering_work_basis from public,anon,authenticated;
grant select on public.engineering_work_basis to authenticated;
grant insert(deliverable_id,revision,assignment_id,planning_hours,workdays,earliest_on,predecessor_ids,partner_quote_cents,partner_quote_url,assumptions,review_url) on public.engineering_work_basis to authenticated;
create policy engineering_work_basis_internal on public.engineering_work_basis for all to authenticated using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid()=created_by);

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
 union all select 'drawing/'||d.id,d.document_code||' '||d.title||' · '||d.revision,'drawing',basis.workdays,basis.earliest_on,d.due_on,coalesce(basis.review_url,d.source_url),array(select 'drawing/'||p from unnest(basis.predecessor_ids) p),null,null,md5(to_jsonb(d)::text||coalesce(to_jsonb(basis)::text,''))
 from public.engineering_deliverable_revisions d join e on e.id=d.engagement_id left join lateral (select * from public.engineering_work_basis b where b.deliverable_id=d.id order by b.revision desc limit 1) basis on true where d.status<>'superseded'
 union all select 'crew/'||c.id,'Crew estimate '||c.revision,'crew',c.workdays,c.schedule_start,null,c.source_url,'{}',c.crew_version_id::text,c.crew_count,md5(to_jsonb(c)::text||to_jsonb(l)::text)
 from public.crew_estimate_versions c join opp on opp.id=c.opportunity_id join public.crew_estimate_publications pub on pub.estimate_id=c.id join public.bid_sheet_lines l on l.id=c.line_id and l.carry_bidder_id=pub.bidder_id
 union all select 'quote/'||q.id,coalesce(q.snapshot#>>'{bidder,firm}','Confirmed quote')||' · '||q.confirmed_at::date,'quote',null,null,null,r.review_source,'{}',null,null,md5(to_jsonb(q)::text||to_jsonb(r)::text)
 from public.rfp_bid_versions q join opp on opp.id=q.opportunity_id join lateral (select * from public.bd_quote_vendor_reviews rev where rev.quote_version_id=q.id and rev.valid_until>=current_date order by rev.created_at desc limit 1) r on true
 union all select 'procurement/'||d.id,d.title||' · '||d.revision,'procurement',d.lead_workdays,d.earliest_on,d.needed_on,d.source_url,'{}',null,null,md5(to_jsonb(d)::text)
 from public.precon_procurement_drafts d join e on e.id=d.engagement_id where d.status='reviewed' and public.precon_quote_eligible(d.quote_version_id,d.engagement_id)
 and not exists(select 1 from public.precon_procurement_drafts later where later.engagement_id=d.engagement_id and later.package_code=d.package_code and later.revision>d.revision)
$$;

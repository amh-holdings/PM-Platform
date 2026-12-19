-- Internal source-backed schedule revisions; no construction project is needed.
create function public.precon_schedule_sources(p_engagement uuid)
returns table(key text,label text,kind text,duration integer,start_on date,due_on date,source_url text,dependencies text[],crew_pool text,crew_count integer,fingerprint text)
language sql stable security invoker set search_path='' as $$
 with e as (select * from public.service_engagements where id=p_engagement and public.current_user_role()::text='phil'),
 opp as (select o.id from public.bd_opportunities o join e on e.opportunity_id=o.id or (e.project_id is not null and e.project_id=o.project_id))
 select 'scope/'||w.scope_id||'/'||w.module_id,w.label,'scope',null::integer,null::date,w.due_on,coalesce(w.evidence_url,s.review_source),
 array(select 'scope/'||w.scope_id||'/'||d from unnest(w.dependency_ids) d),null::text,null::integer,md5(to_jsonb(w)::text)
 from public.service_scope_work w join public.service_package_scopes s on s.id=w.scope_id join e on e.id=s.engagement_id
 union all select 'permit/'||p.id,p.title,'permit',p.review_days+p.owner_extra_cycles*(p.review_days+p.turnaround_days),p.start_on,p.target_on,p.research_url,
 array(select 'permit/'||d.predecessor_id from public.service_permit_dependencies d where d.permit_id=p.id),null,null,md5(to_jsonb(p)::text||coalesce((select string_agg(d.predecessor_id::text,',' order by d.predecessor_id) from public.service_permit_dependencies d where d.permit_id=p.id),''))
 from public.service_permits p join e on e.id=p.engagement_id
 union all select 'drawing/'||d.id,d.document_code||' '||d.title||' · '||d.revision,'drawing',null,null,d.due_on,d.source_url,'{}',null,null,md5(to_jsonb(d)::text)
 from public.engineering_deliverable_revisions d join e on e.id=d.engagement_id where d.status<>'superseded'
 union all select 'crew/'||c.id,'Crew estimate '||c.revision,'crew',c.workdays,c.schedule_start,null,c.source_url,'{}',c.crew_version_id::text,c.crew_count,md5(to_jsonb(c)::text||to_jsonb(l)::text)
 from public.crew_estimate_versions c join opp on opp.id=c.opportunity_id join public.crew_estimate_publications pub on pub.estimate_id=c.id join public.bid_sheet_lines l on l.id=c.line_id and l.carry_bidder_id=pub.bidder_id
 union all select 'quote/'||q.id,coalesce(q.snapshot#>>'{bidder,firm}','Confirmed quote')||' · '||q.confirmed_at::date,'quote',null,null,null,r.review_source,'{}',null,null,md5(to_jsonb(q)::text||to_jsonb(r)::text)
 from public.rfp_bid_versions q join opp on opp.id=q.opportunity_id join lateral (select * from public.bd_quote_vendor_reviews rev where rev.quote_version_id=q.id and rev.valid_until>=current_date order by rev.created_at desc limit 1) r on true
$$;
revoke execute on function public.precon_schedule_sources(uuid) from public,anon;
grant execute on function public.precon_schedule_sources(uuid) to authenticated;
create table public.precon_schedule_versions(
 id uuid primary key default gen_random_uuid(),engagement_id uuid not null references public.service_engagements(id) on delete restrict,
 revision text not null check(length(btrim(revision)) between 1 and 60),start_on date not null,work_week integer not null check(work_week in (5,6)),
 nonworking_dates date[] not null default '{}' check(cardinality(nonworking_dates)<=100),recovery_dates date[] not null default '{}' check(cardinality(recovery_dates)<=100),
 tasks jsonb not null check(jsonb_typeof(tasks)='array' and jsonb_array_length(tasks) between 1 and 200),source_snapshot jsonb not null check(jsonb_typeof(source_snapshot)='array'),
 forecast jsonb not null check(jsonb_typeof(forecast)='array' and jsonb_array_length(forecast)=jsonb_array_length(tasks)),weeks jsonb not null check(jsonb_typeof(weeks)='object'),
 review_url text not null check(review_url ~* '^https?://[^[:space:]]+$'),created_by uuid not null default auth.uid() references public.profiles(id),created_at timestamptz not null default now(),
 unique(engagement_id,revision),check(not(nonworking_dates&&recovery_dates))
);
create function public.validate_precon_schedule_sources() returns trigger language plpgsql set search_path='' as $$
declare item jsonb;
begin
 if public.current_user_role()::text is distinct from 'phil' then raise exception 'Not authorized';end if;
 for item in select value from jsonb_array_elements(new.tasks) loop
  if item->>'source_key' is not null and not exists(select 1 from public.precon_schedule_sources(new.engagement_id) s join jsonb_array_elements(new.source_snapshot) snap on snap->>'key'=s.key and snap->>'fingerprint'=s.fingerprint where s.key=item->>'source_key') then raise exception 'Schedule source changed or belongs to another site';end if;
 end loop;
 return new;
end $$;
create trigger precon_schedule_validate before insert on public.precon_schedule_versions for each row execute function public.validate_precon_schedule_sources();
create trigger precon_schedule_immutable before update or delete on public.precon_schedule_versions for each row execute function public.bd_manifest_immutable();
alter table public.precon_schedule_versions enable row level security;
revoke all on public.precon_schedule_versions from public,anon,authenticated;
grant select on public.precon_schedule_versions to authenticated;
grant insert(engagement_id,revision,start_on,work_week,nonworking_dates,recovery_dates,tasks,source_snapshot,forecast,weeks,review_url) on public.precon_schedule_versions to authenticated;
create policy precon_schedule_internal on public.precon_schedule_versions for all to authenticated using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid()=created_by);
-- Financial scenarios retain the schedule revision used for their monthly allocation.
alter table public.preaward_financial_versions add column schedule_version_id uuid references public.precon_schedule_versions(id) on delete restrict;
grant insert(schedule_version_id) on public.preaward_financial_versions to authenticated;
create function public.precon_schedule_is_current(p_schedule uuid,p_engagement uuid) returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.precon_schedule_versions s where s.id=p_schedule and s.engagement_id=p_engagement and not exists(
  select 1 from jsonb_array_elements(s.source_snapshot) old where not exists(select 1 from public.precon_schedule_sources(p_engagement) current_source where current_source.key=old->>'key' and current_source.fingerprint=old->>'fingerprint')))
$$;
revoke execute on function public.precon_schedule_is_current(uuid,uuid) from public,anon;
grant execute on function public.precon_schedule_is_current(uuid,uuid) to authenticated;
create function public.validate_finance_schedule_version() returns trigger language plpgsql set search_path='' as $$
begin
 if new.schedule_version_id is not null and not public.precon_schedule_is_current(new.schedule_version_id,new.engagement_id) then raise exception 'Schedule revision is stale or belongs to another engagement';end if;
 return new;
end $$;
create trigger finance_schedule_version_validate before insert on public.preaward_financial_versions for each row execute function public.validate_finance_schedule_version();
create function public.finalize_precon_schedule_handoff() returns trigger language plpgsql set search_path='' as $$
declare finance public.preaward_financial_versions%rowtype;
declare engagement public.service_engagements%rowtype;
declare schedule public.precon_schedule_versions%rowtype;
declare ready boolean;
begin
 select * into finance from public.preaward_financial_versions where id=new.financial_version_id;
 select * into engagement from public.service_engagements where id=new.engagement_id;
 if finance.schedule_version_id is not null then
  select * into schedule from public.precon_schedule_versions where id=finance.schedule_version_id;
  ready:=public.precon_schedule_is_current(finance.schedule_version_id,new.engagement_id);
  new.snapshot:=new.snapshot||jsonb_build_object('schedule_ready',ready,'schedule_revision',schedule.revision,'schedule',
    (select coalesce(jsonb_agg(jsonb_build_object('label',item->>'label','phase',item->>'phase','start',item->>'start','finish',item->>'finish','critical',item->'critical')),'[]') from jsonb_array_elements(schedule.forecast) item));
  if not ready then new.snapshot:=jsonb_set(new.snapshot,'{readiness}','"blocked"');end if;
 elsif engagement.engagement_type='rapid_precon' and ('sourcing'=any(engagement.service_codes) or finance.perspective='epc') then
  new.snapshot:=new.snapshot||jsonb_build_object('schedule_ready',false,'readiness','blocked');
 end if;
 if engagement.engagement_type='rapid_precon' and finance.perspective='epc' and (finance.proposal_source_id is null or not exists(select 1 from public.bd_proposal_drafts p where p.id=finance.proposal_source_id and p.opportunity_id=engagement.opportunity_id and p.status in ('approved','submitted') and round(p.price*100)=finance.owner_budget_cents)) then
  new.snapshot:=new.snapshot||jsonb_build_object('proposal_ready',false,'readiness','blocked');
 end if;
 return new;
end $$;
create trigger zz_precon_schedule_handoff before insert on public.preaward_handoff_versions for each row execute function public.finalize_precon_schedule_handoff();

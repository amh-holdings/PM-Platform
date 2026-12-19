-- Time observations are retained with the existing capacity/fee history.
alter table public.service_retainer_usage
 add column actual_human_hours numeric(12,2) check(actual_human_hours between 0 and 1000000),
 add column completed_on date check(completed_on<=current_date),
 add column rework_rounds integer check(rework_rounds between 0 and 1000),
 add constraint capacity_actual_time_only check(actual_units is not null or num_nonnulls(actual_human_hours,completed_on,rework_rounds)=0);
grant insert(actual_human_hours,completed_on,rework_rounds) on public.service_retainer_usage to authenticated;

create table public.service_team_availability (
 id uuid primary key default gen_random_uuid(),
 operating_company text not null check(operating_company in ('AHC','AMH')),
 period_month date not null check(extract(day from period_month)=1),
 person text not null check(length(btrim(person)) between 1 and 150),
 revision integer not null check(revision>0),
 available_hours numeric(10,2) not null check(available_hours between 0 and 1000),
 source_url text not null check(source_url ~* '^https?://[^[:space:]]+$'),
 created_by uuid not null default auth.uid() references public.profiles(id),
 created_at timestamptz not null default now()
);
create unique index service_team_availability_revision on public.service_team_availability(operating_company,period_month,lower(btrim(person)),revision);
create trigger service_team_availability_immutable before update or delete on public.service_team_availability
 for each row execute function public.bd_manifest_immutable();
alter table public.service_team_availability enable row level security;
revoke all on public.service_team_availability from public,anon,authenticated;
grant select on public.service_team_availability to authenticated;
grant insert(operating_company,period_month,person,revision,available_hours,source_url) on public.service_team_availability to authenticated;
create policy service_team_availability_internal on public.service_team_availability for all to authenticated
 using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid()=created_by);
create function public.service_team_capacity_snapshot(p_company text,p_period date)
returns table(person text,available_hours numeric,forecast_hours numeric,recorded_human_hours numeric,unknown_tasks bigint,assignments bigint)
language plpgsql stable set search_path='' as $$
begin
 if auth.uid() is null or public.current_user_role()::text is distinct from 'phil' then raise exception 'Not authorized.';end if;
 return query
 with latest as (
   select distinct on(lower(btrim(a.person))) lower(btrim(a.person)) as key,a.person,a.available_hours
   from public.service_team_availability a where a.operating_company=p_company and a.period_month=p_period
   order by lower(btrim(a.person)),a.revision desc
 ), workload as (
   select lower(btrim(plan.assigned_to)) as key,min(plan.assigned_to) as person,
     sum(case when actual.id is not null then null else coalesce(plan.assisted_hours,case when entitlement.unit='hours' then plan.planned_units end) end) as forecast_hours,
     sum(actual.actual_human_hours) as recorded_human_hours,
     count(*) filter(where case when actual.id is not null then actual.actual_human_hours is null
       else coalesce(plan.assisted_hours,case when entitlement.unit='hours' then plan.planned_units end) is null end) as unknown_tasks,
     count(*) as assignments
   from public.service_retainer_usage plan
   join public.service_retainer_entitlements entitlement on entitlement.id=plan.entitlement_id
   join public.service_engagements eng on eng.id=plan.engagement_id
   left join public.service_retainer_usage actual on actual.plan_id=plan.id
   where eng.operating_company=p_company and plan.period_month=p_period and plan.planned_units is not null
   group by lower(btrim(plan.assigned_to))
 )
 select coalesce(latest.person,workload.person),latest.available_hours,workload.forecast_hours,workload.recorded_human_hours,
   coalesce(workload.unknown_tasks,0),coalesce(workload.assignments,0)
 from latest full join workload on latest.key=workload.key order by coalesce(latest.person,workload.person);
end
$$;
revoke execute on function public.service_team_capacity_snapshot(text,date) from public,anon;
grant execute on function public.service_team_capacity_snapshot(text,date) to authenticated;

-- Additional reviewed overhead assumption and actual cost category.
alter table public.service_fee_revisions add column overhead_cents bigint check(overhead_cents between 0 and 100000000000);
grant insert(overhead_cents) on public.service_fee_revisions to authenticated;
alter table public.service_actual_costs drop constraint service_actual_costs_kind_check;
alter table public.service_actual_costs add constraint service_actual_costs_kind_check check(kind in ('labor','partner','other','overhead'));

create or replace function public.portfolio_delivery_snapshot(p_portfolio uuid,p_company text)
returns jsonb
language sql stable security invoker set search_path=''
as $$
with scoped as (
  select distinct on (coalesce(o.project_id,o.id))
    o.id, o.name, o.stage, o.project_id, e.id as engagement_id,
    coalesce(e.engagement_type,'epc') as engagement_type,coalesce(e.service_codes,array[]::text[]) as services
  from public.bd_opportunities o
  left join lateral (
    select s.* from public.service_engagements s where s.opportunity_id=o.id or s.project_id=o.project_id
    order by (s.opportunity_id=o.id) desc nulls last,s.id limit 1
  ) e on true
  where o.portfolio_id=p_portfolio and p_company in ('AHC','AMH')
    and coalesce(e.operating_company,'AHC')=p_company
    and public.current_user_role()::text='phil'
  order by coalesce(o.project_id,o.id), (e.id is not null) desc, o.id
), sites as (
  select s.*,
    f.fee_cents,f.budget_cents,f.approved_pending,c.actual_cents,b.owner_budget_cents,
    (round(p.contract_value*100))::text as contract_cents,
    case when p_company='AHC' then cc.estimate_cents end as epc_estimate_cents,
    case when p_company='AHC' then cc.actual_cents end as epc_actual_cents,
    d.deliverable_count,d.deliverable_issued,pr.permit_count,pr.permit_ready,pr.permit_approved,pr.permit_revisions,
    sc.milestone_count,sc.milestone_complete,sc.next_milestone,sc.delayed_milestones,
    m.work_count,m.verified_work,m.blocked_work,coalesce(m.scope_verified,false) scope_verified,r.open_risks,eng.open_issues
  from scoped s
  left join public.projects p on p.id=s.project_id
  left join lateral (
    select sum(fee_cents) filter(where status='active')::text fee_cents,
      sum(budget_cents+coalesce(overhead_cents,0)) filter(where status='active')::text budget_cents,
      count(*) filter(where status='approved') approved_pending
    from public.service_fee_revisions x where x.engagement_id=s.engagement_id
  ) f on true
  left join lateral (select sum(cents)::text actual_cents from public.service_actual_costs where engagement_id=s.engagement_id) c on true
  left join lateral (select budget_cents::text owner_budget_cents from public.engineering_site_records
    where engagement_id=s.engagement_id and kind='owner_budget' and status='verified'
    order by created_at desc,id desc limit 1) b on true
  left join lateral (select round(sum(estimated_cost)*100)::text estimate_cents,round(sum(actual_cost)*100)::text actual_cents
    from public.cost_codes where project_id=s.project_id) cc on true
  left join lateral (select count(*) deliverable_count,count(*) filter(where status='issued') deliverable_issued
    from public.engineering_deliverable_revisions where engagement_id=s.engagement_id and status<>'superseded') d on true
  left join lateral (select count(*) permit_count,
    count(*) filter(where status in('ready','submitted','agency_review','approved','closed')) permit_ready,
    count(*) filter(where status in('approved','closed')) permit_approved,
    count(*) filter(where status='revision_required') permit_revisions
    from public.service_permits where engagement_id=s.engagement_id) pr on true
  left join lateral (
    select count(*) milestone_count,count(*) filter(where coalesce(pct_complete,0)>=100 or lower(status)='complete') milestone_complete,
      min(end_date) filter(where coalesce(pct_complete,0)<100 and coalesce(lower(status),'')<>'complete') next_milestone,
      count(*) filter(where end_date<current_date and coalesce(pct_complete,0)<100 and coalesce(lower(status),'')<>'complete') delayed_milestones
    from public.schedule_tasks where project_id=s.project_id and is_milestone and not coalesce(is_internal,false)
  ) sc on true
  left join lateral (select count(*) work_count,count(*) filter(where status='verified') verified_work,
    count(*) filter(where status='blocked') blocked_work, bool_or(milestone_key='scope' and status='verified') scope_verified
    from public.service_engagement_milestones
    where engagement_id=s.engagement_id and service_code=any(s.services)) m on true
  left join lateral (select count(*) open_risks from public.bd_precon_records where opportunity_id=s.id and kind='risk'
    and status not in ('closed','complete','resolved','superseded')) r on true
  left join lateral (select count(*) open_issues from public.engineering_site_records where engagement_id=s.engagement_id
    and kind='issue' and status='open') eng on true
)
select case when public.current_user_role()::text='phil' then coalesce(jsonb_agg(to_jsonb(sites) order by name,id),'[]'::jsonb) end from sites
$$;

create table public.portfolio_contractor_reviews (
  id uuid primary key default gen_random_uuid(),
  portfolio_id uuid not null references public.bd_portfolios(id) on delete restrict,
  opportunity_id uuid not null references public.bd_opportunities(id) on delete restrict,
  contractor text not null check(length(btrim(contractor)) between 1 and 180),
  scope text not null check(length(btrim(scope)) between 1 and 180),
  decision text not null check(decision in ('recommended','alternate','declined')),
  comparison_cents bigint check(comparison_cents between 0 and 100000000000000),
  decision_basis text not null check(length(btrim(decision_basis)) between 1 and 3000),
  source_url text not null check(source_url ~* '^https?://[^[:space:]]+$'),
  reviewed_on date not null check(reviewed_on<=current_date),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(portfolio_id,opportunity_id,contractor,scope,reviewed_on)
);
alter table public.portfolio_contractor_reviews enable row level security;
revoke all on public.portfolio_contractor_reviews from public,anon,authenticated;
grant select on public.portfolio_contractor_reviews to authenticated;
grant insert(portfolio_id,opportunity_id,contractor,scope,decision,comparison_cents,decision_basis,source_url,reviewed_on)
  on public.portfolio_contractor_reviews to authenticated;
create policy portfolio_contractors_read on public.portfolio_contractor_reviews for select to authenticated
  using(public.current_user_role()::text='phil');
create policy portfolio_contractors_insert on public.portfolio_contractor_reviews for insert to authenticated with check(
  public.current_user_role()::text='phil' and auth.uid()=created_by and exists(
    select 1 from public.bd_opportunities o where o.id=opportunity_id and o.portfolio_id=portfolio_contractor_reviews.portfolio_id
  )
);
create trigger portfolio_contractor_review_immutable before update or delete on public.portfolio_contractor_reviews
  for each row execute function public.bd_manifest_immutable();

-- One repeatable snapshot. Each input is reduced to the site before stitching
-- together, so costs, reviews and permits cannot multiply monetary values.
create function public.portfolio_delivery_snapshot(p_portfolio uuid,p_company text)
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
      sum(budget_cents) filter(where status='active')::text budget_cents,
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
revoke execute on function public.portfolio_delivery_snapshot(uuid,text) from public,anon;
grant execute on function public.portfolio_delivery_snapshot(uuid,text) to authenticated;

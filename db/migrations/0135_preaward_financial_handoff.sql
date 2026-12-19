-- Additional configured drawing stages retain the existing review, licensing and commercial gates.
alter table public.engineering_deliverable_revisions drop constraint engineering_deliverable_revisions_stage_check;
alter table public.engineering_deliverable_revisions add constraint engineering_deliverable_revisions_stage_check
  check(stage in ('concept','layout','ten','thirty','sixty','ninety','final','ifc','as_built','production'));

create or replace function bd_commercial_private.transition_engineering_revision(
  p_revision uuid, p_status text, p_issued_on date default null, p_evidence text default null
) returns uuid language plpgsql security definer set search_path='' as $$
declare r public.engineering_deliverable_revisions%rowtype;
declare e public.service_engagements%rowtype;
begin
  if auth.uid() is null or public.current_user_role()::text is distinct from 'phil' then raise exception 'Not authorized.'; end if;
  select * into e from public.service_engagements
    where id=(select engagement_id from public.engineering_deliverable_revisions where id=p_revision) for update;
  select * into r from public.engineering_deliverable_revisions where id=p_revision for update;
  if not found then raise exception 'Deliverable revision not found.'; end if;
  if r.status=p_status then return r.id; end if;
  if e.operating_company='AMH' and not exists(select 1 from public.service_fee_revisions
    where engagement_id=e.id and status='active' and purpose in ('base','amendment')) then
    raise exception 'Record the signed service authorization and deposit before active engineering delivery.';
  end if;
  if p_status='working' and r.status='draft' then
    if r.stage<>'production' and not exists(select 1 from public.engineering_review_evidence
      where revision_id=r.id and kind='criteria') then raise exception 'EOR criteria approval is required before layout or design starts.'; end if;
  elsif p_status='review' and r.status='working' then
    if r.stage='sixty' and not exists(select 1 from public.engineering_review_evidence
      where revision_id=r.id and kind='eor_sixty') then raise exception 'Record EOR acceptance before the 60 percent review.'; end if;
  elsif p_status='issued' and r.status='review' then
    if p_issued_on is null or p_issued_on>current_date or coalesce(p_evidence,'') !~* '^https?://[^[:space:]]+$' then
      raise exception 'Enter the actual issue date and evidence.';
    end if;
    if (select count(*) from public.engineering_review_evidence where revision_id=r.id
        and kind in ('constructability','qa') and reviewed_on<=p_issued_on)<>2 then
      raise exception 'Independent constructability review and final QA are required before issue.';
    end if;
    if r.stage in ('ninety','final','ifc','as_built') and not exists(select 1 from public.engineering_review_evidence ev
      join public.engineering_deliverable_revisions d on d.id=ev.revision_id
      where d.engagement_id=r.engagement_id and d.discipline=r.discipline and d.stage='sixty'
        and d.status in ('issued','superseded') and ev.kind='eor_sixty' and ev.reviewed_on<=p_issued_on) then
      raise exception 'A prior issued 60 percent revision with EOR review is required.';
    end if;
    update public.engineering_deliverable_revisions set status='superseded'
      where engagement_id=r.engagement_id and document_code=r.document_code and status='issued' and id<>r.id;
  else raise exception 'Invalid engineering revision transition.'; end if;
  update public.engineering_deliverable_revisions set status=p_status,
    issued_on=case when p_status='issued' then p_issued_on end,
    issue_evidence=case when p_status='issued' then p_evidence end where id=p_revision;
  return p_revision;
end
$$;


-- Versioned pre-award owner SOV/cash planning without a construction project.
create table public.preaward_financial_versions (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.service_engagements(id) on delete restrict,
  revision text not null check(length(btrim(revision)) between 1 and 50),
  perspective text not null check(perspective in ('epc','developer')),
  owner_budget_cents bigint not null check(owner_budget_cents between 0 and 10000000000000),
  owner_terms_days integer not null check(owner_terms_days between 0 and 365),
  owner_retainage_pct numeric(5,2) not null check(owner_retainage_pct between 0 and 100),
  retainage_release_month date not null check(extract(day from retainage_release_month)=1),
  inputs jsonb not null check(jsonb_typeof(inputs)='array' and jsonb_array_length(inputs) between 1 and 200),
  schedule_source text not null check(schedule_source ~* '^https?://[^[:space:]]+$'),
  budget_source text not null check(budget_source ~* '^https?://[^[:space:]]+$'),
  review_source text not null check(review_source ~* '^https?://[^[:space:]]+$'),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(engagement_id,revision)
);
create function public.validate_preaward_financial_version()
returns trigger language plpgsql set search_path='' as $$
declare entry record;
declare total numeric:=0;
begin
  if not exists(select 1 from public.service_engagements where id=new.engagement_id and service_codes&&array['sourcing','reporting']) then
    raise exception 'Pre-award estimating or reporting scope is required.';
  end if;
  for entry in select * from jsonb_to_recordset(new.inputs) as x(
    label text,period_month date,owner_cents bigint,cost_cents bigint,cost_terms_days integer,cost_retainage_pct numeric,
    cost_kind text,source_url text) loop
    if entry.label is null or length(btrim(entry.label)) not between 1 and 160 or entry.period_month is null
      or extract(day from entry.period_month)<>1 or entry.period_month>new.retainage_release_month
      or entry.period_month<(new.retainage_release_month-interval '10 years')::date
      or entry.owner_cents is null or entry.owner_cents not between 0 and 10000000000000
      or entry.cost_cents is null or entry.cost_cents not between 0 and 10000000000000
      or entry.cost_terms_days is null or entry.cost_terms_days not between 0 and 365
      or entry.cost_retainage_pct is null or entry.cost_retainage_pct not between 0 and 100
      or entry.cost_kind is null or entry.cost_kind not in ('subcontract','equipment','self_perform','general_conditions','other')
      or coalesce(entry.source_url,'') !~* '^https?://[^[:space:]]+$' then raise exception 'Invalid SOV or cost forecast row.'; end if;
    if (entry.period_month + make_interval(months=>ceil(greatest(entry.cost_terms_days,new.owner_terms_days)::numeric/30)::integer))::date>new.retainage_release_month then
      raise exception 'Retainage release month must follow scheduled cash payment terms.';
    end if;
    total:=total+entry.owner_cents;
  end loop;
  if total<>new.owner_budget_cents then raise exception 'Owner SOV must reconcile exactly to the reviewed construction budget.'; end if;
  return new;
end
$$;
create trigger validate_preaward_financial before insert on public.preaward_financial_versions
  for each row execute function public.validate_preaward_financial_version();
create trigger preaward_financial_immutable before update or delete on public.preaward_financial_versions
  for each row execute function public.bd_manifest_immutable();

create table public.preaward_handoff_versions (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.service_engagements(id) on delete restrict,
  financial_version_id uuid not null references public.preaward_financial_versions(id) on delete restrict,
  revision text not null check(length(btrim(revision)) between 1 and 50),
  recipient text not null check(length(btrim(recipient)) between 1 and 150),
  scope_review_url text not null check(scope_review_url ~* '^https?://[^[:space:]]+$'),
  drawing_review_url text not null check(drawing_review_url ~* '^https?://[^[:space:]]+$'),
  procurement_review_url text not null check(procurement_review_url ~* '^https?://[^[:space:]]+$'),
  risk_review_url text not null check(risk_review_url ~* '^https?://[^[:space:]]+$'),
  client_summary text not null check(length(btrim(client_summary)) between 1 and 3000),
  snapshot jsonb not null default '{}',
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(engagement_id,revision)
);
create function public.freeze_preaward_handoff()
returns trigger language plpgsql set search_path='' as $$
declare eng public.service_engagements%rowtype;
declare finance public.preaward_financial_versions%rowtype;
declare pending_milestones integer;
declare pending_drawings integer;
declare pending_permits integer;
declare pending_utility integer;
declare open_risks integer;
declare proposal_ready boolean;
begin
  select * into eng from public.service_engagements where id=new.engagement_id;
  select * into finance from public.preaward_financial_versions where id=new.financial_version_id and engagement_id=new.engagement_id;
  if eng.id is null or finance.id is null then raise exception 'Choose a reviewed financial version for this engagement.'; end if;
  select count(*) into pending_milestones from public.service_engagement_milestones
    where engagement_id=eng.id and service_code=any(eng.service_codes) and status<>'verified';
  select count(*) into pending_drawings from public.engineering_deliverable_revisions
    where engagement_id=eng.id and status not in ('issued','superseded');
  if eng.service_codes&&array['engineering','production'] and not exists(select 1 from public.engineering_deliverable_revisions
    where engagement_id=eng.id and status='issued' and (('engineering'=any(eng.service_codes) and stage in ('final','ifc','as_built'))
     or (not ('engineering'=any(eng.service_codes)) and stage='production'))) then pending_drawings:=pending_drawings+1; end if;
  select count(*) into pending_permits from public.service_permits where engagement_id=eng.id and status not in ('approved','closed');
  if 'permitting'=any(eng.service_codes) and not exists(select 1 from public.service_permits where engagement_id=eng.id)
    then pending_permits:=pending_permits+1; end if;
  select count(*) into pending_utility from public.service_interconnection_cases c
    join public.service_permits p on p.id=c.permit_id where p.engagement_id=eng.id and (
      not exists(select 1 from public.service_utility_events ev where ev.case_id=c.id and ev.kind='authorization')
      or exists(select 1 from public.service_utility_requirements r where r.case_id=c.id and required_for_authorization
        and not exists(select 1 from public.service_utility_events ev where ev.requirement_id=r.id and ev.kind='requirement_resolved')));
  select count(*) into open_risks from public.bd_precon_records where opportunity_id=eng.opportunity_id
    and kind in ('risk','rfi') and status not in ('verified','resolved','superseded');
  proposal_ready:=finance.perspective='developer' or exists(select 1 from public.bd_proposal_drafts
    where opportunity_id=eng.opportunity_id and status in ('approved','submitted') and round(price*100)=finance.owner_budget_cents);
  -- Client snapshot stores only owner-facing construction totals and progress counts.
  new.snapshot:=jsonb_build_object('perspective',finance.perspective,'owner_budget_cents',finance.owner_budget_cents,
    'owner_sov',(select jsonb_agg(jsonb_build_object('label',e->>'label','period_month',e->>'period_month','owner_cents',e->'owner_cents')) from jsonb_array_elements(finance.inputs) e),
    'pending_milestones',pending_milestones,'pending_drawings',pending_drawings,'pending_permits',pending_permits,
    'pending_utility',pending_utility,'open_risks',open_risks,'proposal_ready',proposal_ready,
    'readiness',case when pending_milestones+pending_drawings+pending_permits+pending_utility+open_risks=0 and proposal_ready
      then 'reviewed_package' else 'blocked' end);
  return new;
end
$$;
create trigger preaward_handoff_freeze before insert on public.preaward_handoff_versions
  for each row execute function public.freeze_preaward_handoff();
create trigger preaward_handoff_immutable before update or delete on public.preaward_handoff_versions
  for each row execute function public.bd_manifest_immutable();
alter table public.preaward_financial_versions enable row level security;
alter table public.preaward_handoff_versions enable row level security;
revoke all on public.preaward_financial_versions,public.preaward_handoff_versions from public,anon,authenticated;
grant select on public.preaward_financial_versions,public.preaward_handoff_versions to authenticated;
grant insert(engagement_id,revision,perspective,owner_budget_cents,owner_terms_days,owner_retainage_pct,retainage_release_month,
  inputs,schedule_source,budget_source,review_source) on public.preaward_financial_versions to authenticated;
grant insert(engagement_id,financial_version_id,revision,recipient,scope_review_url,drawing_review_url,
  procurement_review_url,risk_review_url,client_summary) on public.preaward_handoff_versions to authenticated;
create policy preaward_financial_internal on public.preaward_financial_versions for all to authenticated
  using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid() is not null);
create policy preaward_handoff_internal on public.preaward_handoff_versions for all to authenticated
  using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid() is not null);

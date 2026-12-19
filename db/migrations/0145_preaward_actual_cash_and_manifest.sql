-- Recorded cash is evidence separate from the reviewed immutable forecast.
create table public.preaward_cash_events (
 id uuid primary key default gen_random_uuid(),
 financial_version_id uuid not null references public.preaward_financial_versions(id) on delete restrict,
 line_number integer not null check(line_number>=1),
 payment_kind text not null check(payment_kind in ('owner_progress','owner_retainage','payout','payout_retainage')),
 event_on date not null check(event_on<=current_date),
 amount_cents bigint not null check(amount_cents between 0 and 10000000000000),
 source_url text not null check(source_url ~* '^https?://[^[:space:]]+$'),
 source_ref text not null check(length(btrim(source_ref)) between 1 and 150),
 created_by uuid not null default auth.uid() references public.profiles(id),
 created_at timestamptz not null default now(),
 unique(financial_version_id,source_ref,line_number,payment_kind)
);
create function public.validate_preaward_cash_event()
returns trigger language plpgsql set search_path='' as $$
begin
 if not exists(select 1 from public.preaward_financial_versions where id=new.financial_version_id
   and new.line_number<=jsonb_array_length(inputs)
   and new.event_on between (retainage_release_month-interval '11 years')::date and (retainage_release_month+interval '10 years')::date) then raise exception 'Select a retained SOV or payout line.';end if;
 return new;
end
$$;
create trigger preaward_cash_event_validate before insert on public.preaward_cash_events for each row execute function public.validate_preaward_cash_event();
create trigger preaward_cash_event_immutable before update or delete on public.preaward_cash_events for each row execute function public.bd_manifest_immutable();
alter table public.preaward_cash_events enable row level security;
revoke all on public.preaward_cash_events from public,anon,authenticated;
grant select on public.preaward_cash_events to authenticated;
grant insert(financial_version_id,line_number,payment_kind,event_on,amount_cents,source_url,source_ref) on public.preaward_cash_events to authenticated;
create policy preaward_cash_internal on public.preaward_cash_events for all to authenticated
 using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid()=created_by);

-- Deposits and prepaid equipment can be represented as explicit SOV/payout lines.
-- Owner progress retainage is not withheld from a documented deposit.
create function public.validate_preaward_payment_kinds()
returns trigger language plpgsql set search_path='' as $$
declare entry jsonb;
begin
 for entry in select value from jsonb_array_elements(new.inputs) loop
  if coalesce(entry->>'owner_billing_kind','progress') not in ('progress','deposit') then
    raise exception 'Choose progress billing or deposit for each owner SOV line.';end if;
 end loop;
 return new;
end
$$;
create trigger preaward_payment_kinds before insert on public.preaward_financial_versions for each row execute function public.validate_preaward_payment_kinds();

create or replace function public.freeze_preaward_handoff()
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
  pending_milestones:=pending_milestones+(select count(*) from public.service_scope_work work
    join public.service_package_scopes scope on scope.id=work.scope_id
    where scope.engagement_id=eng.id and work.status<>'verified');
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
    'scope_status',(select coalesce(jsonb_agg(jsonb_build_object('label',m.label,'status',m.status,'due_on',m.due_on) order by m.sequence),'[]')
      from public.service_engagement_milestones m where m.engagement_id=eng.id and m.service_code=any(eng.service_codes)),
    'package_work',(select coalesce(jsonb_agg(jsonb_build_object('label',work.label,'status',work.status,'due_on',work.due_on) order by work.label),'[]')
      from public.service_scope_work work join public.service_package_scopes scope on scope.id=work.scope_id where scope.engagement_id=eng.id),
    'drawings',(select coalesce(jsonb_agg(jsonb_build_object('code',d.document_code,'title',d.title,'revision',d.revision,'stage',d.stage,'status',d.status)
      order by d.document_code,d.created_at),'[]') from public.engineering_deliverable_revisions d where d.engagement_id=eng.id and d.status<>'superseded'),
    'permits',(select coalesce(jsonb_agg(jsonb_build_object('identifier',p.identifier,'title',p.title,'status',p.status,'target_on',p.target_on)
      order by p.identifier),'[]') from public.service_permits p where p.engagement_id=eng.id),
    'utility',(select coalesce(jsonb_agg(jsonb_build_object('utility',c.utility,'application',p.identifier,'status',p.status,
      'pending_required',(select count(*) from public.service_utility_requirements r where r.case_id=c.id and r.required_for_authorization
        and not exists(select 1 from public.service_utility_events ev where ev.requirement_id=r.id and ev.kind='requirement_resolved'))) order by c.utility),'[]')
      from public.service_interconnection_cases c join public.service_permits p on p.id=c.permit_id where p.engagement_id=eng.id),
    'owner_sov',(select jsonb_agg(jsonb_build_object('label',e->>'label','period_month',e->>'period_month','owner_cents',e->'owner_cents')) from jsonb_array_elements(finance.inputs) e),
    'pending_milestones',pending_milestones,'pending_drawings',pending_drawings,'pending_permits',pending_permits,
    'pending_utility',pending_utility,'open_risks',open_risks,'proposal_ready',proposal_ready,
    'readiness',case when pending_milestones+pending_drawings+pending_permits+pending_utility+open_risks=0 and proposal_ready
      then 'reviewed_package' else 'blocked' end);
  return new;
end
$$;

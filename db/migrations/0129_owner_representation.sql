create table public.owner_rep_assignments (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.service_engagements(id) on delete restrict,
  name text not null check(length(btrim(name)) between 1 and 150),
  role text not null check(role in ('representative','owner_contact','contractor_contact','design_contact')),
  authority_scope text not null check(length(btrim(authority_scope)) between 1 and 3000),
  source_url text not null check(source_url ~* '^https?://[^[:space:]]+$'),
  starts_on date not null,
  ends_on date,
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  check(ends_on is null or ends_on>=starts_on),
  unique(engagement_id,name,role,starts_on)
);

create table public.owner_rep_records (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.service_engagements(id) on delete restrict,
  assignment_id uuid not null references public.owner_rep_assignments(id) on delete restrict,
  kind text not null check(kind in ('observation','progress','schedule','owner_budget','contractor_issue',
    'rfi_review','submittal_review','change_recommendation','escalation','owner_decision')),
  responsibility text not null check(responsibility in ('owner','contractor','designer','representative')),
  observed_on date not null check(observed_on<=current_date),
  due_on date,
  title text not null check(length(btrim(title)) between 1 and 160),
  internal_note text not null check(length(btrim(internal_note)) between 1 and 6000),
  owner_summary text check(owner_summary is null or length(btrim(owner_summary)) between 1 and 3000),
  source_url text not null check(source_url ~* '^https?://[^[:space:]]+$'),
  related_kind text check(related_kind is null or related_kind in ('schedule','rfi','submittal','change_order')),
  related_id uuid,
  progress_pct numeric(5,2) check(progress_pct between 0 and 100),
  budget_cents bigint check(budget_cents between -10000000000000 and 10000000000000),
  baseline_on date,
  forecast_on date,
  status text not null default 'draft' check(status in ('draft','reviewed')),
  review_source text,
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  check((related_kind is null)=(related_id is null)),
  check((kind='progress')=(progress_pct is not null)),
  check(budget_cents is null or kind in ('owner_budget','change_recommendation')),
  check(kind<>'owner_budget' or budget_cents>=0),
  check(kind<>'owner_budget' or budget_cents is not null),
  check(kind<>'schedule' or (baseline_on is not null and forecast_on is not null)),
  check(kind<>'owner_decision' or responsibility='owner')
);

create table public.owner_rep_reports (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.service_engagements(id) on delete restrict,
  title text not null check(length(btrim(title)) between 1 and 150),
  period_start date not null,
  period_end date not null,
  report_json jsonb not null check(jsonb_typeof(report_json)='object'),
  review_note text not null check(length(btrim(review_note)) between 1 and 2000),
  reviewed_by uuid not null references public.profiles(id),
  reviewed_at timestamptz not null default now(),
  check(period_end>=period_start),
  unique(engagement_id,title,period_start,period_end)
);

create function public.validate_owner_rep_scope()
returns trigger language plpgsql set search_path='' as $$
declare e public.service_engagements%rowtype;
declare a public.owner_rep_assignments%rowtype;
declare project_id uuid;
declare source_project uuid;
begin
  select * into e from public.service_engagements where id=new.engagement_id;
  if e.id is null or not ('oversight'=any(e.service_codes)) then raise exception 'Owner oversight is outside this engagement.'; end if;
  if tg_table_name='owner_rep_records' then
    select * into a from public.owner_rep_assignments where id=new.assignment_id and engagement_id=e.id;
    if a.id is null or a.starts_on>new.observed_on or (a.ends_on is not null and a.ends_on<new.observed_on) then
      raise exception 'Select an assignment active on the observation date.';
    end if;
    if (new.kind='owner_decision' and a.role<>'owner_contact') or (new.kind<>'owner_decision' and a.role<>'representative') then
      raise exception 'Owner decisions require an owner contact. Advisory records require an assigned representative.';
    end if;
    if new.related_id is not null then
      project_id:=e.project_id;
      if project_id is null then
        select o.project_id into project_id from public.bd_opportunities o where o.id=e.opportunity_id;
      end if;
      if new.related_kind='schedule' then
        select x.project_id into source_project from public.schedule_tasks x where x.id=new.related_id;
      elsif new.related_kind='rfi' then
        select x.project_id into source_project from public.rfis x where x.id=new.related_id;
      elsif new.related_kind='submittal' then
        select x.project_id into source_project from public.project_submittals x where x.id=new.related_id;
      else
        select x.project_id into source_project from public.change_orders x where x.id=new.related_id;
      end if;
      if source_project is null or source_project is distinct from project_id then
        raise exception 'The source record must belong to the linked project.';
      end if;
    end if;
  end if;
  return new;
end
$$;
create trigger owner_rep_assign_scope before insert on public.owner_rep_assignments
  for each row execute function public.validate_owner_rep_scope();
create trigger owner_rep_record_scope before insert on public.owner_rep_records
  for each row execute function public.validate_owner_rep_scope();
create trigger owner_rep_assignment_immutable before update or delete on public.owner_rep_assignments
  for each row execute function public.bd_manifest_immutable();
create trigger owner_rep_report_immutable before update or delete on public.owner_rep_reports
  for each row execute function public.bd_manifest_immutable();

create function bd_commercial_private.review_owner_oversight_record(p_record uuid,p_review_source text)
returns uuid language plpgsql security definer set search_path='' as $$
declare r public.owner_rep_records%rowtype;
declare e public.service_engagements%rowtype;
begin
  if auth.uid() is null or public.current_user_role()::text is distinct from 'phil' then raise exception 'Not authorized.'; end if;
  if coalesce(p_review_source,'') !~* '^https?://[^[:space:]]+$' then raise exception 'Link the independent review or actual owner decision evidence.'; end if;
  select * into r from public.owner_rep_records where id=p_record for update;
  if not found then raise exception 'Oversight record unavailable.'; end if;
  if r.status='reviewed' then return r.id; end if;
  select * into e from public.service_engagements where id=r.engagement_id;
  if not ('oversight'=any(e.service_codes)) then raise exception 'Owner oversight is outside this engagement.'; end if;
  if e.operating_company='AMH' and not exists(select 1 from public.service_fee_revisions
    where engagement_id=e.id and status='active' and purpose in ('base','amendment')) then
    raise exception 'Record the signed service authorization and deposit before reviewing oversight work.';
  end if;
  update public.owner_rep_records set status='reviewed',review_source=p_review_source,reviewed_by=auth.uid(),reviewed_at=now()
    where id=p_record;
  return p_record;
end
$$;
revoke execute on function bd_commercial_private.review_owner_oversight_record(uuid,text) from public,anon;
grant execute on function bd_commercial_private.review_owner_oversight_record(uuid,text) to authenticated;
create function public.review_owner_oversight_record(p_record uuid,p_review_source text)
returns uuid language sql security invoker set search_path='' as $$
 select bd_commercial_private.review_owner_oversight_record(p_record,p_review_source)
$$;
revoke execute on function public.review_owner_oversight_record(uuid,text) from public,anon;
grant execute on function public.review_owner_oversight_record(uuid,text) to authenticated;

create function bd_commercial_private.freeze_owner_oversight_report(
  p_engagement uuid,p_title text,p_start date,p_end date,p_note text
) returns uuid language plpgsql security definer set search_path='' as $$
declare e public.service_engagements%rowtype;
declare payload jsonb;
declare report_id uuid;
begin
  if auth.uid() is null or public.current_user_role()::text is distinct from 'phil' then raise exception 'Not authorized.'; end if;
  if p_start is null or p_end is null or p_end<p_start or p_end>current_date
    or nullif(btrim(p_title),'') is null or nullif(btrim(p_note),'') is null then raise exception 'Choose the reviewed reporting period and basis.'; end if;
  select * into e from public.service_engagements where id=p_engagement for update;
  if not found or not ('oversight'=any(e.service_codes)) then raise exception 'Owner oversight is outside this engagement.'; end if;
  select id into report_id from public.owner_rep_reports where engagement_id=e.id and title=btrim(p_title)
    and period_start=p_start and period_end=p_end;
  if found then return report_id; end if;
  select jsonb_agg(jsonb_build_object('kind',r.kind,'responsibility',r.responsibility,
    'date',r.observed_on,'due_on',r.due_on,'summary',r.owner_summary,'progress',r.progress_pct,
    'baseline_on',r.baseline_on,'forecast_on',r.forecast_on) order by r.observed_on,r.id) into payload
  from public.owner_rep_records r where r.engagement_id=e.id and r.status='reviewed'
    and r.owner_summary is not null and r.observed_on between p_start and p_end;
  if payload is null then raise exception 'The period needs at least one reviewed owner-facing observation.'; end if;
  insert into public.owner_rep_reports(engagement_id,title,period_start,period_end,report_json,review_note,reviewed_by)
    values(e.id,btrim(p_title),p_start,p_end,jsonb_build_object('entries',payload),btrim(p_note),auth.uid()) returning id into report_id;
  return report_id;
end
$$;
revoke execute on function bd_commercial_private.freeze_owner_oversight_report(uuid,text,date,date,text) from public,anon;
grant execute on function bd_commercial_private.freeze_owner_oversight_report(uuid,text,date,date,text) to authenticated;
create function public.freeze_owner_oversight_report(p_engagement uuid,p_title text,p_start date,p_end date,p_note text)
returns uuid language sql security invoker set search_path='' as $$
 select bd_commercial_private.freeze_owner_oversight_report(p_engagement,p_title,p_start,p_end,p_note)
$$;
revoke execute on function public.freeze_owner_oversight_report(uuid,text,date,date,text) from public,anon;
grant execute on function public.freeze_owner_oversight_report(uuid,text,date,date,text) to authenticated;

do $$ declare t text; begin
  foreach t in array array['owner_rep_assignments','owner_rep_records','owner_rep_reports'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('create policy internal_oversight_read on public.%I for select to authenticated using (public.current_user_role()::text=''phil'')',t);
    if t<>'owner_rep_reports' then
      execute format('create policy internal_oversight_insert on public.%I for insert to authenticated with check (public.current_user_role()::text=''phil'' and auth.uid()=created_by)',t);
    end if;
  end loop;
end $$;
grant insert(engagement_id,name,role,authority_scope,source_url,starts_on,ends_on) on public.owner_rep_assignments to authenticated;
grant insert(engagement_id,assignment_id,kind,responsibility,observed_on,due_on,title,internal_note,owner_summary,source_url,
  related_kind,related_id,progress_pct,budget_cents,baseline_on,forecast_on) on public.owner_rep_records to authenticated;

-- Reuse the reviewed permit workflow, checklist, dependency network and application history
-- for utility cases while preserving dedicated interconnection attributes and events.
create table public.service_interconnection_cases (
  id uuid primary key default gen_random_uuid(),
  permit_id uuid not null unique references public.service_permits(id) on delete restrict,
  utility text not null check(length(btrim(utility)) between 1 and 150),
  territory text not null check(length(btrim(territory)) between 1 and 150),
  application_type text not null check(length(btrim(application_type)) between 1 and 150),
  poi text not null check(length(btrim(poi)) between 1 and 300),
  mw_ac numeric(12,4) check(mw_ac between 0 and 100000),
  mw_dc numeric(12,4) check(mw_dc between 0 and 100000),
  export_mw numeric(12,4) check(export_mw between 0 and 100000),
  charging_mw numeric(12,4) check(charging_mw between 0 and 100000),
  requirements_source text not null check(requirements_source ~* '^https?://[^[:space:]]+$'),
  verified_on date not null check(verified_on<=current_date),
  recheck_on date check(recheck_on>=verified_on),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now()
);
create function public.validate_interconnection_case()
returns trigger language plpgsql set search_path='' as $$
begin
  if not exists(select 1 from public.service_permits where id=new.permit_id and status='research') then
    raise exception 'Link an unsubmitted research-stage utility application register.';
  end if;
  return new;
end
$$;
create trigger interconnection_case_validate before insert on public.service_interconnection_cases
  for each row execute function public.validate_interconnection_case();
create trigger interconnection_case_immutable before update or delete on public.service_interconnection_cases
  for each row execute function public.bd_manifest_immutable();

create table public.service_utility_requirements (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.service_interconnection_cases(id) on delete restrict,
  kind text not null check(kind in ('feasibility_study','impact_study','facilities_study','upgrade','agreement','condition','other')),
  title text not null check(length(btrim(title)) between 1 and 160),
  responsible_party text not null check(length(btrim(responsible_party)) between 1 and 150),
  due_on date,
  source_url text not null check(source_url ~* '^https?://[^[:space:]]+$'),
  required_for_authorization boolean not null default true,
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(case_id,title)
);
create trigger utility_requirement_immutable before update or delete on public.service_utility_requirements
  for each row execute function public.bd_manifest_immutable();
create table public.service_utility_events (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.service_interconnection_cases(id) on delete restrict,
  requirement_id uuid references public.service_utility_requirements(id) on delete restrict,
  kind text not null check(kind in ('communication','queue_milestone','study_in_progress','study_complete','deposit','study_fee','upgrade_cost','agreement','authorization','requirement_resolved')),
  event_on date not null check(event_on<=current_date),
  forecast_on date,
  reference text not null check(length(btrim(reference)) between 1 and 100),
  note text not null check(length(btrim(note)) between 1 and 3000),
  source_url text not null check(source_url ~* '^https?://[^[:space:]]+$'),
  amount_cents bigint check(amount_cents between 0 and 1000000000000),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(case_id,kind,reference),
  check((kind in ('deposit','study_fee','upgrade_cost'))=(amount_cents is not null)),
  check(kind<>'requirement_resolved' or requirement_id is not null)
);
create function public.validate_utility_event()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.requirement_id is not null and not exists(select 1 from public.service_utility_requirements
    where id=new.requirement_id and case_id=new.case_id) then
    raise exception 'Utility event must refer to a requirement of this application.';
  end if;
  if new.kind='authorization' and exists(select 1 from public.service_utility_requirements r
    where r.case_id=new.case_id and r.required_for_authorization and not exists(
      select 1 from public.service_utility_events e where e.requirement_id=r.id and e.kind='requirement_resolved' and e.event_on<=new.event_on)) then
    raise exception 'Resolve required studies, agreements and conditions before recording authorization.';
  end if;
  return new;
end
$$;
create trigger utility_event_validate before insert on public.service_utility_events
  for each row execute function public.validate_utility_event();
create trigger utility_events_immutable before update or delete on public.service_utility_events
  for each row execute function public.bd_manifest_immutable();

create function public.enforce_utility_permit_authorization()
returns trigger language plpgsql set search_path='' as $$
declare utility_case uuid;
begin
  if new.status not in ('approved','closed') or new.status=old.status then return new; end if;
  select id into utility_case from public.service_interconnection_cases where permit_id=new.id;
  if utility_case is null then return new; end if;
  if not exists(select 1 from public.service_utility_events where case_id=utility_case and kind='authorization')
    or exists(select 1 from public.service_utility_requirements r where r.case_id=utility_case and r.required_for_authorization
      and not exists(select 1 from public.service_utility_events e where e.requirement_id=r.id and e.kind='requirement_resolved')) then
    raise exception 'Document actual utility authorization and resolve all required utility conditions.';
  end if;
  return new;
end
$$;
create trigger utility_permit_authorization before update of status on public.service_permits
  for each row execute function public.enforce_utility_permit_authorization();
do $$ declare t text; begin
  foreach t in array array['service_interconnection_cases','service_utility_requirements','service_utility_events'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('create policy utility_internal on public.%I for all to authenticated using(public.current_user_role()::text=''phil'') with check(public.current_user_role()::text=''phil'' and auth.uid()=created_by)',t);
  end loop;
end $$;
grant insert(permit_id,utility,territory,application_type,poi,mw_ac,mw_dc,export_mw,charging_mw,requirements_source,verified_on,recheck_on)
  on public.service_interconnection_cases to authenticated;
grant insert(case_id,kind,title,responsible_party,due_on,source_url,required_for_authorization) on public.service_utility_requirements to authenticated;
grant insert(case_id,requirement_id,kind,event_on,forecast_on,reference,note,source_url,amount_cents) on public.service_utility_events to authenticated;

create table public.service_utility_forecast_changes (
  event_id uuid primary key references public.service_utility_events(id) on delete restrict,
  permit_id uuid not null references public.service_permits(id) on delete restrict,
  previous_review_days integer not null,
  applied_review_days integer not null,
  applied_by uuid not null references public.profiles(id),
  applied_at timestamptz not null default now()
);
create trigger utility_forecast_change_immutable before update or delete on public.service_utility_forecast_changes
  for each row execute function public.bd_manifest_immutable();
alter table public.service_utility_forecast_changes enable row level security;
revoke all on public.service_utility_forecast_changes from public,anon,authenticated;
grant select on public.service_utility_forecast_changes to authenticated;
create policy utility_forecast_internal on public.service_utility_forecast_changes for select to authenticated
  using(public.current_user_role()::text='phil');

create function public.apply_utility_forecast(p_event uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare ev public.service_utility_events%rowtype;
declare p public.service_permits%rowtype;
declare next_days integer;
begin
  if public.current_user_role()::text is distinct from 'phil' or auth.uid() is null then raise exception 'Not authorized.'; end if;
  select * into ev from public.service_utility_events where id=p_event and kind='queue_milestone' and forecast_on is not null;
  if ev.id is null then raise exception 'Choose a sourced queue milestone forecast.'; end if;
  select permit.* into p from public.service_permits permit join public.service_interconnection_cases c on c.permit_id=permit.id
    where c.id=ev.case_id for update of permit;
  if exists(select 1 from public.service_utility_forecast_changes where event_id=p_event) then return p_event; end if;
  if p.status in ('approved','closed') or exists(select 1 from public.service_utility_events
      where case_id=ev.case_id and kind='queue_milestone' and forecast_on is not null and created_at>ev.created_at) then
    raise exception 'Review the current active queue milestone forecast.';
  end if;
  next_days:=ev.forecast_on-p.start_on;
  if next_days not between 1 and 3650 then raise exception 'Forecast must be after application start and within the planning range.'; end if;
  insert into public.service_utility_forecast_changes(event_id,permit_id,previous_review_days,applied_review_days,applied_by)
    values(ev.id,p.id,p.review_days,next_days,auth.uid());
  update public.service_permits set review_days=next_days where id=p.id;
  return ev.id;
end
$$;
revoke execute on function public.apply_utility_forecast(uuid) from public,anon;
grant execute on function public.apply_utility_forecast(uuid) to authenticated;

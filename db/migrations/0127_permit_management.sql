create table public.service_permits (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.service_engagements(id) on delete restrict,
  plan_revision_id uuid references public.bd_permit_plan_revisions(id) on delete restrict,
  identifier text not null check(length(btrim(identifier)) between 1 and 100),
  title text not null check(length(btrim(title)) between 1 and 160),
  jurisdiction text not null check(length(btrim(jurisdiction)) between 1 and 150),
  research_url text not null check(research_url ~* '^https?://[^[:space:]]+$'),
  verified_on date not null check(verified_on<=current_date),
  requirements text not null check(length(btrim(requirements)) between 1 and 6000),
  submission_owner text not null check(length(btrim(submission_owner)) between 1 and 150),
  start_on date not null,
  target_on date,
  review_days integer not null check(review_days between 1 and 3650),
  turnaround_days integer not null default 0 check(turnaround_days between 0 and 3650),
  owner_extra_cycles integer not null default 0 check(owner_extra_cycles between 0 and 10),
  status text not null default 'research' check(status in ('research','ready','submitted','agency_review','revision_required','approved','closed')),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(engagement_id,identifier)
);
create index service_permit_engagement on public.service_permits(engagement_id);

create table public.service_permit_dependencies (
  permit_id uuid not null references public.service_permits(id) on delete restrict,
  predecessor_id uuid not null references public.service_permits(id) on delete restrict,
  created_by uuid not null default auth.uid() references public.profiles(id),
  primary key(permit_id,predecessor_id),
  check(permit_id<>predecessor_id)
);

create table public.service_permit_checklist (
  id uuid primary key default gen_random_uuid(),
  permit_id uuid not null references public.service_permits(id) on delete restrict,
  title text not null check(length(btrim(title)) between 1 and 160),
  required boolean not null default true,
  evidence_url text check(evidence_url is null or evidence_url ~* '^https?://[^[:space:]]+$'),
  verified_on date check(verified_on<=current_date),
  created_by uuid not null default auth.uid() references public.profiles(id),
  unique(permit_id,title),
  check((evidence_url is null)=(verified_on is null))
);

create table public.service_permit_events (
  id uuid primary key default gen_random_uuid(),
  permit_id uuid not null references public.service_permits(id) on delete restrict,
  kind text not null check(kind in ('research','ahj_meeting','portal_audit','signatures','schedule_confirmed','communication','application',
    'review_cycle','comment','response','fee','condition','ready','submitted','agency_review','revision_required','approved','closed')),
  related_event_id uuid references public.service_permit_events(id) on delete restrict,
  event_on date not null check(event_on<=current_date),
  reference text not null check(length(btrim(reference)) between 1 and 100),
  notes text not null check(length(btrim(notes)) between 1 and 6000),
  source_url text not null check(source_url ~* '^https?://[^[:space:]]+$'),
  fee_cents bigint check(fee_cents between 0 and 10000000000),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(permit_id,kind,reference),
  check ((kind='fee')=(fee_cents is not null))
);
create index service_permit_event_lookup on public.service_permit_events(permit_id,kind,created_at desc);
create trigger service_permit_event_immutable before update or delete on public.service_permit_events
  for each row execute function public.bd_manifest_immutable();

create function public.validate_service_permit()
returns trigger language plpgsql set search_path='' as $$
declare e public.service_engagements%rowtype;
begin
  select * into e from public.service_engagements where id=new.engagement_id;
  if e.id is null or not ('permitting'=any(e.service_codes)) then raise exception 'This engagement has no permitting scope.'; end if;
  if new.plan_revision_id is not null and not exists(
    select 1 from public.bd_permit_plan_revisions p join public.bd_opportunities o on o.id=p.opportunity_id
    where p.id=new.plan_revision_id and (o.id=e.opportunity_id or o.project_id=e.project_id)
  ) then raise exception 'Choose a reviewed permit plan for this engagement.'; end if;
  return new;
end
$$;
create trigger service_permit_scope before insert on public.service_permits
  for each row execute function public.validate_service_permit();

create function public.validate_service_permit_dependency()
returns trigger language plpgsql set search_path='' as $$
declare engagement uuid;
begin
  select engagement_id into engagement from public.service_permits where id=new.permit_id;
  perform id from public.service_engagements where id=engagement for no key update;
  if engagement is null or not exists (select 1 from public.service_permits where id=new.predecessor_id and engagement_id=engagement) then
    raise exception 'Dependencies must stay within the engagement.';
  end if;
  if new.permit_id=new.predecessor_id or exists (
    with recursive upstream(id) as (
      select new.predecessor_id
      union
      select d.predecessor_id from public.service_permit_dependencies d join upstream u on u.id=d.permit_id
    ) select 1 from upstream where id=new.permit_id
  ) then raise exception 'The permit dependency would create a cycle.'; end if;
  return new;
end
$$;
create trigger service_permit_dependency_scope before insert on public.service_permit_dependencies
  for each row execute function public.validate_service_permit_dependency();

create function public.validate_service_permit_event()
returns trigger language plpgsql set search_path='' as $$
declare source_kind text;
begin
  if new.kind in ('ready','submitted','agency_review','revision_required','approved','closed')
    and current_user='authenticated' then raise exception 'Use the reviewed permit status action.'; end if;
  if new.kind='response' then
    select kind into source_kind from public.service_permit_events
      where id=new.related_event_id and permit_id=new.permit_id and event_on<=new.event_on;
    if source_kind is distinct from 'comment' then raise exception 'Link the agency comment this response answers.'; end if;
  elsif new.related_event_id is not null and current_user='authenticated' then
    raise exception 'The linked event applies to an agency response.';
  end if;
  return new;
end
$$;
create trigger service_permit_event_scope before insert on public.service_permit_events
  for each row execute function public.validate_service_permit_event();

create function bd_commercial_private.transition_service_permit(
  p_permit uuid,p_status text,p_on date,p_ref text,p_note text,p_source text,p_application uuid default null
) returns uuid language plpgsql security definer set search_path='' as $$
declare p public.service_permits%rowtype;
declare last_event uuid;
declare result uuid;
begin
  if auth.uid() is null or public.current_user_role()::text is distinct from 'phil' then raise exception 'Not authorized.'; end if;
  if p_on is null or p_on>current_date or nullif(btrim(p_ref),'') is null or nullif(btrim(p_note),'') is null
    or coalesce(p_source,'') !~* '^https?://[^[:space:]]+$' then raise exception 'Enter the actual event, date and source.'; end if;
  select * into p from public.service_permits where id=p_permit for update;
  if not found then raise exception 'Permit not found.'; end if;
  select id into last_event from public.service_permit_events where permit_id=p.id and kind=p_status and reference=btrim(p_ref);
  if found then return last_event; end if;
  if not ((p.status='research' and p_status='ready')
    or (p.status='revision_required' and p_status='ready')
    or (p.status='ready' and p_status='submitted')
    or (p.status='submitted' and p_status='agency_review')
    or (p.status='agency_review' and p_status in ('revision_required','approved'))
    or (p.status='approved' and p_status='closed')) then raise exception 'Invalid permit status transition.'; end if;

  if p_status in ('ready','submitted') then
    if exists (
      select 1 from (values ('research','requirements'),('ahj_meeting','ahj_meeting'),('portal_audit','portal_audit'),
        ('signatures','signatures'),('schedule_confirmed','schedule_confirmed')) required(kind,plan_key)
      where not exists (select 1 from public.service_permit_events ev
        where ev.permit_id=p.id and ev.kind=required.kind and ev.event_on<=p_on)
      and not exists (select 1 from public.bd_permit_plan_revisions plan where plan.id=p.plan_revision_id
        and plan.protocol->required.plan_key->>'evidence' ~* '^https?://[^[:space:]]+$'
        and plan.protocol->required.plan_key->>'date' ~ '^\d{4}-\d{2}-\d{2}$'
        and plan.protocol->required.plan_key->>'date' <= p_on::text)
    ) then raise exception 'Research, AHJ meeting, portal audit, signatures and schedule evidence are required.'; end if;
    if not exists (select 1 from public.service_permit_checklist where permit_id=p.id and required)
      or exists(select 1 from public.service_permit_checklist where permit_id=p.id and required
        and (evidence_url is null or verified_on>p_on)) then raise exception 'Complete the required permit checklist.'; end if;
    if exists (select 1 from public.service_permit_dependencies d join public.service_permits prereq on prereq.id=d.predecessor_id
      where d.permit_id=p.id and prereq.status not in ('approved','closed')) then raise exception 'Predecessor permits must be approved.'; end if;
    if exists (select 1 from public.service_permit_events c where c.permit_id=p.id and c.kind='comment'
      and not exists(select 1 from public.service_permit_events a where a.related_event_id=c.id and a.kind='response' and a.event_on<=p_on)) then
      raise exception 'Record responses to outstanding agency comments.';
    end if;
  end if;
  if p_status='submitted' and (
    not exists(select 1 from public.service_permit_events where permit_id=p.id and id=p_application and kind='application' and event_on<=p_on)
    or exists(select 1 from public.service_permit_events where permit_id=p.id and kind='submitted' and related_event_id=p_application)
  ) then raise exception 'Record and select the new application revision before submission.'; end if;
  if p_status='approved' and exists (select 1 from public.service_permit_events c where c.permit_id=p.id and c.kind='comment'
    and not exists(select 1 from public.service_permit_events a where a.related_event_id=c.id and a.kind='response' and a.event_on<=p_on)) then
    raise exception 'Respond to all recorded agency comments before approval.';
  end if;
  insert into public.service_permit_events(permit_id,kind,related_event_id,event_on,reference,notes,source_url,created_by)
    values(p.id,p_status,case when p_status='submitted' then p_application end,p_on,btrim(p_ref),btrim(p_note),p_source,auth.uid())
    returning id into result;
  update public.service_permits set status=p_status where id=p.id;
  return result;
end
$$;
revoke execute on function bd_commercial_private.transition_service_permit(uuid,text,date,text,text,text,uuid) from public,anon;
grant execute on function bd_commercial_private.transition_service_permit(uuid,text,date,text,text,text,uuid) to authenticated;
create function public.transition_service_permit(p_permit uuid,p_status text,p_on date,p_ref text,p_note text,p_source text,p_application uuid default null)
returns uuid language sql security invoker set search_path='' as $$
 select bd_commercial_private.transition_service_permit(p_permit,p_status,p_on,p_ref,p_note,p_source,p_application)
$$;
revoke execute on function public.transition_service_permit(uuid,text,date,text,text,text,uuid) from public,anon;
grant execute on function public.transition_service_permit(uuid,text,date,text,text,text,uuid) to authenticated;

do $$ declare t text; begin
  foreach t in array array['service_permits','service_permit_dependencies','service_permit_checklist','service_permit_events'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('create policy permits_internal_select on public.%I for select to authenticated using (public.current_user_role()::text=''phil'')',t);
    execute format('create policy permits_internal_insert on public.%I for insert to authenticated with check (public.current_user_role()::text=''phil'' and auth.uid()=created_by)',t);
  end loop;
end $$;
create policy permits_checklist_update on public.service_permit_checklist for update to authenticated
  using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil');
grant insert(engagement_id,plan_revision_id,identifier,title,jurisdiction,research_url,verified_on,
  requirements,submission_owner,start_on,target_on,review_days,turnaround_days,owner_extra_cycles) on public.service_permits to authenticated;
grant insert(permit_id,predecessor_id) on public.service_permit_dependencies to authenticated;
grant insert(permit_id,title,required) on public.service_permit_checklist to authenticated;
grant update(evidence_url,verified_on) on public.service_permit_checklist to authenticated;
grant insert(permit_id,kind,related_event_id,event_on,reference,notes,source_url,fee_cents) on public.service_permit_events to authenticated;

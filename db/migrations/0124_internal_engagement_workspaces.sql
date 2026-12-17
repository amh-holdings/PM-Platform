-- Internal delivery profiles add context to existing opportunities and projects.
-- Existing records do not require a profile and retain their EPC behavior.
create table public.service_engagements (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid unique references public.bd_opportunities(id) on delete restrict,
  project_id uuid unique references public.projects(id) on delete restrict,
  engagement_type text not null check (engagement_type in (
    'epc','preconstruction','engineering_permitting','rfp_estimating','owner_representation','engineering_support'
  )),
  operating_company text not null check (operating_company in ('AHC','AMH')),
  service_codes text[] not null default '{}',
  delivery_lead text check (delivery_lead is null or length(btrim(delivery_lead)) between 1 and 150),
  scope_source text check (scope_source is null or scope_source ~* '^https?://[^[:space:]]+$'),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (num_nonnulls(opportunity_id,project_id)=1),
  check (cardinality(service_codes) between 1 and 8 and array_position(service_codes,null) is null)
);
create trigger service_engagements_touch before update on public.service_engagements
  for each row execute function public.bd_touch_updated_at();

create table public.service_engagement_milestones (
  engagement_id uuid not null references public.service_engagements(id) on delete cascade,
  milestone_key text not null,
  label text not null,
  service_code text not null,
  sequence integer not null,
  status text not null default 'planned' check (status in ('planned','working','blocked','verified')),
  assigned_to text check (assigned_to is null or length(btrim(assigned_to)) between 1 and 150),
  due_on date,
  evidence_url text check (evidence_url is null or evidence_url ~* '^https?://[^[:space:]]+$'),
  note text check (note is null or length(note)<=2000),
  verified_at timestamptz,
  verified_by uuid references public.profiles(id),
  primary key (engagement_id,milestone_key),
  check (status<>'verified' or (assigned_to is not null and evidence_url is not null
    and verified_at is not null and verified_by is not null))
);

create function public.validate_service_engagement()
returns trigger language plpgsql set search_path = '' as $$
declare allowed text[];
declare linked_project uuid;
begin
  allowed := case new.engagement_type
    when 'epc' then array['commercial','sourcing','construction','engineering','permitting','reporting']
    when 'preconstruction' then array['commercial','sourcing','feasibility','engineering','permitting','reporting']
    when 'engineering_permitting' then array['commercial','feasibility','engineering','permitting','reporting']
    when 'rfp_estimating' then array['commercial','sourcing','reporting']
    when 'owner_representation' then array['commercial','oversight','reporting']
    when 'engineering_support' then array['commercial','production','engineering','reporting']
  end;
  if not (new.service_codes <@ allowed and new.service_codes @> array['commercial'])
    or cardinality(new.service_codes) <> (select count(distinct item) from unnest(new.service_codes) item) then
    raise exception 'Select only available services and retain commercial scope control.';
  end if;
  if tg_op='INSERT' then
    linked_project := new.project_id;
    if new.opportunity_id is not null then
      select project_id into linked_project from public.bd_opportunities where id=new.opportunity_id;
    end if;
    if linked_project is not null then
      perform id from public.projects where id=linked_project for no key update;
      if exists (
        select 1 from public.service_engagements e
        left join public.bd_opportunities o on o.id=e.opportunity_id
        where e.project_id=linked_project or o.project_id=linked_project
      ) then raise exception 'The linked project already has an engagement workspace.'; end if;
    end if;
  end if;
  if tg_op='UPDATE' and (
    new.engagement_type is distinct from old.engagement_type
    or new.operating_company is distinct from old.operating_company
    or new.opportunity_id is distinct from old.opportunity_id
    or new.project_id is distinct from old.project_id
  ) then raise exception 'Preserve the parent, operating company and engagement type.'; end if;
  return new;
end
$$;
create trigger validate_service_engagement before insert or update on public.service_engagements
  for each row execute function public.validate_service_engagement();

create function bd_commercial_private.seed_service_engagement_milestones()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.service_engagement_milestones(engagement_id,milestone_key,label,service_code,sequence)
  select new.id, key, label, service, sequence from (values
    ('scope','Verify scope and delivery authority','commercial',10),
    ('packages','Review procurement or bidder package','sourcing',20),
    ('feasibility','Review site feasibility','feasibility',30),
    ('design','Complete engineering review','engineering',40),
    ('permit','Review permitting requirements','permitting',50),
    ('production','Verify drawing revision and QA','production',60),
    ('oversight','Review owner issues and responsibilities','oversight',70),
    ('handoff','Review construction handoff','construction',80),
    ('report','Review and retain delivery report','reporting',90)
  ) as milestones(key,label,service,sequence)
  where service=any(new.service_codes)
  on conflict do nothing;
  return new;
end
$$;
create trigger seed_service_engagement_milestones after insert or update of service_codes on public.service_engagements
  for each row execute function bd_commercial_private.seed_service_engagement_milestones();

create function public.verify_service_engagement_milestone()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.status='verified' and (
    new.status is distinct from old.status or new.evidence_url is distinct from old.evidence_url
    or new.assigned_to is distinct from old.assigned_to or new.due_on is distinct from old.due_on
    or new.note is distinct from old.note
  ) then raise exception 'Preserve the verified milestone and evidence.'; end if;
  if new.status='verified' and old.status<>'verified' then
    new.verified_at:=now();
    new.verified_by:=auth.uid();
  end if;
  return new;
end
$$;
create trigger verify_service_engagement_milestone before update on public.service_engagement_milestones
  for each row execute function public.verify_service_engagement_milestone();

alter table public.service_engagements enable row level security;
alter table public.service_engagement_milestones enable row level security;
revoke all on public.service_engagements,public.service_engagement_milestones from public,anon,authenticated;
grant select on public.service_engagements,public.service_engagement_milestones to authenticated;
grant insert(opportunity_id,project_id,engagement_type,operating_company,service_codes,delivery_lead,scope_source)
  on public.service_engagements to authenticated;
grant update(service_codes,delivery_lead,scope_source) on public.service_engagements to authenticated;
revoke execute on function bd_commercial_private.seed_service_engagement_milestones() from public,anon,authenticated;
grant update(status,assigned_to,due_on,evidence_url,note) on public.service_engagement_milestones to authenticated;
create policy service_engagement_review_access on public.service_engagements for all to authenticated
  using(public.current_user_role()::text='phil')
  with check(public.current_user_role()::text='phil' and auth.uid() is not null);
create policy service_engagement_milestone_review on public.service_engagement_milestones for all to authenticated
  using(public.current_user_role()::text='phil')
  with check(public.current_user_role()::text='phil' and auth.uid() is not null);

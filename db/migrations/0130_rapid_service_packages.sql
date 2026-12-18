-- A flexible internal Rapid Precon workspace preserves one parent and its site evidence
-- while services can be added as new scopes are reviewed. Existing types are unaffected.
alter table public.service_engagements drop constraint service_engagements_engagement_type_check;
alter table public.service_engagements add constraint service_engagements_engagement_type_check
  check (engagement_type in ('epc','preconstruction','engineering_permitting','rfp_estimating',
    'owner_representation','engineering_support','rapid_precon'));

create or replace function public.validate_service_engagement()
returns trigger language plpgsql set search_path = '' as $$
declare allowed text[];
declare linked_project uuid;
begin
  allowed := case new.engagement_type
    when 'rapid_precon' then array['commercial','sourcing','feasibility','engineering','permitting','production','oversight','reporting']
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

-- Immutable configurable package versions reuse the reviewed service catalog.
create table public.service_package_versions (
  id uuid primary key default gen_random_uuid(),
  operating_company text not null check (operating_company in ('AHC','AMH')),
  name text not null check (length(btrim(name)) between 1 and 150),
  revision text not null check (length(btrim(revision)) between 1 and 50),
  audience text not null check (audience in ('epc','developer','either')),
  module_ids uuid[] not null check (cardinality(module_ids) between 1 and 50),
  optional_module_ids uuid[] not null default '{}',
  scope_note text not null check (length(btrim(scope_note)) between 1 and 5000),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now()
);
create unique index service_package_revision_key on public.service_package_versions
  (operating_company,lower(btrim(name)),lower(btrim(revision)));
create function public.validate_service_package()
returns trigger language plpgsql set search_path='' as $$
declare modules uuid[];
begin
  modules := new.module_ids || new.optional_module_ids;
  if cardinality(modules)>50 or cardinality(modules)<>(select count(distinct id) from unnest(modules) id)
    or cardinality(modules)<>(select count(*) from public.service_catalog_versions
      where id=any(modules) and operating_company=new.operating_company) then
    raise exception 'Choose distinct catalog revisions belonging to the package company.';
  end if;
  return new;
end
$$;
create trigger service_package_validate before insert on public.service_package_versions
  for each row execute function public.validate_service_package();
create trigger service_package_immutable before update or delete on public.service_package_versions
  for each row execute function public.bd_manifest_immutable();

-- Scope history is additive. A reviewed scope references a frozen package and selected module revisions.
-- This does not confer contract authority or bypass any existing fee or engineering gates.
create table public.service_package_scopes (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.service_engagements(id) on delete restrict,
  package_version_id uuid not null references public.service_package_versions(id) on delete restrict,
  selected_addons uuid[] not null default '{}',
  revision text not null check (length(btrim(revision)) between 1 and 50),
  purpose text not null check (purpose in ('initial','upgrade','amendment','independent')),
  review_source text not null check (review_source ~* '^https?://[^[:space:]]+$'),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(engagement_id,revision)
);
create function public.validate_service_package_scope()
returns trigger language plpgsql set search_path='' as $$
declare pkg public.service_package_versions%rowtype;
declare engagement public.service_engagements%rowtype;
begin
  select * into pkg from public.service_package_versions where id=new.package_version_id;
  select * into engagement from public.service_engagements where id=new.engagement_id;
  if pkg.id is null or engagement.id is null or pkg.operating_company<>engagement.operating_company then
    raise exception 'Package and engagement must belong to the same operating company.';
  end if;
  if not new.selected_addons <@ pkg.optional_module_ids
    or cardinality(new.selected_addons)<>(select count(distinct id) from unnest(new.selected_addons) id) then
    raise exception 'Choose distinct optional package modules.';
  end if;
  if exists (select 1 from public.service_catalog_versions where id=any(pkg.module_ids||new.selected_addons)
    and not service_code=any(engagement.service_codes)) then
    raise exception 'Enable the selected service categories in the engagement before reviewing scope.';
  end if;
  return new;
end
$$;
create trigger service_package_scope_validate before insert on public.service_package_scopes
  for each row execute function public.validate_service_package_scope();
create trigger service_package_scope_immutable before update or delete on public.service_package_scopes
  for each row execute function public.bd_manifest_immutable();

alter table public.service_package_versions enable row level security;
alter table public.service_package_scopes enable row level security;
revoke all on public.service_package_versions, public.service_package_scopes from public,anon,authenticated;
grant select on public.service_package_versions, public.service_package_scopes to authenticated;
grant insert(operating_company,name,revision,audience,module_ids,optional_module_ids,scope_note)
  on public.service_package_versions to authenticated;
grant insert(engagement_id,package_version_id,selected_addons,revision,purpose,review_source)
  on public.service_package_scopes to authenticated;
create policy service_package_internal on public.service_package_versions for all to authenticated
  using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid() is not null);
create policy service_package_scope_internal on public.service_package_scopes for all to authenticated
  using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid() is not null);

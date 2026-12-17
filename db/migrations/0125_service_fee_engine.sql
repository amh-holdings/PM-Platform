create table public.service_catalog_versions (
  id uuid primary key default gen_random_uuid(),
  operating_company text not null check (operating_company in ('AHC','AMH')),
  service_code text not null check (service_code in (
    'commercial','sourcing','feasibility','engineering','permitting','production','oversight','construction','reporting'
  )),
  name text not null check (length(btrim(name)) between 1 and 150),
  revision text not null check (length(btrim(revision)) between 1 and 50),
  scope text not null check (length(btrim(scope)) between 1 and 5000),
  inclusions text not null check (length(btrim(inclusions)) between 1 and 5000),
  exclusions text not null check (length(btrim(exclusions)) between 1 and 5000),
  deliverables text not null check (length(btrim(deliverables)) between 1 and 5000),
  planning_hours numeric(10,2) check (planning_hours>=0 and planning_hours::text<>'NaN'),
  evidence_url text not null check (evidence_url ~* '^https?://[^[:space:]]+$'),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now()
);
create unique index service_catalog_revision_key on public.service_catalog_versions
  (operating_company, service_code, lower(btrim(name)), lower(btrim(revision)));
create trigger service_catalog_immutable before update or delete on public.service_catalog_versions
  for each row execute function public.bd_manifest_immutable();

create table public.service_fee_revisions (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.service_engagements(id) on delete restrict,
  catalog_version_id uuid not null references public.service_catalog_versions(id) on delete restrict,
  portfolio_id uuid references public.bd_portfolios(id) on delete restrict,
  revision text not null check (length(btrim(revision)) between 1 and 50),
  purpose text not null check (purpose in ('base','amendment','additional_scope','additional_comments')),
  mode text not null check (mode in ('fixed','retainer')),
  term_months integer not null default 1 check (term_months between 1 and 60),
  base_fee_cents bigint not null check(base_fee_cents between 1 and 100000000000),
  jurisdiction_cents bigint not null default 0 check(abs(jurisdiction_cents)<=100000000000),
  complexity_cents bigint not null default 0 check(abs(complexity_cents)<=100000000000),
  hours numeric(10,2) check (hours>=0 and hours::text<>'NaN'),
  labor_rate_cents bigint check(labor_rate_cents between 0 and 100000000),
  partner_cents bigint check(partner_cents between 0 and 100000000000),
  other_cost_cents bigint check(other_cost_cents between 0 and 100000000000),
  fee_cents bigint generated always as (base_fee_cents*term_months+jurisdiction_cents+complexity_cents) stored,
  budget_cents bigint generated always as (round(hours*labor_rate_cents)::bigint+partner_cents+other_cost_cents) stored,
  basis text not null check (length(btrim(basis)) between 1 and 3000),
  evidence_url text not null check (evidence_url ~* '^https?://[^[:space:]]+$'),
  status text not null default 'draft' check (status in ('draft','approved','active','superseded')),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(engagement_id,revision),
  check (fee_cents>0),
  check ((mode='fixed' and term_months=1) or (mode='retainer' and portfolio_id is not null))
);

create unique index service_fee_active_base on public.service_fee_revisions(engagement_id)
  where status='active' and purpose in ('base','amendment');
create unique index service_fee_active_portfolio_retainer on public.service_fee_revisions(portfolio_id)
  where status='active' and mode='retainer' and purpose in ('base','amendment');

create table public.service_fee_events (
  id uuid primary key default gen_random_uuid(),
  revision_id uuid not null references public.service_fee_revisions(id) on delete restrict,
  event text not null check(event in ('approve','activate','supersede')),
  note text not null check (length(btrim(note)) between 1 and 3000),
  signed_proposal_url text,
  deposit_url text,
  amanda_approval_url text,
  existing_terms_url text,
  actor_id uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
create index service_fee_events_revision on public.service_fee_events(revision_id,created_at desc);
create trigger service_fee_events_immutable before update or delete on public.service_fee_events
  for each row execute function public.bd_manifest_immutable();

create table public.service_actual_costs (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.service_engagements(id) on delete restrict,
  kind text not null check(kind in ('labor','partner','other')),
  posted_on date not null check(posted_on<=current_date),
  cents bigint not null check (cents between 1 and 100000000000),
  description text not null check (length(btrim(description)) between 1 and 1000),
  source_url text not null check (source_url ~* '^https?://[^[:space:]]+$'),
  source_ref text not null check (length(btrim(source_ref)) between 1 and 150),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(engagement_id,source_url,source_ref)
);
create trigger service_costs_immutable before update or delete on public.service_actual_costs
  for each row execute function public.bd_manifest_immutable();

create table public.service_comment_rounds (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.service_engagements(id) on delete restrict,
  round_number integer not null check (round_number>0),
  fee_revision_id uuid unique references public.service_fee_revisions(id) on delete restrict,
  source_url text not null check(source_url ~* '^https?://[^[:space:]]+$'),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(engagement_id,round_number),
  check ((round_number=1 and fee_revision_id is null) or (round_number>1 and fee_revision_id is not null))
);
create trigger service_comment_rounds_immutable before update or delete on public.service_comment_rounds
  for each row execute function public.bd_manifest_immutable();

create function public.validate_service_fee_revision()
returns trigger language plpgsql set search_path = '' as $$
declare engagement public.service_engagements%rowtype;
declare catalog public.service_catalog_versions%rowtype;
declare linked_portfolio uuid;
begin
  select * into engagement from public.service_engagements e where e.id=new.engagement_id;
  select * into catalog from public.service_catalog_versions c where c.id=new.catalog_version_id;
  if engagement.id is null or catalog.id is null or engagement.operating_company<>catalog.operating_company
    or not (catalog.service_code=any(engagement.service_codes)) then
    raise exception 'Select a catalog revision from the operating company and contracted services.';
  end if;
  if engagement.opportunity_id is not null then
    select portfolio_id into linked_portfolio from public.bd_opportunities where id=engagement.opportunity_id;
  elsif engagement.project_id is not null then
    select portfolio_id into linked_portfolio from public.bd_opportunities
      where project_id=engagement.project_id and portfolio_id is not null limit 1;
  end if;
  new.portfolio_id:=linked_portfolio;
  return new;
end
$$;
create trigger validate_service_fee_revision before insert on public.service_fee_revisions
  for each row execute function public.validate_service_fee_revision();

create function bd_commercial_private.transition_service_fee(
  p_revision uuid, p_action text, p_note text,
  p_signed text default null, p_deposit text default null, p_amanda text default null, p_existing_terms text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare rev public.service_fee_revisions%rowtype;
declare engagement public.service_engagements%rowtype;
declare actor uuid := auth.uid();
declare prior public.service_fee_revisions%rowtype;
begin
  if actor is null or public.current_user_role()::text is distinct from 'phil' then raise exception 'Not authorized.'; end if;
  if p_note is null or length(btrim(p_note)) not between 1 and 3000 then raise exception 'A review note is required.'; end if;
  select * into engagement from public.service_engagements
    where id=(select engagement_id from public.service_fee_revisions where id=p_revision) for update;
  select * into rev from public.service_fee_revisions where id=p_revision for update;
  if not found then raise exception 'Fee revision not found.'; end if;
  if p_action='approve' and rev.status='draft' then
    if rev.budget_cents is null then raise exception 'Complete the verified cost basis before fee approval.'; end if;
    update public.service_fee_revisions set status='approved' where id=p_revision;
  elsif p_action='activate' and rev.status='approved' then
    if coalesce(p_signed,'') !~* '^https?://[^[:space:]]+$' or coalesce(p_deposit,'') !~* '^https?://[^[:space:]]+$' then
      raise exception 'A signed proposal and deposit evidence are required.';
    end if;
    select * into prior from public.service_fee_revisions
      where engagement_id=rev.engagement_id and status='active' and purpose in ('base','amendment');
    if rev.purpose='amendment' and prior.id is null then raise exception 'An amendment requires an active base fee.'; end if;
    if rev.purpose='base' and prior.id is not null then raise exception 'Revise the active base fee through an amendment.'; end if;
    if rev.purpose in ('additional_scope','additional_comments') and prior.id is null then
      raise exception 'Additional service fees require an active base fee.';
    end if;
    if p_existing_terms is not null and (
      rev.purpose<>'additional_comments' or p_existing_terms !~* '^https?://[^[:space:]]+$'
    ) then raise exception 'Existing signed terms apply only to additional comment pricing with evidence.'; end if;
    if engagement.operating_company='AMH' and rev.mode='fixed' and rev.purpose in ('base','amendment')
      and rev.portfolio_id is not null then
      perform id from public.bd_portfolios where id=rev.portfolio_id for no key update;
      if exists (
        select 1 from public.service_fee_revisions locked
        join public.service_catalog_versions old_catalog on old_catalog.id=locked.catalog_version_id
        join public.service_catalog_versions proposed_catalog on proposed_catalog.id=rev.catalog_version_id
        where locked.portfolio_id=rev.portfolio_id and locked.engagement_id<>rev.engagement_id
          and locked.status='active' and locked.mode='fixed' and locked.purpose in ('base','amendment')
          and old_catalog.operating_company=proposed_catalog.operating_company and old_catalog.service_code=proposed_catalog.service_code
          and lower(btrim(old_catalog.name))=lower(btrim(proposed_catalog.name))
          and locked.base_fee_cents<>rev.base_fee_cents
      ) then raise exception 'The first contracted site set this portfolio fixed rate for the same scope.'; end if;
    end if;
    if engagement.operating_company='AMH' and (
      rev.purpose in ('base','additional_scope') or (rev.purpose='additional_comments' and p_existing_terms is null)
      or (rev.purpose='amendment' and (rev.fee_cents>prior.fee_cents or rev.catalog_version_id<>prior.catalog_version_id))
    )
      and coalesce(p_amanda,'') !~* '^https?://[^[:space:]]+$' then
      raise exception 'Amanda approval evidence is required for this new commitment.';
    end if;
    if rev.purpose='amendment' then
      update public.service_fee_revisions set status='superseded' where id=prior.id;
      insert into public.service_fee_events(revision_id,event,note,actor_id)
        values(prior.id,'supersede',btrim(p_note),actor);
    end if;
    update public.service_fee_revisions set status='active' where id=p_revision;
  elsif p_action='supersede' and rev.status in ('draft','approved') then
    update public.service_fee_revisions set status='superseded' where id=p_revision;
  elsif (p_action='approve' and rev.status='approved') or (p_action='activate' and rev.status='active') then
    return p_revision;
  else raise exception 'Invalid fee transition.';
  end if;
  insert into public.service_fee_events(revision_id,event,note,signed_proposal_url,deposit_url,amanda_approval_url,existing_terms_url,actor_id)
    values(p_revision,p_action,btrim(p_note),p_signed,p_deposit,p_amanda,p_existing_terms,actor);
  return p_revision;
end
$$;
revoke execute on function bd_commercial_private.transition_service_fee(uuid,text,text,text,text,text,text) from public,anon;
grant execute on function bd_commercial_private.transition_service_fee(uuid,text,text,text,text,text,text) to authenticated;
create function public.transition_service_fee(
  p_revision uuid, p_action text, p_note text, p_signed text default null, p_deposit text default null, p_amanda text default null,p_existing_terms text default null
) returns uuid language sql security invoker set search_path = '' as $$
 select bd_commercial_private.transition_service_fee(p_revision,p_action,p_note,p_signed,p_deposit,p_amanda,p_existing_terms)
$$;
revoke execute on function public.transition_service_fee(uuid,text,text,text,text,text,text) from public,anon;
grant execute on function public.transition_service_fee(uuid,text,text,text,text,text,text) to authenticated;

create function public.validate_service_cost_and_round()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.service_fee_revisions
    where engagement_id=new.engagement_id and status='active' and purpose in ('base','amendment')) then
    raise exception 'Activate the verified service commitment before logging delivery activity.';
  end if;
  if tg_table_name='service_comment_rounds' then
    if new.round_number>1 and not exists (select 1 from public.service_comment_rounds
      where engagement_id=new.engagement_id and round_number=new.round_number-1) then
      raise exception 'Record earlier comment rounds in sequence.';
    end if;
    if new.round_number>1 and not exists (select 1 from public.service_fee_revisions where id=new.fee_revision_id
      and engagement_id=new.engagement_id and status='active' and purpose='additional_comments') then
      raise exception 'Additional rounds require a separate active fee revision.';
    end if;
  end if;
  return new;
end
$$;

create trigger validate_service_cost before insert on public.service_actual_costs
  for each row execute function public.validate_service_cost_and_round();
create trigger validate_service_comment_round before insert on public.service_comment_rounds
  for each row execute function public.validate_service_cost_and_round();

do $$ declare t text; begin
  foreach t in array array['service_catalog_versions','service_fee_revisions','service_fee_events','service_actual_costs','service_comment_rounds'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('create policy service_fee_internal_read on public.%I for select to authenticated using (public.current_user_role()::text=''phil'')',t);
  end loop;
  foreach t in array array['service_catalog_versions','service_fee_revisions','service_actual_costs','service_comment_rounds'] loop
    execute format('create policy service_fee_internal_insert on public.%I for insert to authenticated with check (public.current_user_role()::text=''phil'' and auth.uid()=created_by)',t);
  end loop;
end $$;
grant insert(operating_company,service_code,name,revision,scope,inclusions,exclusions,deliverables,planning_hours,evidence_url)
  on public.service_catalog_versions to authenticated;
grant insert(engagement_id,catalog_version_id,revision,purpose,mode,term_months,base_fee_cents,
  jurisdiction_cents,complexity_cents,hours,labor_rate_cents,partner_cents,other_cost_cents,basis,evidence_url)
  on public.service_fee_revisions to authenticated;
grant insert(engagement_id,kind,posted_on,cents,description,source_url,source_ref) on public.service_actual_costs to authenticated;
grant insert(engagement_id,round_number,fee_revision_id,source_url) on public.service_comment_rounds to authenticated;

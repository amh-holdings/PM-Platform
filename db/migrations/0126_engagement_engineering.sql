create table public.engineering_site_records (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.service_engagements(id) on delete restrict,
  kind text not null check (kind in ('intake','constraint','source_document','survey','geotechnical','environmental',
    'interconnection','layout','owner_budget','criteria','milestone','issue')),
  title text not null check(length(btrim(title)) between 1 and 180),
  revision text not null default '1' check(length(btrim(revision)) between 1 and 50),
  notes text not null check(length(btrim(notes)) between 1 and 6000),
  responsible_party text,
  jurisdiction text,
  source_url text not null check(source_url ~* '^https?://[^[:space:]]+$'),
  reviewed_on date check(reviewed_on<=current_date),
  due_on date,
  status text not null check(status in ('open','verified','resolved','superseded')),
  budget_cents bigint check(budget_cents between 0 and 10000000000000),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(engagement_id,kind,title,revision),
  check (status='open' or reviewed_on is not null),
  check ((kind='owner_budget')=(budget_cents is not null))
);

create table public.engineering_assignments (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.service_engagements(id) on delete restrict,
  discipline text not null check(discipline in ('civil','electrical','structural','geotechnical','environmental','survey','production','other')),
  reviewer_role text not null check(reviewer_role in ('lead','partner','eor','field','qa')),
  person text not null check(length(btrim(person)) between 1 and 150),
  partner_org text,
  assignment_url text not null check(assignment_url ~* '^https?://[^[:space:]]+$'),
  license_jurisdiction text,
  license_reference text,
  license_expires_on date,
  license_verified_on date,
  license_source text,
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(engagement_id,discipline,reviewer_role,person,assignment_url),
  check (discipline<>'electrical' or length(btrim(coalesce(partner_org,'')))>0),
  check (num_nonnulls(license_jurisdiction,license_reference,license_expires_on,license_verified_on,license_source) in (0,5)),
  check (license_source is null or (license_source ~* '^https?://[^[:space:]]+$'
    and length(btrim(license_reference))>0 and length(btrim(license_jurisdiction))>0
    and license_verified_on<=current_date and license_expires_on>=license_verified_on))
);

create table public.engineering_deliverable_revisions (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.service_engagements(id) on delete restrict,
  document_code text not null check(length(btrim(document_code)) between 1 and 75),
  title text not null check(length(btrim(title)) between 1 and 180),
  revision text not null check(length(btrim(revision)) between 1 and 50),
  discipline text not null check(discipline in ('civil','electrical','structural','geotechnical','environmental','survey','production','other')),
  stage text not null check(stage in ('layout','sixty','final','production')),
  author_id uuid not null references public.engineering_assignments(id) on delete restrict,
  source_url text not null check(source_url ~* '^https?://[^[:space:]]+$'),
  due_on date,
  status text not null default 'draft' check(status in ('draft','working','review','issued','superseded')),
  issued_on date,
  issue_evidence text,
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(engagement_id,document_code,revision)
);

create table public.engineering_review_evidence (
  id uuid primary key default gen_random_uuid(),
  revision_id uuid not null references public.engineering_deliverable_revisions(id) on delete restrict,
  kind text not null check(kind in ('criteria','eor_sixty','constructability','qa')),
  reviewer_id uuid not null references public.engineering_assignments(id) on delete restrict,
  evidence_url text not null check(evidence_url ~* '^https?://[^[:space:]]+$'),
  reviewed_on date not null check(reviewed_on<=current_date),
  note text not null check(length(btrim(note)) between 1 and 3000),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(revision_id,kind)
);

create function public.validate_engineering_scope()
returns trigger language plpgsql set search_path='' as $$
declare eng public.service_engagements%rowtype;
begin
  select * into eng from public.service_engagements where id=new.engagement_id;
  if eng.id is null or not (eng.service_codes && array['engineering','production','feasibility']) then
    raise exception 'Engineering or feasibility services are required on this engagement.';
  end if;
  if tg_table_name='engineering_deliverable_revisions' then
    if new.stage='production' and not (eng.service_codes && array['production','engineering']) then
      raise exception 'Drawing production is outside the engagement scope.';
    end if;
    if new.stage<>'production' and not ('engineering'=any(eng.service_codes)) then
      raise exception 'Engineered deliverables are outside the engagement scope.';
    end if;
    if not exists (select 1 from public.engineering_assignments a where a.id=new.author_id
      and a.engagement_id=new.engagement_id and a.discipline=new.discipline
      and a.reviewer_role in ('lead','partner','eor')) then
      raise exception 'Choose a same-discipline author assigned to this engagement.';
    end if;
  end if;
  return new;
end
$$;

create function public.validate_engineering_review()
returns trigger language plpgsql set search_path='' as $$
declare revision public.engineering_deliverable_revisions%rowtype;
declare reviewer public.engineering_assignments%rowtype;
declare author public.engineering_assignments%rowtype;
declare site_jurisdiction text;
begin
  select * into revision from public.engineering_deliverable_revisions where id=new.revision_id;
  select * into reviewer from public.engineering_assignments where id=new.reviewer_id;
  select * into author from public.engineering_assignments where id=revision.author_id;
  if revision.id is null or revision.status in ('issued','superseded') or reviewer.id is null
    or reviewer.engagement_id<>revision.engagement_id then raise exception 'Review must belong to the active revision and engagement.'; end if;
  if new.kind in ('criteria','eor_sixty') then
    select jurisdiction into site_jurisdiction from public.engineering_site_records
      where engagement_id=revision.engagement_id and kind='intake' and status='verified'
      order by created_at desc,id desc limit 1;
    if reviewer.reviewer_role<>'eor' or reviewer.discipline<>revision.discipline
      or reviewer.license_verified_on is null or reviewer.license_verified_on>new.reviewed_on
      or reviewer.license_expires_on<new.reviewed_on
      or site_jurisdiction is null or lower(btrim(site_jurisdiction))<>lower(btrim(reviewer.license_jurisdiction)) then
      raise exception 'The assigned EOR needs verified coverage for the site jurisdiction and discipline.';
    end if;
    if new.kind='criteria' and (revision.stage='production' or revision.status<>'draft') then
      raise exception 'Record criteria approval before starting engineered work.';
    end if;
    if new.kind='eor_sixty' and (revision.stage<>'sixty' or revision.status<>'working') then
      raise exception 'EOR 60 percent review applies to the working 60 percent revision.';
    end if;
  elsif new.kind='constructability' and (
    reviewer.reviewer_role<>'field' or lower(btrim(reviewer.person))=lower(btrim(author.person))
  ) then raise exception 'An independent assigned field reviewer must record constructability evidence.';
  elsif new.kind='qa' and (reviewer.reviewer_role<>'qa' or lower(btrim(reviewer.person))=lower(btrim(author.person))) then
    raise exception 'An independent assigned QA reviewer is required.';
  end if;
  if new.kind in ('constructability','qa') and revision.status<>'review' then
    raise exception 'Move the revision into review before recording issue checks.';
  end if;
  return new;
end
$$;
create trigger validate_engineering_review before insert on public.engineering_review_evidence
  for each row execute function public.validate_engineering_review();

create function bd_commercial_private.transition_engineering_revision(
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
    if r.stage='final' and not exists(select 1 from public.engineering_review_evidence ev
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

revoke execute on function bd_commercial_private.transition_engineering_revision(uuid,text,date,text) from public,anon;
grant execute on function bd_commercial_private.transition_engineering_revision(uuid,text,date,text) to authenticated;
create function public.transition_engineering_revision(p_revision uuid,p_status text,p_issued_on date default null,p_evidence text default null)
returns uuid language sql security invoker set search_path='' as $$
  select bd_commercial_private.transition_engineering_revision(p_revision,p_status,p_issued_on,p_evidence)
$$;
revoke execute on function public.transition_engineering_revision(uuid,text,date,text) from public,anon;
grant execute on function public.transition_engineering_revision(uuid,text,date,text) to authenticated;

do $$ declare t text; begin
  foreach t in array array['engineering_site_records','engineering_assignments','engineering_deliverable_revisions','engineering_review_evidence'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('create policy engineering_internal_select on public.%I for select to authenticated using (public.current_user_role()::text=''phil'')',t);
    execute format('create policy engineering_internal_insert on public.%I for insert to authenticated with check (public.current_user_role()::text=''phil'' and auth.uid()=created_by)',t);
    if t<>'engineering_review_evidence' then
      execute format('create trigger engineering_scope_guard before insert on public.%I for each row execute function public.validate_engineering_scope()',t);
    end if;
    if t<>'engineering_deliverable_revisions' then
      execute format('create trigger engineering_immutable before update or delete on public.%I for each row execute function public.bd_manifest_immutable()',t);
    end if;
  end loop;
end $$;
grant insert(engagement_id,kind,title,revision,notes,responsible_party,jurisdiction,source_url,reviewed_on,due_on,status,budget_cents)
  on public.engineering_site_records to authenticated;
grant insert(engagement_id,discipline,reviewer_role,person,partner_org,assignment_url,license_jurisdiction,
  license_reference,license_expires_on,license_verified_on,license_source) on public.engineering_assignments to authenticated;
grant insert(engagement_id,document_code,title,revision,discipline,stage,author_id,source_url,due_on)
  on public.engineering_deliverable_revisions to authenticated;
grant insert(revision_id,kind,reviewer_id,evidence_url,reviewed_on,note) on public.engineering_review_evidence to authenticated;

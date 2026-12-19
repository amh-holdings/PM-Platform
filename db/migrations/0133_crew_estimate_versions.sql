-- Company-owned immutable crew/pricing basis and independent estimate candidates.
create table public.crew_assembly_versions (
  id uuid primary key default gen_random_uuid(),
  operating_company text not null check(operating_company in ('AHC','AMH')),
  name text not null check(length(btrim(name)) between 1 and 150),
  revision text not null check(length(btrim(revision)) between 1 and 50),
  category text not null check(category in ('clearing','grading','roads','erosion','piles','racking','modules','trenching','conduit','grounding','equipment','terminations','commissioning')),
  unit text not null check(length(btrim(unit)) between 1 and 20),
  production_per_shift numeric(14,4) check(production_per_shift between .0001 and 1000000000),
  labor_per_shift_cents bigint check(labor_per_shift_cents between 0 and 10000000000),
  equipment_per_shift_cents bigint check(equipment_per_shift_cents between 0 and 10000000000),
  shift_hours numeric(4,2) check(shift_hours between .25 and 24),
  wage_basis text not null check(length(btrim(wage_basis)) between 1 and 150),
  region text not null check(length(btrim(region)) between 1 and 150),
  composition text not null check(length(btrim(composition)) between 1 and 2000),
  reviewed boolean not null default false,
  evidence_url text check(evidence_url ~* '^https?://[^[:space:]]+$'),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(operating_company,name,revision),
  check(not reviewed or num_nonnulls(production_per_shift,labor_per_shift_cents,equipment_per_shift_cents,shift_hours,evidence_url)=5)
);
create trigger crew_assembly_immutable before update or delete on public.crew_assembly_versions
  for each row execute function public.bd_manifest_immutable();

create table public.crew_estimate_versions (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.bd_opportunities(id) on delete restrict,
  line_id uuid not null references public.bid_sheet_lines(id) on delete restrict,
  crew_version_id uuid not null references public.crew_assembly_versions(id) on delete restrict,
  revision text not null check(length(btrim(revision)) between 1 and 50),
  total_quantity numeric(14,4) not null check(total_quantity between .0001 and 1000000000),
  self_quantity numeric(14,4) not null check(self_quantity between .0001 and 1000000000 and self_quantity<=total_quantity),
  subcontract_cents bigint not null default 0 check(subcontract_cents between 0 and 1000000000000),
  subcontract_source text check(subcontract_source ~* '^https?://[^[:space:]]+$'),
  crew_count integer not null check(crew_count between 1 and 100),
  productivity_factor numeric(8,4) not null check(productivity_factor between .0001 and 10),
  overtime_per_shift_cents bigint not null default 0 check(overtime_per_shift_cents between 0 and 10000000000),
  minimum_equipment_days integer not null default 0 check(minimum_equipment_days between 0 and 365),
  material_unit_cents bigint not null default 0 check(material_unit_cents between 0 and 10000000000),
  waste_factor numeric(6,4) not null default 0 check(waste_factor between 0 and 1),
  mobilization_cents bigint not null default 0 check(mobilization_cents between 0 and 1000000000000),
  gc_per_workday_cents bigint not null default 0 check(gc_per_workday_cents between 0 and 10000000000),
  basis text not null check(length(btrim(basis)) between 1 and 2000),
  source_url text not null check(source_url ~* '^https?://[^[:space:]]+$'),
  crew_days numeric not null default 0,
  workdays integer not null default 0,
  labor_cents bigint not null default 0,
  equipment_cents bigint not null default 0,
  material_cents bigint not null default 0,
  direct_cents bigint not null default 0,
  gc_cents bigint not null default 0,
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(line_id,revision),
  check((self_quantity=total_quantity and subcontract_cents=0 and subcontract_source is null)
    or (self_quantity<total_quantity and subcontract_source is not null))
);
create function public.calculate_crew_estimate()
returns trigger language plpgsql set search_path='' as $$
declare crew public.crew_assembly_versions%rowtype;
declare company text;
declare shifts numeric;
declare active_crews integer;
begin
  select coalesce((select e.operating_company from public.service_engagements e
    where e.opportunity_id=o.id or (o.project_id is not null and e.project_id=o.project_id)
    order by (e.operating_company='AMH') desc limit 1),'AHC') into company
  from public.bd_opportunities o where o.id=new.opportunity_id;
  select * into crew from public.crew_assembly_versions where id=new.crew_version_id;
  if company is null or crew.id is null or crew.operating_company<>company or not crew.reviewed then
    raise exception 'Select a reviewed crew basis belonging to the opportunity company.';
  end if;
  if not exists(select 1 from public.bid_sheet_lines l join public.bid_sheets s on s.id=l.sheet_id
    where l.id=new.line_id and s.opportunity_id=new.opportunity_id
      and lower(btrim(l.uom))=lower(btrim(crew.unit)) and (l.qty is null or l.qty=new.total_quantity)) then
    raise exception 'Estimate line must belong to this opportunity and match the crew unit and retained quantity.';
  end if;
  new.crew_days := new.self_quantity/(crew.production_per_shift*new.productivity_factor);
  if new.crew_days>1000000 then raise exception 'Crew duration exceeds the supported planning range.'; end if;
  shifts:=ceil(new.crew_days);
  active_crews:=least(new.crew_count,shifts::integer);
  new.workdays:=ceil(new.crew_days/active_crews);
  new.labor_cents:=shifts*(crew.labor_per_shift_cents+new.overtime_per_shift_cents);
  new.equipment_cents:=greatest(shifts,active_crews*new.minimum_equipment_days::numeric)*crew.equipment_per_shift_cents;
  new.material_cents:=round(new.self_quantity*(1+new.waste_factor)*new.material_unit_cents);
  new.direct_cents:=new.labor_cents+new.equipment_cents+new.material_cents+new.mobilization_cents+new.subcontract_cents;
  new.gc_cents:=new.workdays*new.gc_per_workday_cents;
  return new;
end
$$;
create trigger crew_estimate_calculate before insert on public.crew_estimate_versions for each row execute function public.calculate_crew_estimate();
create trigger crew_estimate_immutable before update or delete on public.crew_estimate_versions for each row execute function public.bd_manifest_immutable();
create table public.crew_estimate_reviews (
  estimate_id uuid primary key references public.crew_estimate_versions(id) on delete restrict,
  evidence_url text not null check(evidence_url ~* '^https?://[^[:space:]]+$'),
  reviewed_by uuid not null default auth.uid() references public.profiles(id),
  reviewed_at timestamptz not null default now()
);
create trigger crew_estimate_review_immutable before update or delete on public.crew_estimate_reviews for each row execute function public.bd_manifest_immutable();
alter table public.crew_assembly_versions enable row level security;
alter table public.crew_estimate_versions enable row level security;
alter table public.crew_estimate_reviews enable row level security;
revoke all on public.crew_assembly_versions,public.crew_estimate_versions,public.crew_estimate_reviews from public,anon,authenticated;
grant select on public.crew_assembly_versions,public.crew_estimate_versions,public.crew_estimate_reviews to authenticated;
grant insert(operating_company,name,revision,category,unit,production_per_shift,labor_per_shift_cents,equipment_per_shift_cents,shift_hours,
  wage_basis,region,composition,reviewed,evidence_url) on public.crew_assembly_versions to authenticated;
grant insert(opportunity_id,line_id,crew_version_id,revision,total_quantity,self_quantity,subcontract_cents,subcontract_source,
  crew_count,productivity_factor,overtime_per_shift_cents,minimum_equipment_days,material_unit_cents,waste_factor,mobilization_cents,
  gc_per_workday_cents,basis,source_url) on public.crew_estimate_versions to authenticated;
grant insert(estimate_id,evidence_url) on public.crew_estimate_reviews to authenticated;
create policy crew_assembly_internal on public.crew_assembly_versions for all to authenticated
  using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid() is not null);
create policy crew_estimate_internal on public.crew_estimate_versions for all to authenticated
  using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid() is not null);
create policy crew_estimate_review_internal on public.crew_estimate_reviews for all to authenticated
  using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid() is not null);

-- Publish a reviewed direct-cost scenario as a distinct candidate in the existing
-- leveling sheet. The existing carry controls still determine the eventual owner price.
create table public.crew_estimate_publications (
  estimate_id uuid primary key references public.crew_estimate_reviews(estimate_id) on delete restrict,
  bidder_id uuid not null unique references public.bid_sheet_bidders(id) on delete restrict,
  published_by uuid not null references public.profiles(id),
  published_at timestamptz not null default now()
);
create trigger crew_estimate_publication_immutable before update or delete on public.crew_estimate_publications
  for each row execute function public.bd_manifest_immutable();
alter table public.crew_estimate_publications enable row level security;
revoke all on public.crew_estimate_publications from public,anon,authenticated;
grant select on public.crew_estimate_publications to authenticated;
create policy crew_estimate_publication_internal on public.crew_estimate_publications for select to authenticated
  using(public.current_user_role()::text='phil');
create function public.publish_crew_estimate(p_estimate uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare estimate public.crew_estimate_versions%rowtype;
declare sheet public.bid_sheets%rowtype;
declare line public.bid_sheet_lines%rowtype;
declare crew public.crew_assembly_versions%rowtype;
declare candidate uuid;
declare current_stage text;
declare company text;
begin
  if public.current_user_role()::text is distinct from 'phil' or auth.uid() is null then raise exception 'Not authorized.'; end if;
  select * into estimate from public.crew_estimate_versions where id=p_estimate;
  if estimate.id is null or not exists(select 1 from public.crew_estimate_reviews where estimate_id=p_estimate) then
    raise exception 'Review the estimate candidate before publishing.';
  end if;
  select stage::text into current_stage from public.bd_opportunities where id=estimate.opportunity_id for no key update;
  select * into sheet from public.bid_sheets where opportunity_id=estimate.opportunity_id for no key update;
  select bidder_id into candidate from public.crew_estimate_publications where estimate_id=p_estimate;
  if candidate is not null then return candidate; end if;
  if current_stage is null or current_stage not in ('lead','bidding','submitted','shortlist') then raise exception 'Only open opportunities accept new candidates.'; end if;
  select * into line from public.bid_sheet_lines where id=estimate.line_id and sheet_id=sheet.id for no key update;
  select * into crew from public.crew_assembly_versions where id=estimate.crew_version_id;
  select coalesce((select e.operating_company from public.service_engagements e
    where e.opportunity_id=o.id or (o.project_id is not null and e.project_id=o.project_id)
    order by (e.operating_company='AMH') desc limit 1),'AHC') into company
  from public.bd_opportunities o where o.id=estimate.opportunity_id;
  if company is distinct from crew.operating_company then raise exception 'Crew ownership no longer matches the opportunity.'; end if;
  if line.id is null or line.qty is distinct from estimate.total_quantity or lower(btrim(line.uom))<>lower(btrim(crew.unit)) then
    raise exception 'The retained quantity or unit changed. Recalculate and review a new candidate.';
  end if;
  insert into public.bid_sheet_bidders(company_id,sheet_id,section,name,status,sort,notes)
    values(sheet.company_id,sheet.id,line.section,'Crew scenario - '||estimate.revision,'received',
      (select count(*) from public.bid_sheet_bidders where sheet_id=sheet.id and section=line.section),
      jsonb_build_object('crew_estimate_id',estimate.id,'crew_version_id',crew.id,'source_url',estimate.source_url,
        'direct_cents',estimate.direct_cents,'gc_cents_separate',estimate.gc_cents)::text)
    returning id into candidate;
  insert into public.bid_sheet_bids(company_id,line_id,bidder_id,amount,scope)
    values(sheet.company_id,line.id,candidate,estimate.direct_cents::numeric/100,'included');
  insert into public.crew_estimate_publications(estimate_id,bidder_id,published_by)
    values(estimate.id,candidate,auth.uid());
  return candidate;
end
$$;
revoke execute on function public.publish_crew_estimate(uuid) from public,anon;
grant execute on function public.publish_crew_estimate(uuid) to authenticated;

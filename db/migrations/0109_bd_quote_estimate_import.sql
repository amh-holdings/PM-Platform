-- Explicitly map confirmed inbound quote lines into the existing estimate.
-- An import is a dated snapshot, not a live formula link; a later quote is
-- a new bid round, and never silently replaces a priced estimate.
-- Transaction is owned by scripts/db/migrate.mjs.
alter table public.bid_sheet_bidders add column if not exists source_rfp_bidder_id uuid;
create unique index if not exists bid_sheet_bidder_quote_section_key
  on public.bid_sheet_bidders(sheet_id,section,source_rfp_bidder_id) where source_rfp_bidder_id is not null;
create table if not exists public.bd_quote_imports (
  id uuid primary key default gen_random_uuid(),
  sheet_id uuid not null references public.bid_sheets(id) on delete cascade,
  source_rfp_bidder_id uuid not null,
  source_confirmed_at timestamptz not null,
  source_snapshot jsonb not null,
  imported_by uuid not null default auth.uid() references public.profiles(id),
  imported_at timestamptz not null default now(),
  unique(sheet_id,source_rfp_bidder_id)
);
alter table public.bd_quote_imports enable row level security;
drop policy if exists bd_quote_imports_read on public.bd_quote_imports;
create policy bd_quote_imports_read on public.bd_quote_imports for select to authenticated
  using(public.current_user_role()='phil');

create or replace function public.import_bd_quote(p_opp_id uuid,p_bidder_id uuid,p_mapping jsonb)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare
  s public.bid_sheets%rowtype; b public.rfp_bidders%rowtype;
  v_import uuid; v_est_bidder uuid; v_sec text; v_count integer; v_map_count integer;
begin
  if auth.uid() is null or coalesce(public.current_user_role()::text,'') <> 'phil' then raise exception 'Not authorized'; end if;
  select * into s from public.bid_sheets where opportunity_id=p_opp_id for update;
  if not found then raise exception 'Start the estimate first'; end if;
  select * into b from public.rfp_bidders where id=p_bidder_id for update;
  if not found or b.lines_confirmed_at is null or b.status not in ('received','carried') then raise exception 'A confirmed received quote is required'; end if;
  if not exists(select 1 from public.rfp_rounds r where r.id=b.round_id and r.opportunity_id=p_opp_id) then raise exception 'Quote belongs to another opportunity'; end if;
  if exists(select 1 from public.bd_quote_imports where sheet_id=s.id and source_rfp_bidder_id=b.id) then raise exception 'Quote already imported; create a new round for a revised quote'; end if;
  if jsonb_typeof(p_mapping) <> 'object' then raise exception 'Mapping required'; end if;
  perform id from public.rfp_bid_lines where bidder_id=b.id for share;
  select count(*) into v_count from public.rfp_bid_lines where bidder_id=b.id and amount is not null;
  select count(*) into v_map_count from jsonb_each_text(p_mapping);
  if v_count=0 or v_map_count<>v_count or exists(
    select 1 from public.rfp_bid_lines l where l.bidder_id=b.id and l.amount is not null and not(p_mapping ? l.id::text)
  ) then raise exception 'Review every priced line'; end if;
  if exists(select 1 from jsonb_each_text(p_mapping) m where m.value is null or
    (m.value <> 'skip' and not exists(select 1 from public.bid_sheet_lines l where l.sheet_id=s.id and l.id::text=m.value))) then
    raise exception 'Map each line to this estimate or explicitly skip it';
  end if;
  if not exists(select 1 from jsonb_each_text(p_mapping) m where m.value <> 'skip') then raise exception 'Map at least one priced line'; end if;
  if exists(
    select 1 from public.rfp_bid_lines q join public.bid_sheet_lines l on l.id::text=p_mapping->>q.id::text and l.sheet_id=s.id
    where q.bidder_id=b.id and q.amount is not null group by l.id having sum(q.amount)<0
  ) then raise exception 'A mapped estimate line totals a negative amount; resolve the discount basis first'; end if;
  -- Refuse to count the same firm twice, including an older imported revision.
  if exists(select 1 from public.bid_sheet_bidders eb where eb.sheet_id=s.id and lower(btrim(eb.name))=lower(btrim(b.firm))
    and eb.section in (select distinct l.section from public.bid_sheet_lines l join jsonb_each_text(p_mapping) m on l.id::text=m.value where l.sheet_id=s.id)
    ) then
    raise exception 'This firm already has an estimate bidder in a mapped section; reconcile the old pricing before importing a revision';
  end if;
  insert into public.bd_quote_imports(sheet_id,source_rfp_bidder_id,source_confirmed_at,source_snapshot)
    values(s.id,b.id,b.lines_confirmed_at,jsonb_build_object('bidder',to_jsonb(b),'mapping',p_mapping,'lines',
      (select coalesce(jsonb_agg(to_jsonb(q) order by q.sort_order),'[]'::jsonb) from public.rfp_bid_lines q where q.bidder_id=b.id)))
    returning id into v_import;
  for v_sec in select distinct l.section from public.bid_sheet_lines l join jsonb_each_text(p_mapping) m on l.id::text=m.value where l.sheet_id=s.id loop
    insert into public.bid_sheet_bidders(company_id,sheet_id,section,name,status,sort,contact,email,notes,source_rfp_bidder_id)
      values(s.company_id,s.id,v_sec,b.firm,'received',
        (select coalesce(max(sort),0)+100 from public.bid_sheet_bidders where sheet_id=s.id and section=v_sec),
        b.contact_name,b.contact_email,'Imported confirmed quote; review scope and carry basis.',b.id)
      returning id into v_est_bidder;
    insert into public.bid_sheet_bids(company_id,line_id,bidder_id,amount,scope)
      select s.company_id,l.id,v_est_bidder,sum(q.amount),'included'
      from public.rfp_bid_lines q join public.bid_sheet_lines l on l.id::text=p_mapping->>q.id::text
      where q.bidder_id=b.id and q.amount is not null and l.sheet_id=s.id and l.section=v_sec group by l.id;
  end loop;
  return v_import;
end $$;
revoke all on function public.import_bd_quote(uuid,uuid,jsonb) from public,anon;
grant execute on function public.import_bd_quote(uuid,uuid,jsonb) to authenticated;

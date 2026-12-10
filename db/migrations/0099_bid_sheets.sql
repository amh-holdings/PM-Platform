-- Bid sheet on a BD bid: the AHC RFP Bid Leveling template, in the platform (phase 1,
-- subcontracted work). 2026-12-10.
--
-- One sheet per opportunity. Lines are the template's codes (B Engineering through
-- G Commissioning, each section's sub GC and insurance lines included); section A is the
-- template's "A GC Build": staff by phase and site facilities by month, driven by the
-- schedule's weeks. Sub prices are entered per bidder per line and carried low /
-- average / high / AHC estimate, as the template does.
--
-- install: who installs a line. Phase 1 prices 'sub' and 'ns' (not in scope); 'self' is
--   stored now so phase 2 (self-perform: crews, production, libraries) plugs in without
--   a data migration.
-- material: who furnishes it. 'owner' excludes it; 'epc' adds the EPC's own material
--   cost (epc_material_amount) to the sub's labor price. No assumed split.
--
-- company_id on every table defaults to AHC, as with takeoff (0096).
-- Who: phil and bd, like the rest of BD (0074). Bid prices and margin included.
--
-- Apply via Supabase SQL Editor (project sksfyygufnnbzrmneccx). Safe to re-run.

create table if not exists public.bid_sheets (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default 'f27015e7-3d35-427b-b384-27c3c8fbd600',
  opportunity_id uuid not null unique references public.bd_opportunities(id) on delete cascade,
  -- Schedule (template "Schedule" tab feeds A GC Build)
  precon_weeks numeric(6,1) not null default 6,
  construction_weeks numeric(6,1) not null default 16,
  closeout_weeks numeric(6,1) not null default 4,
  -- Pricing standards (template Summary tab)
  default_carry text not null default 'avg' check (default_carry in ('low', 'avg', 'high', 'ahc')),
  insurance_pct numeric(5,2) not null default 1,
  bond_pct numeric(5,2) not null default 2,
  contingency_pct numeric(5,2) not null default 5,
  overhead_pct numeric(5,2) not null default 0,
  profit_pct numeric(5,2) not null default 8,
  -- Commercial inputs (template Section H)
  sales_tax_pct numeric(5,2) not null default 0,
  escalation_pct numeric(5,2) not null default 0,
  allowances numeric(14,2) not null default 0,
  notes text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.bid_sheet_lines (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default 'f27015e7-3d35-427b-b384-27c3c8fbd600',
  sheet_id uuid not null references public.bid_sheets(id) on delete cascade,
  section text not null check (section in ('B', 'C', 'D', 'E', 'F', 'G')),
  code text not null,
  name text not null,
  uom text not null,
  sort integer not null default 0,
  qty numeric(14,3),
  qty_source text check (qty_source in ('takeoff', 'entered')),
  -- What the takeoff measured behind an LS line ("2,675 LF silt fence ...").
  qty_note text,
  install text not null default 'sub' check (install in ('sub', 'self', 'ns')),
  material text not null default 'sub' check (material in ('sub', 'epc', 'owner')),
  epc_material_amount numeric(14,2),
  -- null = the sheet's default_carry
  carry text check (carry in ('low', 'avg', 'high', 'ahc')),
  ahc_estimate numeric(14,2),
  notes text,
  updated_at timestamptz not null default now(),
  unique (sheet_id, code)
);
create index if not exists bid_sheet_lines_sheet_idx on public.bid_sheet_lines (sheet_id, sort);

create table if not exists public.bid_sheet_bidders (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default 'f27015e7-3d35-427b-b384-27c3c8fbd600',
  sheet_id uuid not null references public.bid_sheets(id) on delete cascade,
  section text not null check (section in ('B', 'C', 'D', 'E', 'F', 'G')),
  name text not null,
  -- template Bidders tab statuses
  status text not null default 'invited'
    check (status in ('invited', 'intent', 'received', 'at_risk', 'declined', 'awarded')),
  sort integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists bid_sheet_bidders_sheet_idx on public.bid_sheet_bidders (sheet_id, section, sort);

create table if not exists public.bid_sheet_bids (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default 'f27015e7-3d35-427b-b384-27c3c8fbd600',
  line_id uuid not null references public.bid_sheet_lines(id) on delete cascade,
  bidder_id uuid not null references public.bid_sheet_bidders(id) on delete cascade,
  amount numeric(14,2) not null check (amount >= 0),
  updated_at timestamptz not null default now(),
  unique (line_id, bidder_id)
);

-- Template "A GC Build": staff charged by phase, facilities by month on site.
create table if not exists public.bid_sheet_gc_rows (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default 'f27015e7-3d35-427b-b384-27c3c8fbd600',
  sheet_id uuid not null references public.bid_sheets(id) on delete cascade,
  kind text not null check (kind in ('staff', 'facility')),
  code text not null,
  item text not null,
  weekly_rate numeric(12,2),
  pct_precon numeric(5,2),
  pct_construction numeric(5,2),
  pct_closeout numeric(5,2),
  monthly_rate numeric(12,2),
  one_time numeric(12,2),
  notes text,
  sort integer not null default 0
);
create index if not exists bid_sheet_gc_rows_sheet_idx on public.bid_sheet_gc_rows (sheet_id, kind, sort);

drop trigger if exists bid_sheets_touch on public.bid_sheets;
create trigger bid_sheets_touch before update on public.bid_sheets
  for each row execute function public.bd_touch_updated_at();
drop trigger if exists bid_sheet_lines_touch on public.bid_sheet_lines;
create trigger bid_sheet_lines_touch before update on public.bid_sheet_lines
  for each row execute function public.bd_touch_updated_at();
drop trigger if exists bid_sheet_bids_touch on public.bid_sheet_bids;
create trigger bid_sheet_bids_touch before update on public.bid_sheet_bids
  for each row execute function public.bd_touch_updated_at();

-- ============ ROW LEVEL SECURITY ============
do $$
declare t text;
begin
  foreach t in array array['bid_sheets', 'bid_sheet_lines', 'bid_sheet_bidders', 'bid_sheet_bids', 'bid_sheet_gc_rows'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_all', t);
    execute format($f$create policy %I on public.%I for all to authenticated
      using (public.current_user_role() in ('phil', 'bd'))
      with check (public.current_user_role() in ('phil', 'bd'))$f$, t || '_all', t);
  end loop;
end $$;

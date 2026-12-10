-- Takeoff on a BD bid: site files (KML, KMZ, GeoJSON, shapefile) in, bid
-- quantities out. Moved from the estimating app 2026-12-10. The measuring is
-- done in TypeScript (src/lib/geo), so no PostGIS: the geometry is stored as
-- GeoJSON for the record, and the measured numbers sit beside it.
--
-- Who sees it: phil and bd, the same as the rest of BD (0074).
--
-- company_id on every table: one company today, so it defaults to AHC. It is
-- here so that letting other companies in later is a policy change, not a data
-- migration. The value matches AHC in the estimating app.
--
-- Re-import: a revised file updates the matching line (same scope, same layer)
-- and leaves the estimator's override standing. match_key is that identity,
-- unique per bid, so a second upload can never double-book a quantity.
--
-- Apply via Supabase SQL Editor (project sksfyygufnnbzrmneccx). Safe to re-run.

-- ============ SOURCE FILES ============

create table if not exists public.takeoff_sources (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default 'f27015e7-3d35-427b-b384-27c3c8fbd600',
  opportunity_id uuid not null references public.bd_opportunities(id) on delete cascade,
  kind text not null check (kind in ('kml', 'kmz', 'geojson', 'shapefile')),
  file_name text not null,
  -- The original file in the takeoff-files bucket. A quantity is only as
  -- defensible as the file it came from.
  storage_path text,
  size_bytes bigint,
  -- The .prj WKT verbatim. Sweet Springs ships NAD83_NSRS2007_Virginia_South_ftUS
  -- with no EPSG tag, so the WKT itself is the only reliable record.
  source_crs_wkt text,
  source_crs_label text,
  content_sha256 text,
  parser_version text,
  warnings jsonb not null default '[]'::jsonb,
  uploaded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists takeoff_sources_opportunity_idx
  on public.takeoff_sources (opportunity_id, created_at desc);

-- ============ LAYERS AND SHAPES ============

create table if not exists public.takeoff_layers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default 'f27015e7-3d35-427b-b384-27c3c8fbd600',
  source_id uuid not null references public.takeoff_sources(id) on delete cascade,
  name text not null,
  -- From KML ExtendedData. These files are CAD exports, so the CAD layer
  -- survives revisions ("Fence R1" becomes "Fence R2"; the CAD layer stays "Fence").
  cad_layer text,
  geometry_type text,
  feature_count int not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists takeoff_layers_source_idx on public.takeoff_layers (source_id);

create table if not exists public.takeoff_features (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default 'f27015e7-3d35-427b-b384-27c3c8fbd600',
  layer_id uuid not null references public.takeoff_layers(id) on delete cascade,
  geojson jsonb not null,
  properties jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists takeoff_features_layer_idx on public.takeoff_features (layer_id);

-- ============ BID QUANTITIES ============

create table if not exists public.takeoff_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null default 'f27015e7-3d35-427b-b384-27c3c8fbd600',
  opportunity_id uuid not null references public.bd_opportunities(id) on delete cascade,
  -- The layer it was last measured from. A re-import moves this to the new file.
  layer_id uuid references public.takeoff_layers(id) on delete set null,
  match_key text not null,
  scope_code text not null,
  label text not null,
  unit text not null,
  -- derived is never overwritten by a person; a re-import replaces it. The
  -- override stands beside it. Overwriting an override on re-import is how you
  -- lose an estimator for good.
  derived_quantity numeric(14,4),
  previous_derived_quantity numeric(14,4),
  manual_override numeric(14,4),
  override_reason text,
  quantity numeric(14,4) generated always as (coalesce(manual_override, derived_quantity)) stored,
  is_pay_item boolean not null default true,
  computation jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (opportunity_id, match_key)
);

create index if not exists takeoff_items_opportunity_idx on public.takeoff_items (opportunity_id);

drop trigger if exists takeoff_items_touch on public.takeoff_items;
create trigger takeoff_items_touch before update on public.takeoff_items
  for each row execute function public.bd_touch_updated_at();

-- ============ ROW LEVEL SECURITY ============

alter table public.takeoff_sources enable row level security;
alter table public.takeoff_layers enable row level security;
alter table public.takeoff_features enable row level security;
alter table public.takeoff_items enable row level security;

drop policy if exists "takeoff_all_sources" on public.takeoff_sources;
create policy "takeoff_all_sources" on public.takeoff_sources
  for all to authenticated
  using (public.current_user_role() in ('phil', 'bd'))
  with check (public.current_user_role() in ('phil', 'bd'));

drop policy if exists "takeoff_all_layers" on public.takeoff_layers;
create policy "takeoff_all_layers" on public.takeoff_layers
  for all to authenticated
  using (public.current_user_role() in ('phil', 'bd'))
  with check (public.current_user_role() in ('phil', 'bd'));

drop policy if exists "takeoff_all_features" on public.takeoff_features;
create policy "takeoff_all_features" on public.takeoff_features
  for all to authenticated
  using (public.current_user_role() in ('phil', 'bd'))
  with check (public.current_user_role() in ('phil', 'bd'));

drop policy if exists "takeoff_all_items" on public.takeoff_items;
create policy "takeoff_all_items" on public.takeoff_items
  for all to authenticated
  using (public.current_user_role() in ('phil', 'bd'))
  with check (public.current_user_role() in ('phil', 'bd'));

-- ============ FILE STORAGE ============
-- Private bucket for the original site files: <opportunity_id>/<uuid>-<name>.
-- 50 MB matches project-documents; the upload itself is capped lower by the
-- server action body limit (next.config.mjs).

insert into storage.buckets (id, name, public, file_size_limit)
values ('takeoff-files', 'takeoff-files', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

drop policy if exists "takeoff_read_objects" on storage.objects;
drop policy if exists "takeoff_write_objects" on storage.objects;
drop policy if exists "takeoff_delete_objects" on storage.objects;

create policy "takeoff_read_objects" on storage.objects
  for select to authenticated
  using (bucket_id = 'takeoff-files' and public.current_user_role() in ('phil', 'bd'));

create policy "takeoff_write_objects" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'takeoff-files' and public.current_user_role() in ('phil', 'bd'));

create policy "takeoff_delete_objects" on storage.objects
  for delete to authenticated
  using (bucket_id = 'takeoff-files' and public.current_user_role() in ('phil', 'bd'));

-- Takeoff round 1 (2026-12-10): the rest of the civil sources. 0096 allowed map files
-- only. This adds CAD (DXF), PDF plan sets, spreadsheets (an engineer's quantity sheet
-- or a BOM), and quantities estimated from system size when there is no drawing yet.
--
-- Apply via Supabase SQL Editor (project sksfyygufnnbzrmneccx). Safe to re-run.

alter table public.takeoff_sources drop constraint if exists takeoff_sources_kind_check;
alter table public.takeoff_sources add constraint takeoff_sources_kind_check
  check (kind in ('kml', 'kmz', 'geojson', 'shapefile', 'dxf', 'pdf', 'spreadsheet', 'size'));

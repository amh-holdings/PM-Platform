-- Takeoff from PDF drawings (2026-12-29).
--
-- 1. Automatic measuring. The review job on Phil's Mac reads each drawing PDF that kept
--    its CAD layers, finds the scale in the title block, and measures the line work on
--    each layer. The shapes go to storage (measure_path); the app turns them into
--    takeoff lines through the same engine as a DXF.
-- 2. Proposed, then accepted. A quantity read off a drawing by the job is a proposal
--    until someone accepts it. needs_review lines show on the takeoff page but do not
--    reach the bid sheet. Lines measured by hand in the viewer are accepted as made.
-- 3. Design facts. The job reads the PVsyst report, SLD and bid form for module count,
--    inverter count and system size (doc_facts), so the page can cross-check sources.
--
-- Apply via Supabase SQL Editor (project sksfyygufnnbzrmneccx). Safe to re-run.

alter table public.takeoff_sources add column if not exists measure_status text;
alter table public.takeoff_sources drop constraint if exists takeoff_sources_measure_status_check;
alter table public.takeoff_sources add constraint takeoff_sources_measure_status_check
  check (measure_status is null or measure_status in
    ('measured', 'imported', 'no_layers', 'no_scale', 'failed'));
alter table public.takeoff_sources add column if not exists measure_note text;
alter table public.takeoff_sources add column if not exists measure_path text;
alter table public.takeoff_sources add column if not exists measured_at timestamptz;
alter table public.takeoff_sources add column if not exists doc_facts jsonb;

alter table public.takeoff_items add column if not exists needs_review boolean not null default false;
alter table public.takeoff_items add column if not exists reviewed_by uuid
  references public.profiles (id) on delete set null;
alter table public.takeoff_items add column if not exists reviewed_at timestamptz;

create index if not exists takeoff_sources_measure_idx
  on public.takeoff_sources (opportunity_id) where measure_status = 'measured';

-- RFP intake document review (2026-12-23).
-- Phil uploads the whole RFP package; each file lands as "pending". "Send for review"
-- marks the package "requested", and the review job on Phil's Mac (Claude Code on his
-- own account) reads each file and writes back its category and a one-line reason.
-- Files it is unsure about are marked "needs_look" for a one-click human decision.
--
-- Also accepts Word documents as retained source files (kind 'document').
--
-- Apply via Supabase SQL Editor (project sksfyygufnnbzrmneccx). Safe to re-run.

alter table public.takeoff_sources drop constraint if exists takeoff_sources_kind_check;
alter table public.takeoff_sources add constraint takeoff_sources_kind_check
  check (kind in ('kml', 'kmz', 'geojson', 'shapefile', 'dxf', 'pdf', 'spreadsheet', 'size', 'document'));

alter table public.takeoff_sources add column if not exists doc_category text;
alter table public.takeoff_sources add column if not exists doc_review_status text not null default 'pending';
alter table public.takeoff_sources add column if not exists doc_review_note text;
alter table public.takeoff_sources add column if not exists doc_reviewed_at timestamptz;

alter table public.takeoff_sources drop constraint if exists takeoff_sources_doc_review_status_check;
alter table public.takeoff_sources add constraint takeoff_sources_doc_review_status_check
  check (doc_review_status in ('pending', 'requested', 'reviewing', 'sorted', 'needs_look'));

create index if not exists takeoff_sources_review_queue_idx
  on public.takeoff_sources (doc_review_status) where doc_review_status = 'requested';

-- RFP intake revision tracking (2026-12-23).
-- When the package holds two versions of the same document (an addendum, a v2 bid form),
-- the review job on Phil's Mac marks the older ones superseded and points them at the
-- current file. Nobody records revisions by hand; this replaces the typed-in document
-- register on the intake page.
--
-- Apply via Supabase SQL Editor (project sksfyygufnnbzrmneccx). Safe to re-run.

alter table public.takeoff_sources add column if not exists doc_superseded_by uuid
  references public.takeoff_sources (id) on delete set null;
alter table public.takeoff_sources add column if not exists doc_revision_note text;

alter table public.takeoff_sources drop constraint if exists takeoff_sources_not_self_superseded;
alter table public.takeoff_sources add constraint takeoff_sources_not_self_superseded
  check (doc_superseded_by is null or doc_superseded_by <> id);

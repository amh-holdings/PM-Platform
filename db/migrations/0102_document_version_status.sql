-- Version and status on every document, 2026-12-14.
--
-- Zarina: "Version and status on every document. The sync fills them, I can
-- edit them on the approval screen, and both show as columns on the
-- Documents page."
--
-- version_date: the Rev date in the file name ("Pay Application #01 Rev
--   20260715.pdf"), else the date in the name, else Drive's modified date.
--   Files that are the same document apart from the Rev date share a group;
--   the latest is current, the rest are superseded (0095's superseded_at),
--   hidden by default and left out of the AI Q&A.
-- doc_status: FX fully executed, PX partially executed, Signed (by whom is
--   not said), Stamped, IFC, Draft, Final. FX beats PX of the same document.
--
-- Apply via the Supabase SQL Editor (project sksfyygufnnbzrmneccx). Safe to
-- run more than once. Needs 0095.

alter table public.project_documents
  add column if not exists version_date date,
  add column if not exists doc_status text;

alter table public.project_documents
  drop constraint if exists project_documents_doc_status_check;
alter table public.project_documents
  add constraint project_documents_doc_status_check
  check (doc_status is null or doc_status in ('FX', 'PX', 'Signed', 'Stamped', 'IFC', 'Draft', 'Final'));

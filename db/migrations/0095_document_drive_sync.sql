-- Nightly Drive sync into project Documents, 2026-12-10.
--
-- "Keep the Sussex project's Documents page up to date with final documents
-- from the Sussex Google Shared Drive, with no manual uploads." The sync
-- walks an allow-list of folders, files each one under the type its folder
-- implies, and uploads only what is new or changed.
--
-- Three things the current table cannot answer:
--
--   1. "Have I seen this Drive file before?" Today the only dedup key is
--      file_name plus size_bytes (scripts/bulk-import.mjs), which calls two
--      revisions of the same drawing one file whenever the byte count happens
--      to match, and calls a renamed file a new one.
--
--   2. "Is this row still current?" A new revision replaces its predecessor
--      rather than sitting beside it. The old row stays - Exhibit S and the
--      submittal log care what went out and when - but it leaves the list.
--
--   3. "When did the sync last run, and what did it do?" The Documents page
--      shows it, so a quiet night reads as a quiet night rather than as an
--      outage nobody noticed.
--
-- Apply via Supabase SQL Editor (project sksfyygufnnbzrmneccx). Safe to re-run.

-- 1. Where a document came from in Drive -------------------------------------

alter table public.project_documents
  -- Drive's own id. Stable across renames and moves, which is the whole
  -- reason it is the key and the file name is not.
  add column if not exists drive_file_id text,
  -- Drive's md5Checksum. Absent on Google-native files (a Doc, a Sheet),
  -- which have no bytes, so modified time is the fallback and not the
  -- primary: Drive bumps modifiedTime when somebody opens and re-saves a
  -- file without changing a word, and moving 40 MB for that is waste.
  add column if not exists drive_md5 text,
  add column if not exists drive_modified_at timestamptz,
  -- The folder path the file was found at, relative to the project root, kept
  -- so a mis-filed document can be traced back to the folder that chose its
  -- type without re-walking the tree.
  add column if not exists drive_path text,
  add column if not exists drive_synced_at timestamptz;

-- 2. Supersede rather than duplicate -----------------------------------------

alter table public.project_documents
  -- superseded_at is the switch: set, the row is history. The Documents page
  -- hides it by default and the AI Q&A skips it, so an answer is never quoted
  -- out of a drawing that was reissued in September.
  --
  -- It is the switch rather than superseded_by because of write order. The
  -- replacement has to exist before anything can point at it, and the unique
  -- index below has to let it in - so the old row steps aside first, and only
  -- then is told what replaced it. Keying the index on superseded_by instead
  -- would reject every single replacement.
  add column if not exists superseded_at timestamptz,
  -- Which row replaced it, written straight after the replacement lands. The
  -- audit trail, not the switch. Null on a row retired by hand.
  add column if not exists superseded_by uuid
    references public.project_documents(id) on delete set null;

-- One current row per Drive file per project. Partial, because every
-- hand-uploaded document has a null drive_file_id and there are many of them,
-- and because a superseded row keeps its drive_file_id on purpose: that is
-- the history of that one Drive file.
create unique index if not exists project_documents_drive_file_current_key
  on public.project_documents (project_id, drive_file_id)
  where drive_file_id is not null and superseded_at is null;

-- The list and the Q&A both filter on "current", on every read.
create index if not exists project_documents_current_idx
  on public.project_documents (project_id, category)
  where superseded_at is null;

-- 3. What the sync did, run by run -------------------------------------------

create table if not exists public.project_drive_syncs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  -- 'dry_run' writes nothing and is still recorded: the audit table Zarina
  -- approves is a run, and knowing when it was produced matters.
  mode text not null default 'apply' check (mode in ('dry_run', 'apply')),
  status text not null default 'running'
    check (status in ('running', 'ok', 'partial', 'failed')),
  files_seen integer not null default 0,
  uploaded integer not null default 0,
  superseded integer not null default 0,
  unchanged integer not null default 0,
  skipped integer not null default 0,
  failed integer not null default 0,
  -- Why each skip or failure happened, so "it did nothing again" has an
  -- answer that does not need the terminal it ran in.
  notes text,
  error text
);

create index if not exists project_drive_syncs_project_idx
  on public.project_drive_syncs (project_id, started_at desc);

alter table public.project_drive_syncs enable row level security;

-- Read is AHC only, the same three roles as the submittal log. Dimension and
-- counsel have no business reading our sync internals, and the owner role is
-- exactly who the Exhibit S work is being kept tidy for.
--
-- No write policy on purpose: the only writer is the sync, running on the Mac
-- Mini with the service role key, which bypasses RLS. A missing write policy
-- is the simplest way to say "nothing in the browser writes this".
drop policy if exists "ahc_read_drive_syncs" on public.project_drive_syncs;
create policy "ahc_read_drive_syncs" on public.project_drive_syncs
  for select to authenticated
  using (public.current_user_role() in ('phil', 'zarina', 'ahc_super'));

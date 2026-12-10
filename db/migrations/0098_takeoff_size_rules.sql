-- Estimate-from-size rules, editable in the app (takeoff round 1, 2026-12-10).
--
-- The defaults live in code (src/lib/takeoff-size.ts, DEFAULT_SIZE_RULES): measured off
-- the Kimley-Horn Sweet Spring civil base and approved by Phil 2026-12-10. This table
-- holds only what someone has changed, per company, so a rule nobody touched keeps
-- following the code. One row per company; `rules` maps rule key -> number, `edits`
-- records who changed each one and when.
--
-- Who: phil and bd read (every size estimate uses them); only the full role edits,
-- which the app checks as the editTakeoffRules capability.
--
-- Apply via Supabase SQL Editor (project sksfyygufnnbzrmneccx). Safe to re-run.

create table if not exists public.takeoff_size_rules (
  company_id uuid primary key default 'f27015e7-3d35-427b-b384-27c3c8fbd600',
  rules jsonb not null default '{}'::jsonb,
  edits jsonb not null default '{}'::jsonb,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

drop trigger if exists takeoff_size_rules_touch on public.takeoff_size_rules;
create trigger takeoff_size_rules_touch before update on public.takeoff_size_rules
  for each row execute function public.bd_touch_updated_at();

alter table public.takeoff_size_rules enable row level security;

drop policy if exists "takeoff_rules_read" on public.takeoff_size_rules;
create policy "takeoff_rules_read" on public.takeoff_size_rules
  for select to authenticated
  using (public.current_user_role() in ('phil', 'bd'));

drop policy if exists "takeoff_rules_write" on public.takeoff_size_rules;
create policy "takeoff_rules_write" on public.takeoff_size_rules
  for all to authenticated
  using (public.current_user_role() = 'phil')
  with check (public.current_user_role() = 'phil');

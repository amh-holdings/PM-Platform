-- The next step on a job. Until now the only next step lived on the client
-- (bd_companies.next_step), so a client with several open jobs had one line
-- for all of them. This gives each opportunity its own. The client's next step
-- is untouched and nothing is copied across.
--
-- Nullable, no default, no backfill. The app reads and saves without it, so it
-- is safe to deploy the code before this is applied.

alter table public.bd_opportunities
  add column if not exists next_step text;

notify pgrst, 'reload schema';

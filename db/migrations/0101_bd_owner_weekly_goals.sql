-- Weekly activity goals per BD owner, shown on the BD dashboard as actual vs
-- goal. Null means "use the default" (15 touches, 2 meetings, 1 qual package).
--
-- Apply via Supabase SQL Editor (project sksfyygufnnbzrmneccx). Safe to re-run.
-- The dashboard works before this is applied, on the defaults; only saving a
-- goal on /bd/owners needs it.

alter table public.bd_owners
  add column if not exists weekly_touch_goal integer,
  add column if not exists weekly_meeting_goal integer,
  add column if not exists weekly_qual_goal integer;

alter table public.bd_owners drop constraint if exists bd_owners_weekly_goals_check;
alter table public.bd_owners add constraint bd_owners_weekly_goals_check check (
  coalesce(weekly_touch_goal, 0) >= 0
  and coalesce(weekly_meeting_goal, 0) >= 0
  and coalesce(weekly_qual_goal, 0) >= 0
);

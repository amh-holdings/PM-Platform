-- Trade category on cost codes, 2026-12-14.
--
-- Phil: "Add a category to cost codes that matches the SOV categories, so
-- billing and cost can be grouped the same way." Feeds the "By trade" view of
-- the dashboard cash flow (src/lib/trade-breakdown.ts). It labels money; it
-- does not change any amount or any month in the project forecast.
--
-- Null means "use the default for the code's series" (100 Engineering, 100-1040
-- Permits, 200 Procurement, 300 by trade, 800 General Conditions, 800-1150
-- Bonds and 800-1160 Insurance on Milestone). The default is applied in the
-- app, so nothing here writes it; set a value only where the default is wrong.
--
-- Apply via the Supabase SQL Editor (project sksfyygufnnbzrmneccx). Safe to
-- run more than once.

alter table public.cost_codes
  add column if not exists category text;

alter table public.cost_codes
  drop constraint if exists cost_codes_category_check;
alter table public.cost_codes
  add constraint cost_codes_category_check
  check (category is null or category in (
    'Engineering', 'Permits', 'Procurement', 'Site Work', 'Mechanical',
    'Electrical', 'Milestone', 'General Conditions'
  ));

-- Sussex CSG 1: AC/MV cable is bought by the electrical sub (Phil,
-- 2026-10-14), so it counts against Electrical, not Procurement
-- (Phil, 2026-12-14).
update public.cost_codes
   set category = 'Electrical'
 where project_id = '39154377-bd1a-48ea-acdc-5d9b568863c9'
   and code = '200-1050'
   and category is null;

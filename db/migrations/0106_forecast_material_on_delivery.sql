-- 0106: Material billed on delivery, for the cash-flow forecast.
--
-- A sub that furnishes material bills it when it reaches site, and AHC bills
-- the owner for it the same month as stored material on the same SOV line.
-- Without this the forecast spread that material over the install months on
-- both sides. These columns say how much of a line, and of the cost code that
-- pays for it, is material and which task's start is the delivery.
--
-- Forecast only. Nothing on a pay application reads them: the SOV line stays
-- one line on the G703, with the material in Materials Stored when it is
-- actually billed.
--
-- Sussex CSG 1 (Phil, 2026-12-15): 7.02 AC/DC Wire and 300-1050 DC Electrical
-- carry the DC collection material, $258,522 (bid sheet D-6), delivered at the
-- start of DC install. Set by scripts/cashflow/sussex-2026-12-15-material.mts.
--
-- Until this runs the forecast reads both as empty, which is the behaviour
-- from before.
--
-- Apply via the Supabase SQL Editor (project sksfyygufnnbzrmneccx). Safe to
-- run more than once.

alter table public.billing_lines
  add column if not exists forecast_material_amount numeric(14,2),
  add column if not exists forecast_material_task_wbs text;

alter table public.cost_codes
  add column if not exists forecast_material_amount numeric(14,2),
  add column if not exists forecast_material_task_wbs text;

comment on column public.billing_lines.forecast_material_amount is
  'Cash-flow forecast only: part of this progress line billed as stored material in the month its material task starts. Not used on pay applications.';
comment on column public.billing_lines.forecast_material_task_wbs is
  'WBS code of the task whose start is the material delivery. Null: the first linked task.';
comment on column public.cost_codes.forecast_material_amount is
  'Cash-flow forecast only: part of the estimate the sub bills as material in the month its material task starts.';
comment on column public.cost_codes.forecast_material_task_wbs is
  'WBS code of the task whose start is the material delivery. Null: the first linked task.';

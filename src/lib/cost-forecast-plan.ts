// The cost forecast follows each cost code's CURRENT Estimated cost.
//
// cost_forecasts holds a monthly plan per cost code, written by scripts such as
// scripts/cashflow/map-sussex-to-schedule.mts. Those rows are amounts, frozen
// the day the script ran, so editing a code's Estimated cost on the Costs page
// moved the budget and left the cash flow exactly where it was (Sussex,
// 2026-12-15: budget $5.08M -> $5.58M, cash flow unchanged).
//
// The amount is Estimated cost less actuals. The months come from the LIVE
// schedule, as billing's do (2026-12-15, second pass): the stored months were
// the schedule of the day the script ran, and on Sussex they had drifted a
// month or two ahead of the work - racking, DC and AC install all paid before
// the work they pay for, and before the billing that funds them, which was
// most of a -$745k low point that was never real. For every code:
//
//   actual rows   - kept exactly as recorded. Money that moved is a fact.
//   linked tasks  - the remaining amount is spread over the calendar days of
//                   the code's linked tasks still ahead (this month on), the
//                   rule the mapping script uses. A code whose stored plan is
//                   ONE month is a lump - a bond, a delivery, a fence - and
//                   lands in the month its first linked task starts. Work that
//                   should have finished and has money left is overdue: this
//                   month. Move the schedule and the cost moves with it.
//   no links      - the stored months, rescaled so actuals + plan = Estimated
//                   cost, each month keeping its share. This is how a fixed
//                   schedule is kept (Sussex 800-1010 Annex A staffing, 800-1150
//                   bond, 800-1160 insurance): leave the code unlinked.
//   neither       - over the task set most codes in the same series share
//                   (Sussex 800-1080 -> construction, like the other 800
//                   codes); failing that, this month. A note says so.
// The last month always takes the rounding, so a code ties to its estimate to
// the cent.
//
// Material billed on delivery (0106, Sussex 2026-12-15): a sub that furnishes
// material bills it when it reaches site, not as it is installed. A code with
// forecast_material_amount puts that much in the month its material task starts
// (forecast_material_task_wbs, else its first linked task) and spreads only the
// rest over the work. Actuals are taken to have paid the material first, which
// is the order a sub bills in. The billing line it pays for carries the same
// split (projection.ts), so the two land in the same month.
//   estimate $0   - no plan. Actuals still count.
//   overspent     - actuals already past a non-zero estimate: the estimate is
//                   behind the job, so the stored plan stands and a note says
//                   so. Dropping the plan to $0 would forecast a code that is
//                   over budget as finished (Sweet Springs SSC A AHC Labor).
//   estimate null - the stored plan as it is; there is nothing to follow.
//
// Not touched here, because something else carries their money: codes on a
// purchase order or marked commitment_covered (the projection skips them), a
// code with a subcontractor and no plan rows (the sub's SOV and pay apps carry
// it), and a dotted descendant ("SSC T.3") of a code that has an estimate,
// which is a breakdown of its parent and not more scope.
//
// Pure: reads nothing, writes nothing. Billing, schedule and PO data are never
// changed, and neither is cost_forecasts.

export type PlanCostCode = {
  id: string;
  code: string;
  name?: string | null;
  estimated_cost?: number | string | null;
  linked_task_wbs_codes?: string[] | null;
  subcontractor_id?: string | null;
  procurement_order_id?: string | null;
  commitment_covered?: boolean | null;
  /** 0106: part of the estimate the sub bills as material on delivery. */
  forecast_material_amount?: number | string | null;
  /** 0106: the task whose start is the delivery; else the first linked task. */
  forecast_material_task_wbs?: string | null;
};

export type PlanForecastRow = {
  cost_code_id: string;
  period_month: string;
  planned_amount: number | string | null;
  actual_amount: number | string | null;
};

export type PlanTask = {
  wbs_code: string;
  start_date: string | null;
  end_date: string | null;
};

export type PlannedRow = {
  cost_code_id: string;
  period_month: string;
  planned_amount: number;
  actual_amount: number;
};

export type PlanAdjustment = {
  code: string;
  name: string;
  estimate: number;
  storedPlan: number;
  actual: number;
  newPlan: number;
  timing: "schedule" | "schedule_lump" | "stored" | "linked_tasks" | "series_tasks" | "this_month" | "none" | "overrun";
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const DAY = 86400000;
const utc = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
const monthOf = (t: number) => new Date(t).toISOString().slice(0, 7) + "-01";

/** Split an amount over weighted months; the last month takes the rounding. */
export function spreadByWeight(amount: number, weights: Map<string, number>): Map<string, number> {
  const months = Array.from(weights.keys()).sort();
  const total = months.reduce((s, m) => s + (weights.get(m) ?? 0), 0);
  const out = new Map<string, number>();
  if (months.length === 0 || total <= 0) return out;
  let left = r2(amount);
  months.forEach((m, i) => {
    const v = i === months.length - 1 ? left : r2((amount * (weights.get(m) ?? 0)) / total);
    out.set(m, v);
    left = r2(left - v);
  });
  return out;
}

/**
 * Calendar days per month across the union of the tasks' date ranges, from
 * `fromIso` on. What is left of a code is spent on what is left of its work,
 * so the days already behind us carry none of it. A task wholly in the past
 * gives nothing here; the caller treats that as overdue.
 */
function dayWeights(
  wbs: string[],
  taskByWbs: Map<string, PlanTask>,
  fromIso?: string,
): Map<string, number> {
  const days = new Set<number>();
  const from = fromIso ? utc(fromIso) : Number.NEGATIVE_INFINITY;
  for (const w of wbs) {
    const t = taskByWbs.get(w);
    if (!t?.start_date || !t?.end_date) continue;
    const a = Math.max(utc(t.start_date), from);
    const b = utc(t.end_date);
    for (let x = a; x <= b; x += DAY) days.add(x);
  }
  const out = new Map<string, number>();
  for (const x of Array.from(days)) out.set(monthOf(x), (out.get(monthOf(x)) ?? 0) + 1);
  return out;
}

const seriesOf = (code: string) => code.split(/[-.\s]/)[0];

/** Whether any of these tasks carries both dates. */
const hasDatedTask = (wbs: string[], taskByWbs: Map<string, PlanTask>) =>
  wbs.some((w) => {
    const t = taskByWbs.get(w);
    return !!t?.start_date && !!t?.end_date;
  });

export function planCostForecasts(input: {
  codes: PlanCostCode[];
  rows: PlanForecastRow[];
  tasks: PlanTask[];
  todayIso: string;
}): { rows: PlannedRow[]; adjustments: PlanAdjustment[] } {
  const { codes, rows, tasks, todayIso } = input;
  const taskByWbs = new Map(tasks.map((t) => [t.wbs_code, t]));
  const rowsByCode = new Map<string, PlanForecastRow[]>();
  for (const r of rows) {
    const list = rowsByCode.get(r.cost_code_id) ?? [];
    list.push(r);
    rowsByCode.set(r.cost_code_id, list);
  }

  const estimateOf = (c: PlanCostCode): number | null =>
    c.estimated_cost == null || c.estimated_cost === "" ? null : Number(c.estimated_cost);
  const estByCode = new Map(codes.map((c) => [c.code, estimateOf(c)]));
  const isDescendant = (code: string) => {
    const parts = code.split(".");
    for (let i = 1; i < parts.length; i++) {
      const est = estByCode.get(parts.slice(0, i).join("."));
      if (est != null && est !== 0) return true;
    }
    return false;
  };

  // The task set most codes in a series are linked to, for a code with none.
  const seriesTasks = new Map<string, string[]>();
  {
    const counts = new Map<string, Map<string, { n: number; wbs: string[] }>>();
    for (const c of codes) {
      const wbs = c.linked_task_wbs_codes ?? [];
      if (wbs.length === 0) continue;
      const s = seriesOf(c.code);
      const key = [...wbs].sort().join(",");
      const m = counts.get(s) ?? new Map();
      const hit = m.get(key) ?? { n: 0, wbs };
      hit.n += 1;
      m.set(key, hit);
      counts.set(s, m);
    }
    counts.forEach((m, s) => {
      const best = Array.from(m.values()).sort((a, b) => b.n - a.n)[0];
      if (best) seriesTasks.set(s, best.wbs);
    });
  }

  const out: PlannedRow[] = [];
  const adjustments: PlanAdjustment[] = [];
  const seen = new Set<string>();

  for (const c of codes) {
    seen.add(c.id);
    const own = rowsByCode.get(c.id) ?? [];
    const actualRows = own.filter((r) => Number(r.actual_amount ?? 0) > 0);
    const planRows = own.filter((r) => !(Number(r.actual_amount ?? 0) > 0));
    const actual = r2(actualRows.reduce((s, r) => s + Number(r.actual_amount ?? 0), 0));
    const storedPlan = r2(planRows.reduce((s, r) => s + Number(r.planned_amount ?? 0), 0));
    const keepAsStored = () => {
      for (const r of own) {
        out.push({
          cost_code_id: c.id,
          period_month: r.period_month,
          planned_amount: Number(r.planned_amount ?? 0),
          actual_amount: Number(r.actual_amount ?? 0),
        });
      }
    };

    const est = estimateOf(c);
    const carriedElsewhere =
      !!c.procurement_order_id ||
      c.commitment_covered === true ||
      isDescendant(c.code) ||
      (!!c.subcontractor_id && storedPlan === 0);
    if (est == null || carriedElsewhere) {
      keepAsStored();
      continue;
    }

    for (const r of actualRows) {
      out.push({
        cost_code_id: c.id,
        period_month: r.period_month,
        planned_amount: Number(r.planned_amount ?? 0),
        actual_amount: Number(r.actual_amount ?? 0),
      });
    }

    const remaining = r2(est - actual);
    if (est > 0 && remaining < 0 && storedPlan > 0) {
      for (const r of planRows) {
        out.push({
          cost_code_id: c.id,
          period_month: r.period_month,
          planned_amount: Number(r.planned_amount ?? 0),
          actual_amount: Number(r.actual_amount ?? 0),
        });
      }
      adjustments.push({ code: c.code, name: c.name ?? "", estimate: est, storedPlan, actual, newPlan: storedPlan, timing: "overrun" });
      continue;
    }
    let timing: PlanAdjustment["timing"] = "none";
    let plan = new Map<string, number>();
    if (remaining > 0) {
      const stored = new Map<string, number>();
      for (const r of planRows) {
        const v = Number(r.planned_amount ?? 0);
        if (v > 0) stored.set(r.period_month, (stored.get(r.period_month) ?? 0) + v);
      }
      const links = c.linked_task_wbs_codes ?? [];
      if (hasDatedTask(links, taskByWbs)) {
        if (stored.size === 1) {
          // A lump lands where its first linked task starts (or this month,
          // if that is behind us - the projection reads a past month as now).
          const starts = links
            .map((w) => taskByWbs.get(w)?.start_date)
            .filter((d): d is string => !!d)
            .sort();
          timing = "schedule_lump";
          plan = new Map([[starts[0].slice(0, 7) + "-01", remaining]]);
        } else {
          const ahead = dayWeights(links, taskByWbs, todayIso);
          timing = "schedule";
          const material = Math.min(
            remaining,
            Math.max(0, r2(Number(c.forecast_material_amount ?? 0) - actual)),
          );
          const matStart =
            (c.forecast_material_task_wbs ? taskByWbs.get(c.forecast_material_task_wbs)?.start_date : null) ??
            links
              .map((w) => taskByWbs.get(w)?.start_date)
              .filter((d): d is string => !!d)
              .sort()[0];
          const work = r2(remaining - (matStart ? material : 0));
          plan = ahead.size > 0 ? spreadByWeight(work, ahead) : new Map([[todayIso, work]]);
          if (matStart && material > 0) {
            const m = matStart.slice(0, 7) + "-01";
            plan.set(m, r2((plan.get(m) ?? 0) + material));
          }
        }
      } else if (stored.size > 0) {
        timing = "stored";
        plan = spreadByWeight(remaining, stored);
      } else {
        const linked = dayWeights(links, taskByWbs, todayIso);
        const series = dayWeights(seriesTasks.get(seriesOf(c.code)) ?? [], taskByWbs, todayIso);
        if (linked.size > 0) {
          timing = "linked_tasks";
          plan = spreadByWeight(remaining, linked);
        } else if (series.size > 0) {
          timing = "series_tasks";
          plan = spreadByWeight(remaining, series);
        } else {
          timing = "this_month";
          plan = new Map([[todayIso, remaining]]);
        }
      }
    }

    // A month holding an actual reads the actual (effectiveAmount), so plan
    // put there would vanish. Push it to the next month without one - the
    // rule the mapping script uses.
    const actualMonths = new Set(actualRows.map((r) => r.period_month));
    for (const m of Array.from(plan.keys()).sort()) {
      if (!actualMonths.has(m)) continue;
      let next = m;
      do {
        const d = new Date(next + "T00:00:00Z");
        d.setUTCMonth(d.getUTCMonth() + 1);
        next = d.toISOString().slice(0, 10);
      } while (actualMonths.has(next));
      plan.set(next, r2((plan.get(next) ?? 0) + (plan.get(m) ?? 0)));
      plan.delete(m);
    }

    plan.forEach((v, m) => {
      if (v !== 0) out.push({ cost_code_id: c.id, period_month: m, planned_amount: v, actual_amount: 0 });
    });

    const newPlan = r2(Array.from(plan.values()).reduce((s, v) => s + v, 0));
    // Said out loud when the amount moved, or when the timing is a fallback
    // someone should look at. Schedule timing is the rule, not news.
    const fallback = timing === "linked_tasks" || timing === "series_tasks" || timing === "this_month";
    if (Math.abs(newPlan - storedPlan) >= 1 || fallback) {
      adjustments.push({
        code: c.code,
        name: c.name ?? "",
        estimate: est,
        storedPlan,
        actual,
        newPlan,
        timing,
      });
    }
  }

  // Rows whose code was not in the list (should not happen) pass through.
  for (const r of rows) {
    if (seen.has(r.cost_code_id)) continue;
    out.push({
      cost_code_id: r.cost_code_id,
      period_month: r.period_month,
      planned_amount: Number(r.planned_amount ?? 0),
      actual_amount: Number(r.actual_amount ?? 0),
    });
  }

  return { rows: out, adjustments };
}

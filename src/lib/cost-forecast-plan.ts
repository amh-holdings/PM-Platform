// The cost forecast follows each cost code's CURRENT Estimated cost.
//
// cost_forecasts holds a monthly plan per cost code, written by scripts such as
// scripts/cashflow/map-sussex-to-schedule.mts. Those rows are amounts, frozen
// the day the script ran, so editing a code's Estimated cost on the Costs page
// moved the budget and left the cash flow exactly where it was (Sussex,
// 2026-12-15: budget $5.08M -> $5.58M, cash flow unchanged).
//
// The stored plan is now read for its TIMING only. For every code:
//
//   actual rows   - kept exactly as recorded. Money that moved is a fact.
//   planned rows  - rescaled so actuals + plan = Estimated cost, keeping each
//                   month's share of the stored plan. Same months, same shape,
//                   new total. The last month takes the rounding, so a code
//                   ties to its estimate to the cent.
//   no plan rows  - spread over the code's linked schedule tasks by calendar
//                   day, the rule the mapping script uses. With no links, over
//                   the task set most codes in the same series share (Sussex
//                   800-1080 -> construction, like the other 800 codes). With
//                   neither, this month, and a note says so.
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
  timing: "stored" | "linked_tasks" | "series_tasks" | "this_month" | "none" | "overrun";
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

/** Calendar days per month across the union of the tasks' date ranges. */
function dayWeights(wbs: string[], taskByWbs: Map<string, PlanTask>): Map<string, number> {
  const days = new Set<number>();
  for (const w of wbs) {
    const t = taskByWbs.get(w);
    if (!t?.start_date || !t?.end_date) continue;
    const a = utc(t.start_date);
    const b = utc(t.end_date);
    for (let x = a; x <= b; x += DAY) days.add(x);
  }
  const out = new Map<string, number>();
  for (const x of Array.from(days)) out.set(monthOf(x), (out.get(monthOf(x)) ?? 0) + 1);
  return out;
}

const seriesOf = (code: string) => code.split(/[-.\s]/)[0];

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
      if (stored.size > 0) {
        timing = "stored";
        plan = spreadByWeight(remaining, stored);
      } else {
        const linked = dayWeights(c.linked_task_wbs_codes ?? [], taskByWbs);
        const series = dayWeights(seriesTasks.get(seriesOf(c.code)) ?? [], taskByWbs);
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
    if (Math.abs(newPlan - storedPlan) >= 1 || (timing !== "stored" && timing !== "none")) {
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

// One loader for the project dashboard.
//
// The dashboard used to be twelve components that each ran their own queries,
// and the same fact came out of three of them with three different rules: "at
// risk" was 44 in Plan vs actual (computed from dates), 1 in the KPI row (the
// hand-set is_at_risk flag) and "1 shown" under the phase chart. Schedule
// progress was 7.6% in one card and 20% in another (tasks counted, not
// weighted). Loading once and deriving every figure here means each number is
// worked out exactly once and every panel shows the same one.

import "server-only";

import type { createClient } from "@/lib/supabase/server";

import { getNavCounts } from "@/lib/nav-counts";
import type { EffectiveRole } from "@/lib/roles";
import { firstOfThisMonthIso } from "@/lib/cashflow";
import { costToDate, deriveContractValue, type CostPeriodRow } from "@/lib/project-financials";
import { rollUpCostCodes } from "@/lib/ceo-report-financials";
import { buildProjection, type ProjectionResult } from "@/lib/projection";
import { scopeByLine } from "@/lib/sov-amendments";
import { readAmendments } from "@/lib/sov-amendments-db";

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
/** RFIs whose answer is needed inside this window are blocking. */
export const RFI_LOOKAHEAD_DAYS = 14;
/** A field report older than this on a job that reports is a gap. */
export const DPR_STALE_DAYS = 3;

type Task = {
  id: string;
  wbs_code: string | null;
  task_name: string;
  status: string | null;
  start_date: string | null;
  end_date: string | null;
  duration_days: number | null;
  pct_complete: number | null;
  is_at_risk: boolean | null;
  is_milestone: boolean | null;
  is_internal: boolean | null;
};

export type UpcomingTask = {
  id: string;
  wbs: string | null;
  name: string;
  /** The roll-up it sits under, so three "Order By (PO issued)" can be told apart. */
  parent: string | null;
  end: string;
  daysOut: number;
  atRisk: boolean;
};

export type CostCodeRow = {
  code: string;
  name: string;
  budget: number;
  incurred: number;
  variance: number;
};

export type SubPaperwork = {
  id: string;
  name: string;
  trade: string | null;
  coi: string | null;
  w9: string | null;
};

export type DashboardData = {
  schedule: {
    hasData: boolean;
    plannedPct: number;
    actualPct: number;
    /** Leaf tasks whose finish has passed and are not complete. */
    pastFinish: Task[];
    /** Leaf tasks that should have started and show no progress (not past finish). */
    lateStart: Task[];
    /** Tasks someone flagged at risk by hand. */
    flagged: Task[];
    upcoming: UpcomingTask[];
    upcomingAreMilestones: boolean;
  };
  field: {
    lastDprDate: string | null;
    daysSinceDpr: number | null;
    dprsAwaitingReview: number;
    openRfis: number;
    blockingRfis: number;
    pendingSubmittals: number;
    safetyIncidents: number;
    nearMisses: number;
  };
  subs: SubPaperwork[];
  nav: Partial<Record<string, number>>;
  money: null | {
    contractValue: number;
    sovDrift: number;
    sovTotal: number;
    billed: number;
    billedPct: number;
    leftToBill: number;
    cashToday: number;
    lowPoint: { label: string; value: number } | null;
    retainageHeld: number;
    retainageAtCompletion: number;
    projection: ProjectionResult;
    byLineType: { type: string; value: number }[];
  };
  costs: null | {
    margin: number;
    costToDate: number;
    budget: number;
    codes: CostCodeRow[];
  };
};

function todayUtcMs(): number {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function dateMs(iso: string | null): number | null {
  if (!iso) return null;
  const [y, m, d] = iso.split("T")[0].split("-").map(Number);
  if (!y || !m || !d) return null;
  return Date.UTC(y, m - 1, d);
}

function isoOffset(days: number): string {
  return new Date(todayUtcMs() + days * ONE_DAY_MS).toISOString().slice(0, 10);
}

function plannedPctForTask(start: number | null, end: number | null, today: number): number | null {
  if (start == null || end == null || end <= start) return null;
  if (today <= start) return 0;
  if (today >= end) return 100;
  return ((today - start) / (end - start)) * 100;
}

export async function loadDashboard(
  supabase: ReturnType<typeof createClient>,
  projectId: string,
  role: EffectiveRole,
  opts: { showFinancials: boolean; showCosts: boolean },
): Promise<DashboardData> {
  const today = todayUtcMs();
  const todayIso = isoOffset(0);

  const [
    tasksRes,
    lastDprRes,
    openRfisRes,
    blockingRfisRes,
    submittalsRes,
    safetyRes,
    subsRes,
    nav,
  ] = await Promise.all([
    supabase
      .from("schedule_tasks")
      .select(
        "id, wbs_code, task_name, status, start_date, end_date, duration_days, pct_complete, is_at_risk, is_milestone, is_internal",
      )
      .eq("project_id", projectId),
    supabase
      .from("dprs")
      .select("report_date")
      .eq("project_id", projectId)
      .order("report_date", { ascending: false })
      .limit(1),
    supabase
      .from("rfis")
      .select("id", { count: "exact", head: true })
      .eq("project_id", projectId)
      .neq("status", "closed"),
    supabase
      .from("rfis")
      .select("id", { count: "exact", head: true })
      .eq("project_id", projectId)
      .neq("status", "closed")
      .not("date_needed", "is", null)
      .lte("date_needed", isoOffset(RFI_LOOKAHEAD_DAYS)),
    supabase
      .from("submittals")
      .select("id", { count: "exact", head: true })
      .eq("project_id", projectId)
      .eq("status", "pending"),
    supabase
      .from("dprs")
      .select("safety_incident, near_miss")
      .eq("project_id", projectId)
      .gte("report_date", isoOffset(-30))
      .or("safety_incident.eq.true,near_miss.eq.true"),
    supabase
      .from("subcontractors")
      .select("id, company_name, trade, coi_status, w9_status")
      .eq("project_id", projectId)
      .eq("active", true)
      .order("company_name"),
    getNavCounts(projectId, role).catch((): Partial<Record<string, number>> => ({})),
  ]);

  // ===== Schedule =====
  const tasks = (tasksRes.data ?? []) as Task[];
  // A task is a roll-up when another task's WBS sits under it. Roll-ups repeat
  // their children, so listing "Subcontracts" beside "Subcontract Executed"
  // counts the same work twice.
  const wbsSet = tasks.map((t) => t.wbs_code).filter((w): w is string => !!w);
  const isParent = (t: Task) =>
    !!t.wbs_code && wbsSet.some((w) => w !== t.wbs_code && w.startsWith(`${t.wbs_code}.`));

  // Progress: duration-weighted across dated external tasks, linear plan. The
  // same rule the old Plan vs actual card used, so the headline does not move.
  let weightSum = 0;
  let plannedW = 0;
  let actualW = 0;
  for (const t of tasks) {
    if (t.is_internal) continue;
    const planned = plannedPctForTask(dateMs(t.start_date), dateMs(t.end_date), today);
    if (planned == null) continue;
    const w = Math.max(Number(t.duration_days ?? 0), 1);
    weightSum += w;
    plannedW += planned * w;
    actualW += Number(t.pct_complete ?? 0) * w;
  }

  // The things to chase: leaf, external, open tasks.
  const leaves = tasks.filter(
    (t) => !t.is_internal && t.status !== "Complete" && !isParent(t),
  );
  const pastFinish: Task[] = [];
  const lateStart: Task[] = [];
  for (const t of leaves) {
    const pct = Number(t.pct_complete ?? 0);
    if (pct >= 100) continue;
    const end = dateMs(t.end_date);
    const start = dateMs(t.start_date);
    if (end != null && today > end) pastFinish.push(t);
    else if (start != null && today >= start && pct === 0) lateStart.push(t);
  }
  const byEnd = (a: Task, b: Task) => (a.end_date ?? "9999").localeCompare(b.end_date ?? "9999");
  pastFinish.sort(byEnd);
  lateStart.sort(byEnd);
  const flagged = tasks.filter((t) => t.is_at_risk && t.status !== "Complete").sort(byEnd);

  const nameByWbs = new Map(tasks.filter((t) => t.wbs_code).map((t) => [t.wbs_code as string, t.task_name]));
  const parentName = (wbs: string | null) => {
    if (!wbs || !wbs.includes(".")) return null;
    return nameByWbs.get(wbs.slice(0, wbs.lastIndexOf("."))) ?? null;
  };

  // Coming up: real milestones when the schedule has them, else leaf tasks.
  const ahead = tasks
    .filter((t) => t.status !== "Complete" && t.end_date && t.end_date >= todayIso)
    .sort(byEnd);
  const milestonesAhead = ahead.filter((t) => t.is_milestone);
  const upcomingAreMilestones = milestonesAhead.length > 0;
  const upcoming = (upcomingAreMilestones ? milestonesAhead : ahead.filter((t) => !isParent(t)))
    .slice(0, 5)
    .map((t) => ({
      id: t.id,
      wbs: t.wbs_code,
      name: t.task_name,
      parent: parentName(t.wbs_code),
      end: t.end_date!,
      daysOut: Math.round(((dateMs(t.end_date) ?? today) - today) / ONE_DAY_MS),
      atRisk: Boolean(t.is_at_risk),
    }));

  // ===== Field =====
  const lastDprDate = lastDprRes.data?.[0]?.report_date ?? null;
  const lastDprMs = dateMs(lastDprDate);
  const safetyRows = safetyRes.data ?? [];

  const data: DashboardData = {
    schedule: {
      hasData: weightSum > 0,
      plannedPct: weightSum > 0 ? plannedW / weightSum : 0,
      actualPct: weightSum > 0 ? actualW / weightSum : 0,
      pastFinish,
      lateStart,
      flagged,
      upcoming,
      upcomingAreMilestones,
    },
    field: {
      lastDprDate,
      daysSinceDpr: lastDprMs == null ? null : Math.floor((today - lastDprMs) / ONE_DAY_MS),
      dprsAwaitingReview: nav["field-reports"] ?? 0,
      openRfis: openRfisRes.count ?? 0,
      blockingRfis: blockingRfisRes.count ?? 0,
      pendingSubmittals: submittalsRes.count ?? 0,
      safetyIncidents: safetyRows.filter((r) => r.safety_incident).length,
      nearMisses: safetyRows.filter((r) => r.near_miss).length,
    },
    subs: (subsRes.data ?? []).map((s) => ({
      id: s.id,
      name: s.company_name,
      trade: s.trade,
      coi: s.coi_status,
      w9: s.w9_status,
    })),
    nav,
    money: null,
    costs: null,
  };

  if (!opts.showFinancials) return data;

  // ===== Money =====
  const [projectRes, billingSumRes, linesRes, cosRes, projection, amendments, costCodesRes, costForecastsRes, totalsRes] =
    await Promise.all([
      // "*" because original_contract_value (0046) is not in the generated types.
      supabase.from("projects").select("*").eq("id", projectId).maybeSingle(),
      // total_billed only. total_scheduled on this view fans out over
      // billing_entries and multi-counts the SOV (see project-financials.ts).
      supabase
        .from("v_project_billing_summary")
        .select("total_billed")
        .eq("project_id", projectId)
        .maybeSingle(),
      supabase
        .from("billing_lines")
        .select("id, item_number, description, type, scheduled_value, change_order_id")
        .eq("project_id", projectId)
        .limit(2000),
      supabase.from("change_orders").select("co_value, status").eq("project_id", projectId),
      buildProjection(supabase, projectId, { monthsAhead: 18 }),
      // Where change orders' money belongs (0054). Reads as none on a database
      // without the table.
      readAmendments(supabase, projectId).catch(() => ({ rows: [], missing: true })),
      opts.showCosts
        ? supabase
            .from("cost_codes")
            .select("id, code, name, estimated_cost, actual_cost")
            .eq("project_id", projectId)
        : Promise.resolve({ data: [] as never[] }),
      opts.showCosts
        ? supabase
            .from("cost_forecasts")
            .select("period_month, planned_amount, actual_amount, cost_codes!inner(project_id)")
            .eq("cost_codes.project_id", projectId)
        : Promise.resolve({ data: [] as never[] }),
      opts.showCosts
        ? supabase
            .from("v_cost_code_totals")
            .select("cost_code_id, total_actual")
            .eq("project_id", projectId)
        : Promise.resolve({ data: [] as never[] }),
    ]);

  const project = projectRes.data as {
    contract_value?: number | null;
    original_contract_value?: number | null;
  } | null;
  const lines = linesRes.data ?? [];
  const sovTotal = lines.reduce((s, l) => s + Number(l.scheduled_value ?? 0), 0);
  const original = project?.original_contract_value ?? project?.contract_value ?? null;
  const contract = deriveContractValue({
    originalContractValue: original == null ? null : Number(original),
    approvedCoValue: (cosRes.data ?? [])
      .filter((c) => c.status === "approved")
      .reduce((s, c) => s + Number(c.co_value ?? 0), 0),
    sovTotal,
  });
  const billed = Number(billingSumRes.data?.total_billed ?? 0);
  const contractValue = contract.value;

  // Cash position today and the low point ahead, by the rules the cash flow
  // panel has always used (see the notes in dashboard-cashflow.tsx history).
  const thisMonth = firstOfThisMonthIso();
  const rows = projection.rows;
  const firstActive = rows.find((r) => r.cashIn !== 0 || r.totalCashOut !== 0)?.month;
  let low: { label: string; value: number } | null = null;
  for (const r of rows) {
    if (firstActive && r.month < firstActive) continue;
    if (r.month < thisMonth) continue;
    if (!low || r.cumulativeCash < low.value) low = { label: r.label, value: r.cumulativeCash };
  }
  const before = rows.filter((r) => r.month < thisMonth).pop();
  const current = rows.find((r) => r.month === thisMonth);
  const cashToday =
    (before?.cumulativeCash ?? 0) + (current ? current.cashInActual - current.cashOutActual : 0);

  // By current scope, not contract value: a CO that raised Site Work and
  // Electrical belongs to those trades, not to a "Change Order" row of its own.
  // Only scope a CO did not hand to a contract line keeps its own row.
  const scope = scopeByLine(
    lines.map((l) => ({
      id: l.id,
      item_number: l.item_number,
      description: l.description ?? "",
      scheduled_value: l.scheduled_value,
      change_order_id: l.change_order_id,
    })),
    amendments.rows,
  );
  const byType = new Map<string, number>();
  for (const l of lines) {
    const t = (l.type ?? "Untagged").trim() || "Untagged";
    byType.set(t, (byType.get(t) ?? 0) + (scope.get(l.id) ?? Number(l.scheduled_value ?? 0)));
  }

  data.money = {
    contractValue,
    sovDrift: contract.sovDisagrees ? contract.sovDrift : 0,
    sovTotal: contract.sovTotal,
    billed,
    billedPct: contractValue > 0 ? (billed / contractValue) * 100 : 0,
    leftToBill: Math.max(0, contractValue - billed),
    cashToday,
    lowPoint: firstActive ? low : null,
    retainageHeld: rows.reduce((s, r) => s + r.retainageActual, 0),
    retainageAtCompletion: rows.reduce((s, r) => s + r.retainageActual + r.retainageForecast, 0),
    projection,
    byLineType: Array.from(byType.entries())
      .map(([type, value]) => ({ type, value }))
      .filter((d) => d.value > 0)
      .sort((a, b) => b.value - a.value),
  };

  if (!opts.showCosts) return data;

  // ===== Costs =====
  const codes = costCodesRes.data ?? [];
  const rollup = rollUpCostCodes(
    codes.map((c) => ({
      code: c.code,
      name: null,
      estimated_cost: c.estimated_cost == null ? null : Number(c.estimated_cost),
      actual_cost: null,
      is_change_order: null,
    })),
  );
  const spend = costToDate(
    (costForecastsRes.data ?? []) as unknown as CostPeriodRow[],
    thisMonth,
  );
  // Incurred (paid plus owed, from the QuickBooks sync) where the sync has run;
  // cash paid from the view where it has not.
  const paidById = new Map(
    (totalsRes.data ?? []).map((r) => [r.cost_code_id as string, Number(r.total_actual ?? 0)]),
  );
  const hasIncurred = codes.some((c) => Number(c.actual_cost ?? 0) !== 0);
  data.costs = {
    margin: projection.totals.margin,
    costToDate: spend.actual,
    budget: rollup.budget,
    codes: codes
      .map((c) => {
        const budget = Number(c.estimated_cost ?? 0);
        const incurred = hasIncurred ? Number(c.actual_cost ?? 0) : (paidById.get(c.id) ?? 0);
        return { code: String(c.code ?? ""), name: c.name ?? "", budget, incurred, variance: incurred - budget };
      })
      .filter((c) => c.budget > 0 || c.incurred > 0),
  };
  return data;
}

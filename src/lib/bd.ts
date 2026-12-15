// Business development: stages, cadence and the pipeline math. Pure - no
// Supabase, no server imports - so pages, actions and the test script share
// one definition of "win rate".
//
// Definitions (agreed with Phil 2026-10-09):
//   - Decided  = won + lost. No-bid, dead and retired never count either way.
//     Retired = the client dropped the site from a portfolio (Livingston,
//     10/29/26). Not a loss, not a cancelled job.
//   - Win rate (count) = won / decided.
//   - Win rate ($)     = $ won / $ decided, priced at each opportunity's latest
//                        bid revision. A decided job with no bid on file counts
//                        in the count rate and is left out of the $ rate.
//   - Weighted pipeline = sum over open jobs of value x probability, where
//                        value is the latest bid (else the estimate) and
//                        probability is the override (else the stage default).

export const BD_STAGES = [
  "lead",
  "bidding",
  "submitted",
  "shortlist",
  "won",
  "lost",
  "no_bid",
  "dead",
  "retired",
] as const;
export type BdStage = (typeof BD_STAGES)[number];

export const OPEN_STAGES: readonly BdStage[] = ["lead", "bidding", "submitted", "shortlist"];
export const CLOSED_STAGES: readonly BdStage[] = ["won", "lost", "no_bid", "dead", "retired"];

export function isOpenStage(stage: string): boolean {
  return (OPEN_STAGES as readonly string[]).includes(stage);
}

export const STAGE_LABEL: Record<BdStage, string> = {
  lead: "Lead",
  bidding: "Bidding",
  submitted: "Submitted",
  shortlist: "Shortlist / BAFO",
  won: "Won",
  lost: "Lost",
  no_bid: "No-bid",
  dead: "Dead",
  retired: "Retired",
};

// Default win probability by stage, used for the weighted pipeline when an
// opportunity has no override.
export const STAGE_PROBABILITY: Record<BdStage, number> = {
  lead: 10,
  bidding: 25,
  submitted: 35,
  shortlist: 60,
  won: 100,
  lost: 0,
  no_bid: 0,
  dead: 0,
  retired: 0,
};

// Days to the next follow-up when one is logged, by stage. Submitted is 7 days
// after the bid goes in (set by the bid action), then every 14.
export const FOLLOW_UP_DAYS: Record<BdStage, number> = {
  lead: 30,
  bidding: 7,
  submitted: 14,
  shortlist: 7,
  won: 0,
  lost: 0,
  no_bid: 0,
  dead: 0,
  retired: 0,
};
export const FIRST_FOLLOW_UP_AFTER_BID_DAYS = 7;
export const STALE_CLIENT_DAYS = 60;

export const LOSS_REASONS = [
  "price",
  "schedule",
  "scope",
  "relationship",
  "in_house",
  "unknown",
] as const;
export type LossReason = (typeof LOSS_REASONS)[number];

export const LOSS_REASON_LABEL: Record<LossReason, string> = {
  price: "Price",
  schedule: "Schedule",
  scope: "Scope or qualifications",
  relationship: "Relationship / incumbent",
  in_house: "Went in-house / self-perform",
  unknown: "Unknown / never told",
};

export const REVISION_TYPES = ["indicative", "final", "bafo"] as const;
export const REVISION_LABEL: Record<(typeof REVISION_TYPES)[number], string> = {
  indicative: "Indicative",
  final: "Final",
  bafo: "BAFO",
};

export const EQUIPMENT_BASES = ["epc_furnished", "owner_furnished", "partial"] as const;
export const EQUIPMENT_LABEL: Record<(typeof EQUIPMENT_BASES)[number], string> = {
  epc_furnished: "EPC-furnished",
  owner_furnished: "Owner-furnished",
  partial: "Partial",
};

export const COMPANY_TYPES = ["Developer", "IPP", "Utility", "EPC", "Other"] as const;

// Account stage: where the relationship stands, separate from any one bid.
// The weekly tracker's dropdown, kept word for word (0078).
export const ACCOUNT_STAGES = [
  "not_contacted",
  "contacted",
  "in_conversation",
  "quals_sent",
  "meeting_held",
  "bid_proposal",
  "active_client",
  "not_pursuing",
] as const;
export type AccountStage = (typeof ACCOUNT_STAGES)[number];

export const ACCOUNT_STAGE_LABEL: Record<AccountStage, string> = {
  not_contacted: "Not Contacted",
  contacted: "Contacted",
  in_conversation: "In Conversation",
  quals_sent: "Qualifications Sent",
  meeting_held: "Meeting Held",
  bid_proposal: "Bid / Proposal",
  active_client: "Active Client",
  not_pursuing: "Not Pursuing",
};

export function isPursued(stage: string): boolean {
  return stage !== "not_pursuing";
}

export const ACCOUNT_TIERS = ["active", "prospect"] as const;
export const ACCOUNT_TIER_LABEL: Record<(typeof ACCOUNT_TIERS)[number], string> = {
  active: "Active",
  prospect: "Prospect",
};

// Default gap to the next account touch when none is given. Luke's intro
// emails get a follow-up about two weeks later.
export const ACCOUNT_TOUCH_DAYS = 14;

// Cost history categories (0081). Sell prices off the bid forms.
export const COST_CATEGORIES = ["gc", "civil", "mechanical", "electrical", "ohp", "bonds_insurance"] as const;
export type CostCategory = (typeof COST_CATEGORIES)[number];
export const COST_CATEGORY_LABEL: Record<CostCategory, string> = {
  gc: "GC",
  civil: "Civil",
  mechanical: "Mechanical",
  electrical: "Electrical",
  ohp: "OH&P",
  bonds_insurance: "Bonds & insurance",
};

/** Numeric columns arrive as strings from PostgREST, so amount may be either. */
export function rollUpCostLines(lines: { category: string; amount: number | string }[]): {
  byCategory: Record<CostCategory, number>;
  total: number;
} {
  const byCategory = Object.fromEntries(COST_CATEGORIES.map((c) => [c, 0])) as Record<CostCategory, number>;
  let total = 0;
  for (const l of lines) {
    const amount = Number(l.amount);
    total += amount;
    if (l.category in byCategory) byCategory[l.category as CostCategory] += amount;
  }
  return { byCategory, total };
}

/** Marks the lines a person typed, as opposed to lines imported off a bid form. */
export const MANUAL_COST_SOURCE = "Manual adjustment";

/**
 * Editing a category leaves the imported form lines alone and records the
 * difference, so the form's numbers can still be checked later. Given the form
 * lines and what each category should now total, returns the adjustment each
 * category needs, to the cent. A category already on target needs none.
 */
export function costAdjustments(
  formLines: { category: string; amount: number | string }[],
  targets: Record<CostCategory, number>,
): { category: CostCategory; amount: number }[] {
  const { byCategory } = rollUpCostLines(formLines);
  return COST_CATEGORIES.map((category) => ({
    category,
    amount: Math.round((targets[category] - byCategory[category]) * 100) / 100,
  })).filter((a) => a.amount !== 0);
}

// A contact who bounced or left stays on file but out of the pickers (0080).
export const CONTACT_STATUSES = ["active", "bounced", "left"] as const;
export const CONTACT_STATUS_LABEL: Record<(typeof CONTACT_STATUSES)[number], string> = {
  active: "Active",
  bounced: "Email bounced",
  left: "Left company",
};

/**
 * Where a client stands once a bid goes in. Only ever forward: an Active Client
 * stays one, and a bid reopens a client we had stopped pursuing.
 */
export function accountStageAfterBid(current: string): AccountStage {
  return current === "active_client" ? "active_client" : "bid_proposal";
}

export const ACTIVITY_TYPES = ["call", "email", "meeting", "site_visit", "text", "other"] as const;
export const ACTIVITY_LABEL: Record<(typeof ACTIVITY_TYPES)[number], string> = {
  call: "Call",
  email: "Email",
  meeting: "Meeting",
  site_visit: "Site visit",
  text: "Text",
  other: "Other",
};

// ---------------------------------------------------------------- dates ----

/** Today as YYYY-MM-DD in Eastern time, where the team works. */
export function todayIso(now: Date = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

/** The Monday of the week holding this date. Weeks run Monday to Sunday. */
export function mondayOf(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return addDays(iso, day === 0 ? -6 : 1 - day);
}

export function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${toIso.slice(0, 10)}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

export type DueTone = "late" | "today" | "future";

/**
 * How far off a date is, in words, for the opportunity page. "in" reads
 * "In 5 days" (bid due, decision); "on" reads "Due Dec 22" (next follow-up).
 * Past and today read the same either way: "3 days late", "Due today".
 */
export function dueText(
  date: string,
  today: string,
  style: "in" | "on" = "in",
): { text: string; tone: DueTone } {
  const d = daysBetween(today, date);
  if (d < 0) return { text: `${-d} day${d === -1 ? "" : "s"} late`, tone: "late" };
  if (d === 0) return { text: "Due today", tone: "today" };
  if (style === "in") return { text: `In ${d} day${d === 1 ? "" : "s"}`, tone: "future" };
  const [y, m, day] = date.slice(0, 10).split("-").map(Number);
  const label = new Date(Date.UTC(y, m - 1, day)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
    ...(date.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
  });
  return { text: `Due ${label}`, tone: "future" };
}

// ------------------------------------------------------------- the math ----

export type BidLite = {
  opportunity_id: string;
  submitted_on: string;
  price: number;
  equipment_basis: string;
  created_at?: string | null;
};

export type OppLite = {
  id: string;
  stage: string;
  bd_owner_id: string | null;
  company_id: string;
  est_value: number | null;
  probability_pct: number | null;
  size_mw_dc: number | null;
  next_follow_up_date: string | null;
  expected_decision_date: string | null;
  outcome_date: string | null;
  loss_reason: string | null;
  state?: string | null;
};

/** Latest revision per opportunity: by submitted date, then entry time. */
export function latestBidByOpp<B extends BidLite>(bids: B[]): Map<string, B> {
  const out = new Map<string, B>();
  for (const b of bids) {
    const cur = out.get(b.opportunity_id);
    if (
      !cur ||
      b.submitted_on > cur.submitted_on ||
      (b.submitted_on === cur.submitted_on && (b.created_at ?? "") > (cur.created_at ?? ""))
    ) {
      out.set(b.opportunity_id, b);
    }
  }
  return out;
}

/** First submission date per opportunity, the start of the decision clock. */
export function firstBidDateByOpp(bids: BidLite[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const b of bids) {
    const cur = out.get(b.opportunity_id);
    if (!cur || b.submitted_on < cur) out.set(b.opportunity_id, b.submitted_on);
  }
  return out;
}

/** $/W DC. Null when the size is unknown. */
export function dollarsPerWatt(price: number, sizeMwDc: number | null): number | null {
  if (!sizeMwDc || sizeMwDc <= 0) return null;
  return price / (sizeMwDc * 1_000_000);
}

export function opportunityValue(opp: OppLite, latest: BidLite | undefined): number | null {
  return latest ? latest.price : opp.est_value;
}

export function probabilityOf(opp: OppLite): number {
  if (opp.probability_pct !== null && opp.probability_pct !== undefined) return opp.probability_pct;
  return STAGE_PROBABILITY[opp.stage as BdStage] ?? 0;
}

export type WinRate = {
  won: number;
  lost: number;
  rateCount: number | null;
  wonDollars: number;
  decidedDollars: number;
  rateDollars: number | null;
};

export function winRate(opps: OppLite[], latest: Map<string, BidLite>): WinRate {
  let won = 0;
  let lost = 0;
  let wonDollars = 0;
  let decidedDollars = 0;
  for (const o of opps) {
    if (o.stage !== "won" && o.stage !== "lost") continue;
    if (o.stage === "won") won += 1;
    else lost += 1;
    const bid = latest.get(o.id);
    if (!bid) continue;
    decidedDollars += bid.price;
    if (o.stage === "won") wonDollars += bid.price;
  }
  const decided = won + lost;
  return {
    won,
    lost,
    rateCount: decided ? won / decided : null,
    wonDollars,
    decidedDollars,
    rateDollars: decidedDollars ? wonDollars / decidedDollars : null,
  };
}

export function pipeline(
  opps: OppLite[],
  latest: Map<string, BidLite>,
): { count: number; total: number; weighted: number } {
  let count = 0;
  let total = 0;
  let weighted = 0;
  for (const o of opps) {
    if (!isOpenStage(o.stage)) continue;
    count += 1;
    const v = opportunityValue(o, latest.get(o.id)) ?? 0;
    total += v;
    weighted += (v * probabilityOf(o)) / 100;
  }
  return { count, total, weighted };
}

export type QueueBucket = "overdue" | "today" | "week" | "later";

/** Where an open opportunity sits in the follow-up queue. */
export function queueBucket(nextFollowUp: string | null, today: string): QueueBucket {
  if (!nextFollowUp) return "overdue"; // the database forbids this; treat as urgent if it slips in
  const d = daysBetween(today, nextFollowUp);
  if (d < 0) return "overdue";
  if (d === 0) return "today";
  if (d <= 7) return "week";
  return "later";
}

/** Open, and the client's expected decision date has passed: ask for the outcome. */
export function needsOutcome(opp: OppLite, today: string): boolean {
  return (
    isOpenStage(opp.stage) &&
    opp.stage !== "lead" &&
    !!opp.expected_decision_date &&
    opp.expected_decision_date < today
  );
}

export function lossReasonMix(opps: OppLite[]): { reason: LossReason; count: number }[] {
  const counts = new Map<LossReason, number>();
  for (const o of opps) {
    if (o.stage !== "lost") continue;
    const r = (o.loss_reason ?? "unknown") as LossReason;
    counts.set(r, (counts.get(r) ?? 0) + 1);
  }
  return LOSS_REASONS.map((reason) => ({ reason, count: counts.get(reason) ?? 0 })).filter(
    (r) => r.count > 0,
  );
}

/** Median days from first bid to decision, over decided jobs that have both dates. */
export function medianCycleDays(opps: OppLite[], firstBid: Map<string, string>): number | null {
  const days: number[] = [];
  for (const o of opps) {
    if ((o.stage !== "won" && o.stage !== "lost") || !o.outcome_date) continue;
    const start = firstBid.get(o.id);
    if (!start) continue;
    days.push(daysBetween(start, o.outcome_date));
  }
  if (!days.length) return null;
  days.sort((a, b) => a - b);
  const mid = Math.floor(days.length / 2);
  return days.length % 2 ? days[mid] : Math.round((days[mid - 1] + days[mid]) / 2);
}

export function formatPct(rate: number | null): string {
  return rate === null ? "-" : `${Math.round(rate * 100)}%`;
}

export function formatPerWatt(v: number | null): string {
  return v === null ? "-" : `$${v.toFixed(3)}/W`;
}

/** Whole-dollar compact form for tiles: $12.4M, $850K. Tables use formatCurrency. */
export function formatCompactUsd(v: number | null): string {
  if (v === null) return "-";
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `$${(v / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `$${Math.round(v / 1_000)}K`;
  return `$${Math.round(v)}`;
}

// ------------------------------------------------------- dashboard math ----

/** Weekly goals when an owner has none set (or before migration 0101). */
export const DEFAULT_WEEKLY_GOALS = { touches: 15, meetings: 2, quals: 1 } as const;
export type WeeklyGoals = { touches: number; meetings: number; quals: number };

export function goalsFor(owner: {
  weekly_touch_goal?: number | null;
  weekly_meeting_goal?: number | null;
  weekly_qual_goal?: number | null;
}): WeeklyGoals {
  return {
    touches: owner.weekly_touch_goal ?? DEFAULT_WEEKLY_GOALS.touches,
    meetings: owner.weekly_meeting_goal ?? DEFAULT_WEEKLY_GOALS.meetings,
    quals: owner.weekly_qual_goal ?? DEFAULT_WEEKLY_GOALS.quals,
  };
}

/** A touch that counts as a meeting: a sit-down or a site visit. */
export function isMeetingActivity(type: string | null | undefined): boolean {
  return type === "meeting" || type === "site_visit";
}

/** The Mondays of the last `n` weeks, oldest first, ending with this week's. */
export function lastWeekStarts(today: string, n: number): string[] {
  const thisWeek = mondayOf(today);
  return Array.from({ length: n }, (_, i) => addDays(thisWeek, -7 * (n - 1 - i)));
}

/** How many dates fall in each week (weeks are Mondays, oldest first). */
export function countByWeek(dates: string[], weeks: string[]): number[] {
  const index = new Map(weeks.map((w, i) => [w, i]));
  const counts = weeks.map(() => 0);
  for (const d of dates) {
    const i = index.get(mondayOf(d.slice(0, 10)));
    if (i !== undefined) counts[i] += 1;
  }
  return counts;
}

/** First day of the month `offset` months from the month holding `iso`. */
export function monthStart(iso: string, offset = 0): string {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7)) - 1 + offset;
  const d = new Date(Date.UTC(y, m, 1));
  return d.toISOString().slice(0, 10);
}

/**
 * Client stage moves into each account stage between two dates (inclusive
 * start, exclusive end). Bid stage changes (opportunity_id set) are left out.
 */
export function accountMovesInto(
  history: { opportunity_id: string | null; to_stage: string; changed_at: string }[],
  start: string,
  end: string,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const h of history) {
    if (h.opportunity_id) continue;
    const d = h.changed_at.slice(0, 10);
    if (d < start || d >= end) continue;
    out.set(h.to_stage, (out.get(h.to_stage) ?? 0) + 1);
  }
  return out;
}

/** Date falls within the next `days` days, today included. */
export function withinNextDays(date: string | null | undefined, today: string, days: number): boolean {
  if (!date) return false;
  const d = daysBetween(today, date);
  return d >= 0 && d <= days;
}

// ------------------------------------------------- markets and pricing ----

/** Two-letter codes for the 50 states and DC. */
export const US_STATE_CODES: ReadonlySet<string> = new Set(
  "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" "),
);

export function normalizeState(s: string | null | undefined): string | null {
  const v = (s ?? "").trim().toUpperCase();
  return v && US_STATE_CODES.has(v) ? v : null;
}

function median(nums: number[]): number | null {
  if (!nums.length) return null;
  const a = [...nums].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

export type StateRow = {
  state: string | null;
  jobs: number;
  open: number;
  mw: number;
  bidDollars: number;
  openDollars: number;
  wonDollars: number;
  won: number;
  lost: number;
  /** Median $/W over the state's most common equipment basis. */
  perWatt: number | null;
  perWattBasis: string | null;
};

/**
 * Jobs by state. A job counts once it has a bid or is still open; no-bids and
 * dead leads that never got a price stay out. Dollars use each job's latest bid.
 */
export function stateRollup(
  opps: OppLite[],
  latest: Map<string, BidLite>,
  openOnly = false,
): StateRow[] {
  const rows = new Map<string, StateRow & { pw: Map<string, number[]> }>();
  for (const o of opps) {
    const bid = latest.get(o.id);
    const open = isOpenStage(o.stage);
    if (openOnly ? !open : !bid && !open) continue;
    const key = normalizeState(o.state) ?? "";
    const r =
      rows.get(key) ??
      { state: key || null, jobs: 0, open: 0, mw: 0, bidDollars: 0, openDollars: 0, wonDollars: 0, won: 0, lost: 0, perWatt: null, perWattBasis: null, pw: new Map() };
    r.jobs += 1;
    r.mw += o.size_mw_dc ?? 0;
    if (bid) r.bidDollars += bid.price;
    if (open) {
      r.open += 1;
      r.openDollars += opportunityValue(o, bid) ?? 0;
    }
    if (o.stage === "won") {
      r.won += 1;
      r.wonDollars += bid?.price ?? 0;
    }
    if (o.stage === "lost") r.lost += 1;
    const w = bid ? dollarsPerWatt(bid.price, o.size_mw_dc) : null;
    if (bid && w !== null) r.pw.set(bid.equipment_basis, [...(r.pw.get(bid.equipment_basis) ?? []), w]);
    rows.set(key, r);
  }
  return Array.from(rows.values())
    .map(({ pw, ...r }) => {
      const top = Array.from(pw.entries()).sort((a, b) => b[1].length - a[1].length)[0];
      return { ...r, perWatt: top ? median(top[1]) : null, perWattBasis: top ? top[0] : null };
    })
    .sort((a, b) => (a.state === null ? 1 : 0) - (b.state === null ? 1 : 0) || b.bidDollars - a.bidDollars || b.jobs - a.jobs);
}

/** Days a submitted or shortlisted job has waited since its latest bid. */
export function bidAgeDays(opp: OppLite, latest: BidLite | undefined, today: string): number | null {
  if (opp.stage !== "submitted" && opp.stage !== "shortlist") return null;
  if (!latest) return null;
  return daysBetween(latest.submitted_on, today);
}

export const BID_AGE_WARN_DAYS = 60;
export const BID_AGE_STALE_DAYS = 90;

/** Share of the open pipeline by client, largest first. */
export function pipelineByClient(
  opps: OppLite[],
  latest: Map<string, BidLite>,
): { companyId: string; value: number; share: number; jobs: number }[] {
  const by = new Map<string, { value: number; jobs: number }>();
  let total = 0;
  for (const o of opps) {
    if (!isOpenStage(o.stage)) continue;
    const v = opportunityValue(o, latest.get(o.id)) ?? 0;
    total += v;
    const cur = by.get(o.company_id) ?? { value: 0, jobs: 0 };
    by.set(o.company_id, { value: cur.value + v, jobs: cur.jobs + 1 });
  }
  return Array.from(by.entries())
    .map(([companyId, r]) => ({ companyId, ...r, share: total ? r.value / total : 0 }))
    .sort((a, b) => b.value - a.value);
}

/** One client above this share of the open pipeline is flagged. */
export const CONCENTRATION_FLAG = 0.4;

/** How far our bid sat above (+) or below (-) the winning price, as a fraction. */
export function gapToWinner(ourPrice: number | null | undefined, winningPrice: number | null | undefined): number | null {
  if (!ourPrice || !winningPrice) return null;
  return (ourPrice - winningPrice) / winningPrice;
}

// Billing against cost by trade, month by month.
//
// Phil, 2026-12-14, on Sussex CSG 1: the project cash flow goes negative
// (-$435,883 in Aug 2027) and nothing says which trade causes it. Electrical
// billing should cover electrical cost, yet Apr 2027 shows $930,926 of cost
// against $193,775 of revenue. This file is how the same projection is cut by
// trade, so that gap is visible in the app instead of pulled by hand.
//
// The rule the whole thing rests on: the trade view never computes money of
// its own. buildProjection tags every amount it already adds to a month with
// the trade it belongs to, so the trades sum back to the project rows exactly.
// checkTradeTie below proves it.
//
// Where a trade comes from:
//   revenue      billing_lines.type (the SOV category), see sovLineTrade
//   cost         cost_codes.category, or the default for the code's series
//   sub costs    the cost code the subcontractor is linked to
//   PO payments  the cost code the PO is linked to, else Procurement
//
// General Conditions (Phil, 2026-12-14). The bid priced GCs, equipment,
// bonds, insurance, contingency and markup as separate buckets; Exhibit E then
// set every SOV line as a percentage of the whole contract, so GCs ride inside
// every line in proportion to its value. The "with GCs allocated" view spreads
// GC cost the same way - each month's GC cost split by each trade's share of
// the contract. Bonds and insurance are not GCs here: Exhibit E item 2.00 NTP
// "includes the Delaware performance and payment bond ... and project
// insurance", so 800-1150 and 800-1160 default to Milestone, beside NTP.
//
// Mobilization is its own row. 6.01 is 15% of the contract ($895,888) against
// about $286k of mobilization cost in the bid, so inside Site Work it would
// hide Site Work's real position behind money that is funding everything else.

export const GENERAL_CONDITIONS = "General Conditions";
export const MOBILIZATION = "Mobilization";
export const UNCATEGORIZED = "Uncategorized";

/** What a cost code can be set to on the Costs page. Matches the SOV categories, plus GCs. */
export const COST_CODE_CATEGORIES = [
  "Engineering",
  "Permits",
  "Procurement",
  "Site Work",
  "Mechanical",
  "Electrical",
  "Milestone",
  GENERAL_CONDITIONS,
] as const;

/** Display order of the trade rows. Uncategorized always last. */
export const TRADE_ORDER = [
  "Engineering",
  "Permits",
  "Procurement",
  MOBILIZATION,
  "Site Work",
  "Mechanical",
  "Electrical",
  "Milestone",
  GENERAL_CONDITIONS,
  UNCATEGORIZED,
];

/**
 * The category a cost code takes when nobody has set one, read off the AHC
 * chart of accounts series. Null where the series does not say - a code
 * outside the NNN-NNNN chart, or a 300 code with no obvious trade - which
 * lands it in Uncategorized until someone picks one on the Costs page.
 */
export function defaultCostCategory(code: string | null | undefined): string | null {
  const c = (code ?? "").trim();
  const m = /^(\d{3})-(\d{4})/.exec(c);
  if (!m) return null;
  const [, series, num] = m;
  if (series === "100") return num === "1040" ? "Permits" : "Engineering";
  if (series === "200") return "Procurement";
  if (series === "300") {
    if (["1010", "1020", "1090"].includes(num)) return "Site Work";
    if (["1030", "1040"].includes(num)) return "Mechanical";
    if (["1050", "1060", "1070", "1080", "1100"].includes(num)) return "Electrical";
    return null;
  }
  if (series === "800") {
    // Bonds and insurance: recovered at NTP under Exhibit E, see the header.
    if (num === "1150" || num === "1160") return "Milestone";
    return GENERAL_CONDITIONS;
  }
  return null;
}

/** The trade a cost code's money is counted under: what was set, else the default. */
export function costCodeTrade(
  code: { code?: string | null; category?: string | null } | null | undefined,
): string {
  const set = (code?.category ?? "").trim();
  if (set) return set;
  return defaultCostCategory(code?.code) ?? UNCATEGORIZED;
}

const SOV_CATEGORY_LOOKUP = new Map(
  [...COST_CODE_CATEGORIES, MOBILIZATION].map((c) => [c.toLowerCase(), c]),
);

/**
 * The trade an SOV line bills under, read from its type without changing it.
 *
 * Most lines carry the category as their type. The LNTP lines on Sussex
 * carry the milestone name instead ("Civil 30%", "Electrical IFP (Stamped)",
 * "LNTP Execution"), and NTP is typed "NTP"; those are grouped here at read
 * time so the billing data stays as it was signed.
 */
export function sovLineTrade(line: { type?: string | null; description?: string | null }): string {
  const type = (line.type ?? "").trim();
  const desc = (line.description ?? "").trim();
  if (/^mobili[sz]ation\b/i.test(desc) || /^mobili[sz]ation\b/i.test(type)) return MOBILIZATION;
  const exact = SOV_CATEGORY_LOOKUP.get(type.toLowerCase());
  if (exact) return exact;
  if (/\bl?ntp\b/i.test(type)) return "Milestone";
  if (/design|ifp|ifc|%|engineering/i.test(type)) return "Engineering";
  if (/permit/i.test(type)) return "Permits";
  return UNCATEGORIZED;
}

export type TradeMonth = { revenue: number; cost: number; cashIn: number; cashOut: number };
export type TradeField = keyof TradeMonth;

const emptyMonth = (): TradeMonth => ({ revenue: 0, cost: 0, cashIn: 0, cashOut: 0 });

/** Collects the amounts buildProjection books, keyed by trade and month. */
export class TradeTally {
  private byTrade = new Map<string, Map<string, TradeMonth>>();

  add(trade: string, month: string, field: TradeField, amount: number): void {
    if (!amount) return;
    let months = this.byTrade.get(trade);
    if (!months) {
      months = new Map();
      this.byTrade.set(trade, months);
    }
    let m = months.get(month);
    if (!m) {
      m = emptyMonth();
      months.set(month, m);
    }
    m[field] += amount;
  }

  /** Aligned to the projection's month series, trades in display order. */
  toBreakdown(series: string[], gcWeights: GcWeight[]): TradeBreakdown {
    const names = Array.from(this.byTrade.keys()).sort(
      (a, b) => orderOf(a) - orderOf(b) || a.localeCompare(b),
    );
    return {
      months: series,
      trades: names.map((trade) => ({
        trade,
        months: series.map((iso) => ({ ...(this.byTrade.get(trade)!.get(iso) ?? emptyMonth()) })),
      })),
      gcWeights,
    };
  }
}

function orderOf(trade: string): number {
  const i = TRADE_ORDER.indexOf(trade);
  // A category typed by hand that is not in the list sits before Uncategorized.
  return i === -1 ? TRADE_ORDER.length - 1.5 : i;
}

export type GcWeight = { trade: string; contractValue: number; share: number };

export type TradeSeries = { trade: string; months: TradeMonth[] };

export type TradeBreakdown = {
  /** Same months as ProjectionResult.rows, in order. */
  months: string[];
  /** Direct basis: GC cost sits on its own General Conditions row. */
  trades: TradeSeries[];
  /** Each trade's share of the contract, which is how GCs are spread. */
  gcWeights: GcWeight[];
};

/** Each trade's share of the contract value, from the SOV lines as they are. */
export function gcWeightsFromSov(
  lines: { type?: string | null; description?: string | null; scheduled_value?: number | null }[],
): GcWeight[] {
  const byTrade = new Map<string, number>();
  for (const l of lines) {
    const v = Number(l.scheduled_value ?? 0);
    if (!(v > 0)) continue;
    const t = sovLineTrade(l);
    if (t === GENERAL_CONDITIONS) continue;
    byTrade.set(t, (byTrade.get(t) ?? 0) + v);
  }
  const total = Array.from(byTrade.values()).reduce((s, v) => s + v, 0);
  if (total <= 0) return [];
  return Array.from(byTrade.entries())
    .map(([trade, contractValue]) => ({ trade, contractValue, share: contractValue / total }))
    .sort((a, b) => orderOf(a.trade) - orderOf(b.trade));
}

/**
 * Split an amount by the weights, rounded to cents, with the rounding
 * remainder on the largest share so the parts add back to the amount.
 */
function splitByWeights(amount: number, weights: GcWeight[]): number[] {
  if (!amount) return weights.map(() => 0);
  let largest = 0;
  weights.forEach((w, i) => {
    if (w.share > weights[largest].share) largest = i;
  });
  const parts = weights.map((w) => Math.round(amount * w.share * 100) / 100);
  const used = parts.reduce((s, p, i) => (i === largest ? s : s + p), 0);
  parts[largest] = amount - used;
  return parts;
}

/**
 * The same breakdown with the General Conditions row spread over the trades
 * by contract share, month by month. GC cost and GC cash out move; nothing
 * else does, and no month's total changes. With no SOV to weight by, the GC
 * row is left where it is.
 */
export function allocateGeneralConditions(b: TradeBreakdown): TradeBreakdown {
  const gc = b.trades.find((t) => t.trade === GENERAL_CONDITIONS);
  if (!gc || b.gcWeights.length === 0) return b;

  const out = new Map<string, TradeMonth[]>();
  for (const t of b.trades) {
    if (t.trade === GENERAL_CONDITIONS) continue;
    out.set(t.trade, t.months.map((m) => ({ ...m })));
  }
  for (const w of b.gcWeights) {
    if (!out.has(w.trade)) out.set(w.trade, b.months.map(() => emptyMonth()));
  }
  gc.months.forEach((m, i) => {
    const cost = splitByWeights(m.cost, b.gcWeights);
    const cashOut = splitByWeights(m.cashOut, b.gcWeights);
    b.gcWeights.forEach((w, j) => {
      const target = out.get(w.trade)![i];
      target.cost += cost[j];
      target.cashOut += cashOut[j];
    });
    // GC cash in or revenue would be a cost code booked against billing,
    // which does not happen; carried on the largest share rather than lost.
    if (m.revenue || m.cashIn) {
      const top = b.gcWeights.reduce((a, c) => (c.share > a.share ? c : a));
      out.get(top.trade)![i].revenue += m.revenue;
      out.get(top.trade)![i].cashIn += m.cashIn;
    }
  });
  return {
    ...b,
    trades: Array.from(out.entries())
      .map(([trade, months]) => ({ trade, months }))
      .sort((a, b2) => orderOf(a.trade) - orderOf(b2.trade)),
  };
}

export type TradeRow = TradeMonth & {
  month: string;
  margin: number;
  netCash: number;
  /** Running cash position of this trade: cash in less cash out to date. */
  cumulativeCash: number;
  cumulativeRevenue: number;
  cumulativeCost: number;
  /** Cumulative cost ahead of cumulative billing by more than a dollar. */
  costAhead: boolean;
};

/** Margin, running totals and the cost-ahead flag for one trade. */
export function tradeRows(months: string[], series: TradeMonth[]): TradeRow[] {
  let cumCash = 0;
  let cumRev = 0;
  let cumCost = 0;
  return series.map((m, i) => {
    cumCash += m.cashIn - m.cashOut;
    cumRev += m.revenue;
    cumCost += m.cost;
    return {
      month: months[i],
      ...m,
      margin: m.revenue - m.cost,
      netCash: m.cashIn - m.cashOut,
      cumulativeCash: cumCash,
      cumulativeRevenue: cumRev,
      cumulativeCost: cumCost,
      costAhead: cumCost - cumRev > 1,
    };
  });
}

/**
 * The largest gap, in dollars, between the trades summed and the project row,
 * over every month and every field. Zero to the cent means the view ties.
 */
export function checkTradeTie(
  b: TradeBreakdown,
  rows: { month: string; revenueRecognized: number; totalCost: number; cashIn: number; totalCashOut: number }[],
): { maxDiff: number; where: string | null } {
  let maxDiff = 0;
  let where: string | null = null;
  rows.forEach((r, i) => {
    const sum = emptyMonth();
    for (const t of b.trades) {
      const m = t.months[i];
      if (!m) continue;
      sum.revenue += m.revenue;
      sum.cost += m.cost;
      sum.cashIn += m.cashIn;
      sum.cashOut += m.cashOut;
    }
    const pairs: [string, number, number][] = [
      ["revenue", sum.revenue, r.revenueRecognized],
      ["cost", sum.cost, r.totalCost],
      ["cash in", sum.cashIn, r.cashIn],
      ["cash out", sum.cashOut, r.totalCashOut],
    ];
    for (const [field, a, p] of pairs) {
      const d = Math.abs(a - p);
      if (d > maxDiff) {
        maxDiff = d;
        where = `${r.month} ${field}`;
      }
    }
  });
  return { maxDiff, where };
}

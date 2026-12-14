"use client";

import { useMemo, useState } from "react";

import { cn } from "@/lib/utils";
import { formatCurrency } from "@/lib/format";
import { shortMonthLabel } from "@/lib/cashflow";
import {
  allocateGeneralConditions,
  checkTradeTie,
  GENERAL_CONDITIONS,
  MOBILIZATION,
  tradeRows,
  type TradeBreakdown,
  type TradeRow,
} from "@/lib/trade-breakdown";

type ProjectRow = {
  month: string;
  revenueRecognized: number;
  totalCost: number;
  cashIn: number;
  totalCashOut: number;
};

type Props = {
  breakdown: TradeBreakdown;
  /** The project-level rows, only to prove the trades add back to them. */
  rows: ProjectRow[];
};

type Basis = "direct" | "allocated";

type Summary = {
  trade: string;
  rows: TradeRow[];
  revenue: number;
  cost: number;
  netCash: number;
  /** Largest amount cumulative cost runs ahead of cumulative billing, and when. */
  worstGap: number;
  worstMonth: string | null;
  flaggedMonths: number;
};

// The project cash flow cut by trade: is each trade's billing keeping up with
// what it costs? Every amount comes from the same projection as the chart
// above (see trade-breakdown.ts), so the trades always add back to it.
export function DashboardTradeBreakdown({ breakdown, rows }: Props) {
  const [basis, setBasis] = useState<Basis>("direct");
  const view = useMemo(
    () => (basis === "allocated" ? allocateGeneralConditions(breakdown) : breakdown),
    [basis, breakdown],
  );

  const summaries: Summary[] = useMemo(
    () =>
      view.trades.map((t) => {
        const tr = tradeRows(view.months, t.months);
        let worstGap = 0;
        let worstMonth: string | null = null;
        for (const r of tr) {
          const gap = r.cumulativeCost - r.cumulativeRevenue;
          if (r.costAhead && gap > worstGap) {
            worstGap = gap;
            worstMonth = r.month;
          }
        }
        const last = tr[tr.length - 1];
        return {
          trade: t.trade,
          rows: tr,
          revenue: last?.cumulativeRevenue ?? 0,
          cost: last?.cumulativeCost ?? 0,
          netCash: last?.cumulativeCash ?? 0,
          worstGap,
          worstMonth,
          flaggedMonths: tr.filter((r) => r.costAhead).length,
        };
      }),
    [view],
  );

  // Open on the trade furthest behind, which is the one the view exists for.
  const firstPick =
    [...summaries].sort((a, b) => b.worstGap - a.worstGap)[0]?.trade ?? summaries[0]?.trade ?? "";
  const [picked, setPicked] = useState<string>(firstPick);
  const selected = summaries.find((s) => s.trade === picked) ?? summaries[0];

  const tie = useMemo(() => checkTradeTie(view, rows), [view, rows]);

  if (summaries.length === 0) {
    return <p className="text-xs text-muted-foreground">Nothing projected yet.</p>;
  }

  // The selected trade's months, from its first movement to its last, so a
  // trade that only moves in summer is not a page of dashes.
  const active = selected.rows.filter(
    (r) => r.revenue || r.cost || r.cashIn || r.cashOut,
  );
  const from = active[0]?.month;
  const to = active[active.length - 1]?.month;
  const shown = from ? selected.rows.filter((r) => r.month >= from && r.month <= to!) : [];

  const gcRow = breakdown.trades.find((t) => t.trade === GENERAL_CONDITIONS);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-md border p-0.5 text-xs">
          {(
            [
              ["direct", "Direct cost only"],
              ["allocated", "With GCs allocated"],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              type="button"
              onClick={() => setBasis(v)}
              disabled={v === "allocated" && (!gcRow || breakdown.gcWeights.length === 0)}
              className={cn(
                "rounded px-2.5 py-1 disabled:opacity-50",
                basis === v ? "bg-muted font-medium" : "text-muted-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-muted-foreground">
          {basis === "allocated"
            ? "General Conditions spread over every trade by its share of the contract, the way Exhibit E prices them."
            : "General Conditions on their own row. Bonds and insurance sit with Milestone, recovered at NTP."}
        </p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="text-muted-foreground">
            <tr className="border-b">
              <th className="py-1.5 pr-2 text-left font-medium">Trade</th>
              <th className="py-1.5 pr-2 text-right font-medium">Revenue</th>
              <th className="py-1.5 pr-2 text-right font-medium">Cost</th>
              <th className="py-1.5 pr-2 text-right font-medium">Margin</th>
              <th className="py-1.5 pr-2 text-right font-medium">Net cash</th>
              <th className="py-1.5 text-right font-medium" title="The most cumulative cost runs ahead of cumulative billing">
                Worst gap
              </th>
            </tr>
          </thead>
          <tbody>
            {summaries.map((s) => {
              const margin = s.revenue - s.cost;
              return (
                <tr
                  key={s.trade}
                  onClick={() => setPicked(s.trade)}
                  className={cn(
                    "cursor-pointer border-b last:border-0 hover:bg-muted/30",
                    s.trade === selected.trade && "bg-muted/40 font-medium",
                  )}
                >
                  <td className="py-1.5 pr-2">
                    {s.trade}
                    {s.trade === MOBILIZATION && (
                      <span className="ml-1 text-[10px] text-muted-foreground">(6.01, funds the rest)</span>
                    )}
                  </td>
                  <td className="py-1.5 pr-2 text-right">{s.revenue ? formatCurrency(s.revenue) : "-"}</td>
                  <td className="py-1.5 pr-2 text-right">{s.cost ? formatCurrency(s.cost) : "-"}</td>
                  <td
                    className={cn(
                      "py-1.5 pr-2 text-right",
                      margin > 0.005 && "text-emerald-700",
                      margin < -0.005 && "text-destructive",
                    )}
                  >
                    {Math.abs(margin) > 0.005 ? formatCurrency(margin) : "-"}
                  </td>
                  <td
                    className={cn(
                      "py-1.5 pr-2 text-right",
                      s.netCash > 0.005 && "text-emerald-700",
                      s.netCash < -0.005 && "text-destructive",
                    )}
                  >
                    {Math.abs(s.netCash) > 0.005 ? formatCurrency(s.netCash) : "-"}
                  </td>
                  <td className={cn("py-1.5 text-right", s.worstGap > 0 && "font-semibold text-destructive")}>
                    {s.worstGap > 0 && s.worstMonth
                      ? `${formatCurrency(s.worstGap)} ${shortMonthLabel(s.worstMonth)}`
                      : "-"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="rounded-md border bg-background p-2">
        <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
          <div className="text-xs font-semibold">{selected.trade} by month</div>
          <div className="text-[11px] text-muted-foreground">
            {selected.flaggedMonths > 0
              ? `Cost runs ahead of billing in ${selected.flaggedMonths} month${selected.flaggedMonths === 1 ? "" : "s"}`
              : "Billing keeps up with cost every month"}
          </div>
        </div>
        {shown.length === 0 ? (
          <p className="text-xs text-muted-foreground">Nothing projected for this trade.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-muted-foreground">
                <tr className="border-b">
                  <th className="py-1.5 pr-2 text-left font-medium">Month</th>
                  <th className="py-1.5 pr-2 text-right font-medium">Revenue</th>
                  <th className="py-1.5 pr-2 text-right font-medium">Cost</th>
                  <th className="py-1.5 pr-2 text-right font-medium">Margin</th>
                  <th className="py-1.5 pr-2 text-right font-medium">Cash in</th>
                  <th className="py-1.5 pr-2 text-right font-medium">Cash out</th>
                  <th className="py-1.5 pr-2 text-right font-medium">Cum cash</th>
                  <th className="py-1.5 text-right font-medium" title="Cumulative cost less cumulative billing, when cost is ahead">
                    Cost ahead by
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr
                    key={r.month}
                    className={cn("border-b last:border-0", r.costAhead && "bg-destructive/5")}
                  >
                    <td className="py-1.5 pr-2">{shortMonthLabel(r.month)}</td>
                    <td className="py-1.5 pr-2 text-right">{r.revenue ? formatCurrency(r.revenue) : "-"}</td>
                    <td className="py-1.5 pr-2 text-right">{r.cost ? formatCurrency(r.cost) : "-"}</td>
                    <td
                      className={cn(
                        "py-1.5 pr-2 text-right",
                        r.margin > 0.005 && "text-emerald-700",
                        r.margin < -0.005 && "text-destructive",
                      )}
                    >
                      {Math.abs(r.margin) > 0.005 ? formatCurrency(r.margin) : "-"}
                    </td>
                    <td className="py-1.5 pr-2 text-right text-emerald-700">
                      {r.cashIn ? formatCurrency(r.cashIn) : "-"}
                    </td>
                    <td className="py-1.5 pr-2 text-right text-destructive">
                      {r.cashOut ? formatCurrency(r.cashOut) : "-"}
                    </td>
                    <td
                      className={cn(
                        "py-1.5 pr-2 text-right font-semibold",
                        r.cumulativeCash < -0.005 ? "text-destructive" : "text-foreground",
                      )}
                    >
                      {formatCurrency(r.cumulativeCash)}
                    </td>
                    <td className={cn("py-1.5 text-right", r.costAhead && "font-semibold text-destructive")}>
                      {r.costAhead ? formatCurrency(r.cumulativeCost - r.cumulativeRevenue) : "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className={cn("text-[10px]", tie.maxDiff < 0.005 ? "text-muted-foreground" : "text-destructive")}>
        {tie.maxDiff < 0.005
          ? "Trades add back to the project cash flow to the cent, every month. Revenue and cost by work month; cash after terms and retainage. Trade comes from the SOV line's category and the cost code's Trade on the Costs page."
          : `Trades are off the project cash flow by ${formatCurrency(tie.maxDiff)} (${tie.where}). Please report this.`}
      </p>
    </div>
  );
}

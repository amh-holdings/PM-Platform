import Link from "next/link";

import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { formatCurrency } from "@/lib/format";
import { firstOfThisMonthIso } from "@/lib/cashflow";
import { buildProjection } from "@/lib/projection";

import { DashboardCashflowChart, type CashflowDatum } from "./dashboard-cashflow-chart";
import {
  describeNoteCount,
  groupNotes,
  groupWarnings,
} from "@/lib/projection-warnings";

import { DashboardProjection } from "./dashboard-projection";
import { DashboardTradeBreakdown } from "./dashboard-trade-breakdown";

type Props = { projectId: string; showCosts?: boolean };

// Replaces Project margin, Billing timeline and Cash Out timeline.
//
// Those were three panels, three charts and nine month-tiles rendering one
// dataset, and most of the tiles read "$0" or "Nothing yet" on any project that
// had not billed. What a PM needs from a dashboard is the position and the low
// point; the month-by-month detail lives in the projection table underneath,
// and the per-line detail lives on the Billing page.

export async function DashboardCashflow({ projectId, showCosts = false }: Props) {
  const supabase = createClient();

  let projection;
  try {
    projection = await buildProjection(supabase, projectId, { monthsAhead: 18 });
  } catch (e) {
    return (
      <section className="rounded-lg border bg-card p-4 shadow-sm">
        <h2 className="text-sm font-semibold">Cash flow</h2>
        <p className="mt-2 text-xs text-destructive">
          Failed to load: {e instanceof Error ? e.message : "unknown error"}
        </p>
      </section>
    );
  }

  const thisMonthIso = firstOfThisMonthIso();

  // Months where nothing happens are dropped rather than drawn as a run of
  // empty bars. The cumulative line still steps across them because it carries
  // forward from the row before.
  const active = projection.rows.filter(
    (r) =>
      r.cashIn !== 0 ||
      r.totalCashOut !== 0 ||
      r.retainageActual !== 0 ||
      r.retainageForecast !== 0,
  );

  const data: CashflowDatum[] = active.map((r) => ({
    month: r.month,
    label: r.label,
    cashInActual: r.cashIn > 0 ? Math.min(r.cashIn, r.revenueActual) : 0,
    cashInForecast: Math.max(0, r.cashIn - Math.min(r.cashIn, r.revenueActual)),
    retainageHeld: r.retainageActual + r.retainageForecast,
    cashOutActual: -r.cashOutActual,
    cashOutForecast: -r.cashOutForecast,
    cumulative: r.cumulativeCash,
    isFuture: r.month > thisMonthIso,
  }));

  // The number the panel exists for: the worst the bank balance gets, and when.
  //
  // Measured from the first month money moves, not from the start of the
  // horizon. Every project sits at zero before its first receipt, so scanning
  // the whole series reports "low point $0" in a month nothing happened - true,
  // and no use to anyone deciding whether to fund the job.
  // The first month cash actually moves, which is not the first active month:
  // Sussexx accrues retainage in Jun 26 but nothing reaches the bank until the
  // 30-day terms land it in Jul, so a scan from Jun still reports $0.
  const firstActive = projection.rows.find(
    (r) => r.cashIn !== 0 || r.totalCashOut !== 0,
  )?.month;
  // The low point AHEAD: from this month on, the worst the position gets. The
  // job's history has its own dips (Sweet Springs paid out before its first
  // receipt in Jun 24), but a trough that is already behind you cannot warn
  // you about the one coming, which is what this tile is for.
  let trough = { month: "", label: "", value: Number.POSITIVE_INFINITY };
  for (const r of projection.rows) {
    if (firstActive && r.month < firstActive) continue;
    if (r.month < thisMonthIso) continue;
    if (r.cumulativeCash < trough.value) {
      trough = { month: r.month, label: r.label, value: r.cumulativeCash };
    }
  }
  if (!Number.isFinite(trough.value)) trough = { month: "", label: "", value: 0 };
  // Money that has actually moved: every past month, plus what this month has
  // already received and paid. Not this month's forecast - an AFP due on the
  // 30th is not in the bank on the 8th.
  const before = [...projection.rows].filter((r) => r.month < thisMonthIso).pop();
  const current = projection.rows.find((r) => r.month === thisMonthIso);
  const cashToDate =
    (before?.cumulativeCash ?? 0) +
    (current ? current.cashInActual - current.cashOutActual : 0);
  // Held by the owner today: retainage on what has been billed. The total by
  // completion includes billing that has not happened yet.
  const retainageHeld = projection.rows.reduce((s, r) => s + r.retainageActual, 0);
  const retainageAtCompletion = projection.rows.reduce(
    (s, r) => s + r.retainageActual + r.retainageForecast,
    0,
  );
  const finalMargin = projection.totals.margin;

  const noData = data.length === 0;

  return (
    <section className="space-y-3 rounded-lg border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">Cash flow</h2>
          <p className="text-xs text-muted-foreground">
            Money in and out by month, with the running position. Solid is
            recorded, lighter is forecast from the schedule.
          </p>
        </div>
        <Link
          href={`/projects/${projectId}/billing`}
          className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          Billing &rarr;
        </Link>
      </div>

      <DashboardCashflowChart data={data} />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile
          label="Cash position today"
          value={formatCurrency(cashToDate)}
          tone={cashToDate >= 0 ? "good" : "bad"}
          note="Received less paid, to date"
        />
        <Tile
          label="Low point ahead"
          value={noData ? "-" : formatCurrency(trough.value)}
          tone={trough.value < 0 ? "bad" : "good"}
          note={
            noData
              ? "Nothing projected"
              : trough.value < 0
                ? `${trough.label} - funding needed`
                : `${trough.label} - never negative`
          }
        />
        <Tile
          label="Retainage held"
          value={formatCurrency(retainageHeld)}
          note={`On billing to date · ${formatCurrency(retainageAtCompletion)} by completion`}
        />
        <Tile
          label="Margin at completion"
          value={formatCurrency(finalMargin)}
          tone={finalMargin >= 0 ? "good" : "bad"}
          note="Revenue less cost, whole horizon"
        />
      </div>

      {showCosts && (
        <details className="rounded-md border bg-muted/20 px-3 py-2">
          <summary className="cursor-pointer text-xs font-medium">
            Monthly detail
            <span className="ml-1.5 font-normal text-muted-foreground">
              revenue, cost and margin by work month, with exact figures
            </span>
          </summary>
          <div className="mt-2">
            <DashboardProjection projectId={projectId} embedded />
          </div>
        </details>
      )}

      {showCosts && (
        <details className="rounded-md border bg-muted/20 px-3 py-2">
          <summary className="cursor-pointer text-xs font-medium">
            By trade
            <span className="ml-1.5 font-normal text-muted-foreground">
              billing against cost for each trade, with where cost runs ahead
            </span>
          </summary>
          <div className="mt-2">
            <DashboardTradeBreakdown
              breakdown={projection.byTrade}
              rows={projection.rows.map((r) => ({
                month: r.month,
                revenueRecognized: r.revenueRecognized,
                totalCost: r.totalCost,
                cashIn: r.cashIn,
                totalCashOut: r.totalCashOut,
              }))}
            />
          </div>
        </details>
      )}

      {/* Things the forecast DID account for and had to make a call on.
          Separate from the amber panel below, which is headed "could not
          account for" - a vendor payment following the schedule is the
          forecast working, not failing. It is still said out loud, because a
          date that moves on its own with no explanation is how people stop
          trusting the curve. */}
      {projection.notes.length > 0 && (
        <details className="rounded-md border bg-muted/20 p-2 text-xs">
          <summary className="cursor-pointer font-medium">
            {describeNoteCount(projection.notes.length)}
          </summary>
          <div className="mt-1.5 max-h-72 space-y-3 overflow-y-auto pr-1">
            {groupNotes(projection.notes).map((g) => (
              <div key={g.kind}>
                <div className="font-medium">
                  {g.items.length} {g.title.toLowerCase()}
                </div>
                <ul className="mt-1 space-y-0.5 text-muted-foreground">
                  {g.items.map((n, i) => (
                    <li key={`${n.ref}-${i}`}>{n.message}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </details>
      )}

      {projection.warnings.length > 0 && (
        <details className="rounded-md border border-amber-500/30 bg-amber-500/5 p-2 text-xs">
          <summary className="cursor-pointer font-medium text-amber-800">
            {projection.warnings.length} thing
            {projection.warnings.length === 1 ? "" : "s"} the forecast could not
            account for
          </summary>
          {/* All of them, grouped by cause. Ten of sixty-one with no sign the
              rest existed was a list nobody could finish. */}
          <div className="mt-1.5 max-h-96 space-y-3 overflow-y-auto pr-1">
            {groupWarnings(projection.warnings).map((g) => (
              <div key={g.kind}>
                <div className="font-medium text-amber-900">
                  {g.items.length} {g.title.toLowerCase()}
                </div>
                {g.effect && (
                  <div className="text-[11px] text-amber-800/80">{g.effect}</div>
                )}
                <ul className="mt-1 space-y-0.5 text-amber-900">
                  {g.items.map((w, i) => (
                    <li key={`${w.ref}-${i}`}>{w.message}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}

function Tile({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: string;
  note: string;
  tone?: "good" | "bad";
}) {
  return (
    <div className="rounded-md border bg-background px-3 py-2">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      <div
        className={cn(
          "text-lg font-semibold tabular-nums",
          tone === "bad" && "text-destructive",
          tone === "good" && "text-emerald-700",
        )}
      >
        {value}
      </div>
      <div className="text-[10px] text-muted-foreground">{note}</div>
    </div>
  );
}

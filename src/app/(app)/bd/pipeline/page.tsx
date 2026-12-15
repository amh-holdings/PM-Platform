import Link from "next/link";

import { Button } from "@/components/ui/button";
import {
  COST_CATEGORIES,
  COST_CATEGORY_LABEL,
  LOSS_REASON_LABEL,
  OPEN_STAGES,
  STAGE_LABEL,
  dollarsPerWatt,
  formatCompactUsd,
  formatPct,
  formatPerWatt,
  gapToWinner,
  isOpenStage,
  latestBidByOpp,
  lossReasonMix,
  opportunityValue,
  pipeline,
  probabilityOf,
  rollUpCostLines,
  winRate,
  type BdStage,
} from "@/lib/bd";
import { bdClient, ownerLabel } from "@/lib/bd-db";
import { loadPipeline, oppLite } from "@/lib/bd-load";
import { formatCurrency, formatDate } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { Card, Empty, StagePill, TextLink, tdClass, thClass } from "../_components/fields";

const VIEWS = [
  { v: "open", label: "Open" },
  { v: "won", label: "Won" },
  { v: "lost", label: "Lost" },
  { v: "closed", label: "Closed" },
] as const;
// "all" has no button: the dashboard map links to it with a state, and it
// shows as a chip only while it is the view.

export default async function PipelinePage({
  searchParams,
}: {
  searchParams: { view?: string; owner?: string; breakdown?: string; state?: string };
}) {
  const data = await loadPipeline();
  const view = searchParams.view ?? "open";
  const owner = searchParams.owner ?? "";
  const showBreakdown = searchParams.breakdown === "1";
  // From the dashboard map.
  const stateFilter = (searchParams.state ?? "").toUpperCase();
  const latest = latestBidByOpp(data.bids);

  const rows = data.opps.filter((o) => {
    if (owner && o.bd_owner_id !== owner) return false;
    if (stateFilter && (o.state ?? "").trim().toUpperCase() !== stateFilter) return false;
    if (view === "open") return isOpenStage(o.stage);
    if (view === "won") return o.stage === "won";
    if (view === "lost") return o.stage === "lost";
    if (view === "closed") return !isOpenStage(o.stage);
    return true;
  });
  // Open work reads in pipeline order; closed work reads newest first.
  const stageOrder = (s: string) => {
    const i = (OPEN_STAGES as readonly string[]).indexOf(s);
    return i === -1 ? 99 : -i;
  };
  if (view === "open") rows.sort((a, b) => stageOrder(a.stage) - stageOrder(b.stage));

  const totals = pipeline(rows.map(oppLite), latest);

  // ------------------------------------------- closed views: history ----
  // Win rate by the year the job was DECIDED, and the losses, for whatever the
  // owner and state filters leave. This is where the dashboard's one win rate
  // number keeps its history.
  const showHistory = view === "closed" || view === "lost" || view === "won";
  const decidedRows = rows.map(oppLite).filter((o) => o.stage === "won" || o.stage === "lost");
  const byYear = Array.from(
    new Set(decidedRows.map((o) => o.outcome_date?.slice(0, 4) ?? "No date")),
  )
    .sort((a, b) => b.localeCompare(a))
    .map((y) => ({
      year: y,
      wr: winRate(
        decidedRows.filter((o) => (o.outcome_date?.slice(0, 4) ?? "No date") === y),
        latest,
      ),
    }));
  const allTime = winRate(decidedRows, latest);
  const lostRows = rows
    .filter((o) => o.stage === "lost")
    .sort((a, b) => (b.outcome_date ?? "").localeCompare(a.outcome_date ?? ""));
  const losses = lossReasonMix(lostRows.map(oppLite));
  const knownLosses = losses.filter((l) => l.reason !== "unknown").reduce((n, l) => n + l.count, 0);
  const maxLoss = Math.max(1, ...losses.map((l) => l.count));
  const lossList = lostRows.map((o) => {
    const ours = latest.get(o.id)?.price ?? null;
    const theirs = o.winning_price === null ? null : Number(o.winning_price);
    return { o, ours, theirs, gap: gapToWinner(ours, theirs) };
  });
  const gaps = lossList.map((l) => l.gap).filter((g): g is number => g !== null);
  const avgGap = gaps.length ? gaps.reduce((n, g) => n + g, 0) / gaps.length : null;
  const { data: costLines } = showBreakdown
    ? await bdClient(createClient()).from("bd_bid_cost_lines").select("bid_id, category, amount")
    : { data: null };
  const href = (patch: { view?: string; owner?: string; breakdown?: string; state?: string }) => {
    const q = new URLSearchParams({ view, owner, breakdown: showBreakdown ? "1" : "", state: stateFilter, ...patch });
    if (!q.get("owner")) q.delete("owner");
    if (!q.get("breakdown")) q.delete("breakdown");
    if (!q.get("state")) q.delete("state");
    return `/bd/pipeline?${q.toString()}`;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Opportunities</h1>
          <p className="mt-2 text-sm"><TextLink href="/bd/portfolios">Manage portfolios</TextLink></p>
          <p className="text-sm text-muted-foreground">
            {rows.length} {rows.length === 1 ? "opportunity" : "opportunities"}
            {view === "open" &&
              ` - ${formatCompactUsd(totals.total)} open, ${formatCompactUsd(totals.weighted)} weighted`}
            {stateFilter && (
              <>
                {" "}
                in <span className="font-medium text-foreground">{stateFilter}</span>.{" "}
                <Link href={href({ state: "" })} className="underline underline-offset-2">
                  All states
                </Link>
              </>
            )}
          </p>
        </div>
        <Button asChild size="sm">
          <Link href="/bd/opportunities/new">New opportunity</Link>
        </Button>
      </div>

      <div className="space-y-2 text-sm">
      <div className="flex flex-wrap gap-2">
        {VIEWS.map((o) => (
          <Link
            key={o.v}
            href={href({ view: o.v })}
            className={cn(
              "rounded-full border px-3 py-1",
              view === o.v ? "border-foreground bg-foreground text-background" : "text-muted-foreground",
            )}
          >
            {o.label}
          </Link>
        ))}
        {view === "all" && (
          <span className="rounded-full border border-foreground bg-foreground px-3 py-1 text-background">All jobs</span>
        )}
        <Link
          href={href({ breakdown: showBreakdown ? "" : "1" })}
          className={cn(
            "ml-auto rounded-full border px-3 py-1",
            showBreakdown ? "border-foreground bg-foreground text-background" : "text-muted-foreground",
          )}
        >
          Price breakdown
        </Link>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">Owner</span>
        {[{ id: "", name: "Everyone" }, ...data.owners].map((p) => (
          <Link
            key={p.id || "all"}
            href={href({ owner: p.id })}
            className={cn(
              "rounded-full border px-3 py-1",
              owner === p.id ? "border-foreground bg-foreground text-background" : "text-muted-foreground",
            )}
          >
            {p.name}
          </Link>
        ))}
      </div>
      </div>

      {showHistory && decidedRows.length > 0 && (
        <div className={cn("grid gap-6", view !== "won" && lostRows.length > 0 && "lg:grid-cols-[2fr_3fr]")}>
          <Card title="Win rate by year decided">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className={thClass}>Year</th>
                  <th className={cn(thClass, "text-right")}>Won / Lost</th>
                  <th className={cn(thClass, "text-right")}>Win rate</th>
                  <th className={cn(thClass, "text-right")}>Win rate ($)</th>
                  <th className={cn(thClass, "text-right")}>$ won</th>
                </tr>
              </thead>
              <tbody>
                {[...byYear, { year: "All", wr: allTime }].map(({ year, wr }) => (
                  <tr key={year} className={cn("border-b last:border-0", year === "All" && "font-semibold")}>
                    <td className={tdClass}>{year}</td>
                    <td className={cn(tdClass, "text-right tabular-nums")}>
                      {wr.won} / {wr.lost}
                    </td>
                    <td className={cn(tdClass, "text-right tabular-nums")}>{formatPct(wr.rateCount)}</td>
                    <td className={cn(tdClass, "text-right tabular-nums")}>{formatPct(wr.rateDollars)}</td>
                    <td className={cn(tdClass, "text-right tabular-nums")}>{formatCompactUsd(wr.wonDollars)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 text-xs text-muted-foreground">
              No-bids, dead and retired jobs are left out. Follows the owner and state filters above.
            </p>
          </Card>

          {view !== "won" && lostRows.length > 0 && (
            <Card title={`Losses (${lostRows.length})`}>
              <div className="space-y-4 text-sm">
                <div>
                  <div className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Why</div>
                  {knownLosses >= 3 ? (
                    <ul className="space-y-2">
                      {losses.map((l) => (
                        <li key={l.reason} className="grid grid-cols-[7rem_1fr_2rem] items-center gap-3">
                          <span>{LOSS_REASON_LABEL[l.reason]}</span>
                          <span className="h-2 rounded-full bg-muted">
                            <span
                              className="block h-2 rounded-full bg-foreground/70"
                              style={{ width: `${(l.count / maxLoss) * 100}%` }}
                            />
                          </span>
                          <span className="text-right tabular-nums">{l.count}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground">
                      {lostRows.length} {lostRows.length === 1 ? "loss" : "losses"}, {knownLosses} with a known reason.
                      The chart shows once 3 losses have one.
                    </p>
                  )}
                </div>
                <div className="border-t pt-3">
                  <div className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Who beat us
                  </div>
                  {avgGap !== null && (
                    <p className="mb-2">
                      On average we were{" "}
                      <span className="font-semibold">
                        {formatPct(Math.abs(avgGap))} {avgGap >= 0 ? "above" : "below"}
                      </span>{" "}
                      the winner ({gaps.length} with a known price).
                    </p>
                  )}
                  <ul className="max-h-80 space-y-2 overflow-y-auto pr-1">
                    {lossList.map(({ o, ours, theirs, gap }) => (
                      <li key={o.id} className="border-b pb-2 last:border-0 last:pb-0">
                        <div className="flex justify-between gap-2">
                          <TextLink href={`/bd/opportunities/${o.id}`}>{o.name}</TextLink>
                          {gap !== null && (
                            <span className="font-medium tabular-nums">
                              {gap >= 0 ? "+" : "-"}
                              {formatPct(Math.abs(gap))}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {formatDate(o.outcome_date)} - {o.winner ? `lost to ${o.winner}` : "winner unknown"}
                          {theirs !== null && ` at ${formatCompactUsd(theirs)}`}
                          {ours !== null && `, we bid ${formatCompactUsd(ours)}`}
                          {(!o.winner || theirs === null) && (
                            <>
                              {" - "}
                              <TextLink href={`/bd/opportunities/${o.id}#outcome`}>add it</TextLink>
                            </>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </Card>
          )}
        </div>
      )}

      <Card>
        {rows.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className={thClass}>Opportunity</th>
                  <th className={thClass}>Client</th>
                  <th className={thClass}>Stage</th>
                  <th className={cn(thClass, "text-right")}>MW DC</th>
                  <th className={cn(thClass, "text-right")}>Latest bid</th>
                  <th className={cn(thClass, "text-right")}>$/W</th>
                  {showBreakdown &&
                    COST_CATEGORIES.map((c) => (
                      <th key={c} className={cn(thClass, "text-right")}>
                        {COST_CATEGORY_LABEL[c]}
                      </th>
                    ))}
                  <th className={cn(thClass, "text-right")}>Prob.</th>
                  <th className={thClass}>{view === "open" ? "Follow up" : "Decided"}</th>
                  <th className={thClass}>Owner</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((o) => {
                  const lite = oppLite(o);
                  const bid = latest.get(o.id);
                  const value = opportunityValue(lite, bid);
                  const own = bid ? (costLines ?? []).filter((l) => l.bid_id === bid.id) : [];
                  const parts = rollUpCostLines(own).byCategory;
                  return (
                    <tr key={o.id} className="border-b last:border-0">
                      <td className={tdClass}>
                        <TextLink href={`/bd/opportunities/${o.id}`}>{o.name}</TextLink>
                        {o.state && <div className="text-xs text-muted-foreground">{o.state}</div>}
                      </td>
                      <td className={tdClass}>
                        <TextLink href={`/bd/clients/${o.company_id}`}>
                          {data.companyName.get(o.company_id) ?? "-"}
                        </TextLink>
                      </td>
                      <td className={tdClass}>
                        <StagePill stage={o.stage} label={STAGE_LABEL[o.stage as BdStage] ?? o.stage} />
                      </td>
                      <td className={cn(tdClass, "text-right tabular-nums")}>{lite.size_mw_dc ?? "-"}</td>
                      <td className={cn(tdClass, "text-right tabular-nums")}>
                        {bid ? formatCurrency(bid.price) : value !== null ? `est. ${formatCompactUsd(value)}` : "-"}
                      </td>
                      <td className={cn(tdClass, "text-right tabular-nums")}>
                        {formatPerWatt(bid ? dollarsPerWatt(bid.price, lite.size_mw_dc) : null)}
                      </td>
                      {showBreakdown &&
                        COST_CATEGORIES.map((c) => (
                          <td key={c} className={cn(tdClass, "text-right tabular-nums")}>
                            {own.length ? formatCurrency(parts[c]) : "-"}
                          </td>
                        ))}
                      <td className={cn(tdClass, "text-right tabular-nums")}>
                        {isOpenStage(o.stage) ? `${probabilityOf(lite)}%` : "-"}
                      </td>
                      <td className={cn(tdClass, "whitespace-nowrap")}>
                        {formatDate(isOpenStage(o.stage) ? o.next_follow_up_date : o.outcome_date)}
                      </td>
                      <td className={tdClass}>{ownerLabel(o.bd_owner_id, data.ownerName)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>
            No opportunities in this view. <TextLink href="/bd/opportunities/new">Add one</TextLink>.
          </Empty>
        )}
      </Card>
    </div>
  );
}

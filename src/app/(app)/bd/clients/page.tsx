import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ACCOUNT_STAGES,
  ACCOUNT_STAGE_LABEL,
  accountMovesInto,
  daysBetween,
  formatPct,
  isOpenStage,
  isPursued,
  latestBidByOpp,
  monthStart,
  todayIso,
  winRate,
  type AccountStage,
} from "@/lib/bd";
import { bdClient, ownerLabel } from "@/lib/bd-db";
import { loadPipeline, oppLite } from "@/lib/bd-load";
import { formatCurrency, formatDate } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { Card, Empty, StagePill, TextLink, tdClass, thClass } from "../_components/fields";

const TIERS = [
  { v: "all", label: "All" },
  { v: "active", label: "Active" },
  { v: "prospect", label: "Prospects" },
];

// The weekly tracker, in the platform: one row per account, soonest due first.
// Not Pursuing sinks to the bottom.
export default async function ClientsPage({
  searchParams,
}: {
  searchParams: { tier?: string; owner?: string; q?: string; due?: string; stage?: string };
}) {
  const data = await loadPipeline();
  const { data: historyRows } = await bdClient(createClient())
    .from("bd_stage_history")
    .select("company_id, opportunity_id, to_stage, changed_at");
  const today = todayIso();
  const tier = searchParams.tier ?? "all";
  const search = (searchParams.q ?? "").trim();
  const needle = search.toLowerCase();
  const ownerFilter = searchParams.owner ?? "all";
  // From the dashboard: overdue or due-this-week accounts, or one stage.
  const due = searchParams.due === "overdue" || searchParams.due === "week" ? searchParams.due : null;
  const stageFilter = searchParams.stage ?? null;

  const all = data.companies.map((c) => ({
    c,
    owner: ownerLabel(c.bd_owner_id, data.ownerName),
    open: data.opps.filter((o) => o.company_id === c.id && isOpenStage(o.stage)).length,
    last: data.lastTouchByCompany.get(c.id) ?? null,
  }));
  const owners = Array.from(new Set(all.map((r) => r.owner).filter((o) => o !== "-"))).sort();
  const rows = all
    .filter((r) => tier === "all" || r.c.tier === tier)
    .filter((r) => ownerFilter === "all" || r.owner === ownerFilter)
    .filter((r) => !stageFilter || r.c.relationship_stage === stageFilter)
    .filter((r) => {
      if (!due) return true;
      const d = r.c.next_touch_date;
      if (!isPursued(r.c.relationship_stage) || !d) return false;
      return due === "overdue" ? d < today : d >= today && daysBetween(today, d) <= 7;
    })
    .filter(
      (r) =>
        !needle ||
        [r.c.name, r.c.next_step, r.c.notes].some((t) => t?.toLowerCase().includes(needle)),
    )
    .sort((a, b) => {
      const pa = isPursued(a.c.relationship_stage) ? 0 : 1;
      const pb = isPursued(b.c.relationship_stage) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return (a.c.next_touch_date ?? "9999").localeCompare(b.c.next_touch_date ?? "9999") ||
        a.c.name.localeCompare(b.c.name);
    });
  const overdue = rows.filter(
    (r) => isPursued(r.c.relationship_stage) && r.c.next_touch_date && r.c.next_touch_date < today,
  ).length;

  const href = (t: string, o: string) =>
    `/bd/clients?tier=${t}&owner=${encodeURIComponent(o)}${search ? `&q=${encodeURIComponent(search)}` : ""}${
      due ? `&due=${due}` : ""
    }${stageFilter ? `&stage=${stageFilter}` : ""}`;
  const filterNote = [
    due === "overdue" && "past their touch date",
    due === "week" && "due in the next 7 days",
    stageFilter && `at ${ACCOUNT_STAGE_LABEL[stageFilter as AccountStage] ?? stageFilter}`,
  ].filter(Boolean);

  // Accounts by stage, with the clients that entered each stage this month and
  // last. Moved here from the dashboard.
  const history = historyRows ?? [];
  const thisMonth = monthStart(today);
  const lastMonth = monthStart(today, -1);
  const movesThis = accountMovesInto(history, thisMonth, monthStart(today, 1));
  const movesLast = accountMovesInto(history, lastMonth, thisMonth);
  const monthName = (iso: string) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
  const byStage = ACCOUNT_STAGES.map((st) => ({
    stage: st,
    count: data.companies.filter((c) => c.relationship_stage === st).length,
    inThis: movesThis.get(st) ?? 0,
    inLast: movesLast.get(st) ?? 0,
  }));

  // Results by client, all time: jobs bid, won and lost. Moved here from the
  // dashboard; win rate by year is on Pipeline, All closed.
  const latest = latestBidByOpp(data.bids);
  const lites = data.opps.map(oppLite);
  const bidOpps = new Set(data.bids.map((b) => b.opportunity_id));
  const results = data.companies
    .map((c) => {
      const mine = lites.filter((o) => o.company_id === c.id);
      return { c, wr: winRate(mine, latest), bids: mine.filter((o) => bidOpps.has(o.id)).length };
    })
    .filter((r) => r.wr.won + r.wr.lost > 0 || r.bids > 0)
    .sort((a, b) => b.wr.wonDollars - a.wr.wonDollars || b.bids - a.bids);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Clients</h1>
          <p className="text-sm text-muted-foreground">
            {rows.length} {rows.length === 1 ? "account" : "accounts"}
            {overdue > 0 && <span className="text-destructive">, {overdue} overdue</span>}
            {filterNote.length > 0 && (
              <>
                {" "}
                - {filterNote.join(", ")}.{" "}
                <TextLink href={`/bd/clients?tier=${tier}&owner=${encodeURIComponent(ownerFilter)}`}>Clear</TextLink>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <form action="/bd/clients">
            <input type="hidden" name="tier" value={tier} />
            <input type="hidden" name="owner" value={ownerFilter} />
            {due && <input type="hidden" name="due" value={due} />}
            {stageFilter && <input type="hidden" name="stage" value={stageFilter} />}
            <Input
              name="q"
              type="search"
              aria-label="Search clients"
              placeholder="Search clients"
              defaultValue={search}
              className="h-9 w-48"
            />
          </form>
          <div className="flex rounded-md border p-0.5 text-sm">
            {TIERS.map((t) => (
              <Link
                key={t.v}
                href={href(t.v, ownerFilter)}
                className={cn(
                  "rounded px-3 py-1",
                  tier === t.v ? "bg-foreground text-background" : "text-muted-foreground",
                )}
              >
                {t.label}
              </Link>
            ))}
          </div>
          <div className="flex rounded-md border p-0.5 text-sm">
            {["all", ...owners].map((o) => (
              <Link
                key={o}
                href={href(tier, o)}
                className={cn(
                  "rounded px-3 py-1",
                  ownerFilter === o ? "bg-foreground text-background" : "text-muted-foreground",
                )}
              >
                {o === "all" ? "Everyone" : o}
              </Link>
            ))}
          </div>
          <Button asChild size="sm">
            <Link href="/bd/clients/new">New client</Link>
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {byStage.map((b) => (
          <Link
            key={b.stage}
            href={stageFilter === b.stage ? `/bd/clients?tier=${tier}&owner=${encodeURIComponent(ownerFilter)}` : `/bd/clients?stage=${b.stage}`}
            className={cn(
              "rounded-md border bg-card px-3 py-2 transition-colors hover:bg-muted/40",
              stageFilter === b.stage && "border-foreground",
            )}
          >
            <div className="truncate text-xs text-muted-foreground">{ACCOUNT_STAGE_LABEL[b.stage]}</div>
            <div className="text-xl font-semibold tabular-nums">{b.count}</div>
            <div className="text-xs tabular-nums text-muted-foreground">
              {b.inThis ? <span className="font-medium text-foreground">+{b.inThis}</span> : "+0"} in {monthName(thisMonth)}
              {b.inLast ? `, +${b.inLast} in ${monthName(lastMonth)}` : ""}
            </div>
          </Link>
        ))}
      </div>

      <Card>
        {rows.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className={thClass}>Client</th>
                  <th className={thClass}>Stage</th>
                  <th className={thClass}>Next step</th>
                  <th className={thClass}>Due</th>
                  <th className={thClass}>Last touch</th>
                  <th className={thClass}>Owner</th>
                  <th className={cn(thClass, "text-right")}>Open bids</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ c, owner, open, last }) => {
                  const pursued = isPursued(c.relationship_stage);
                  const late = pursued && c.next_touch_date ? daysBetween(c.next_touch_date, today) : 0;
                  return (
                    <tr key={c.id} className={cn("border-b last:border-0", !pursued && "text-muted-foreground")}>
                      <td className={tdClass}>
                        <TextLink href={`/bd/clients/${c.id}`}>{c.name}</TextLink>
                        {c.state && <div className="text-xs text-muted-foreground">{c.state}</div>}
                      </td>
                      <td className={tdClass}>
                        <StagePill
                          stage={pursued ? "lead" : "dead"}
                          label={ACCOUNT_STAGE_LABEL[c.relationship_stage as AccountStage] ?? c.relationship_stage}
                        />
                      </td>
                      <td className={cn(tdClass, "max-w-xs")}>{c.next_step ?? "-"}</td>
                      <td className={cn(tdClass, "whitespace-nowrap", late > 0 && "font-medium text-destructive")}>
                        {pursued ? formatDate(c.next_touch_date) : "-"}
                        {late > 0 && <span className="ml-1 text-xs">({late}d late)</span>}
                      </td>
                      <td className={cn(tdClass, "whitespace-nowrap")}>{last ? formatDate(last) : "Never"}</td>
                      <td className={tdClass}>{owner}</td>
                      <td className={cn(tdClass, "text-right tabular-nums")}>{open || "-"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>
            No clients here. <TextLink href="/bd/clients/new">Add one</TextLink>.
          </Empty>
        )}
      </Card>

      {results.length > 0 && (
        <details className="rounded-lg border bg-card px-5 py-4 text-sm shadow-sm">
          <summary className="cursor-pointer font-semibold">
            Results by client ({results.length})
            <span className="ml-2 font-normal text-muted-foreground">All time. Win rate by year is on Pipeline.</span>
          </summary>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className={thClass}>Client</th>
                  <th className={cn(thClass, "text-right")}>Jobs bid</th>
                  <th className={cn(thClass, "text-right")}>Won / Lost</th>
                  <th className={cn(thClass, "text-right")}>Win rate</th>
                  <th className={cn(thClass, "text-right")}>Win rate ($)</th>
                  <th className={cn(thClass, "text-right")}>$ won</th>
                </tr>
              </thead>
              <tbody>
                {results.map(({ c, wr, bids }) => (
                  <tr key={c.id} className="border-b last:border-0">
                    <td className={tdClass}>
                      <TextLink href={`/bd/clients/${c.id}`}>{c.name}</TextLink>
                    </td>
                    <td className={cn(tdClass, "text-right tabular-nums")}>{bids}</td>
                    <td className={cn(tdClass, "text-right tabular-nums")}>
                      {wr.won} / {wr.lost}
                    </td>
                    <td className={cn(tdClass, "text-right tabular-nums")}>{formatPct(wr.rateCount)}</td>
                    <td className={cn(tdClass, "text-right tabular-nums")}>{formatPct(wr.rateDollars)}</td>
                    <td className={cn(tdClass, "text-right tabular-nums")}>
                      {wr.wonDollars ? formatCurrency(wr.wonDollars) : "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}

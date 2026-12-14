import Link from "next/link";

import {
  BID_AGE_STALE_DAYS,
  BID_AGE_WARN_DAYS,
  CONCENTRATION_FLAG,
  bidAgeDays,
  gapToWinner,
  normalizeState,
  pipelineByClient,
  stateRollup,
  ACCOUNT_STAGES,
  ACCOUNT_STAGE_LABEL,
  EQUIPMENT_LABEL,
  LOSS_REASON_LABEL,
  STAGE_LABEL,
  accountMovesInto,
  countByWeek,
  daysBetween,
  dollarsPerWatt,
  firstBidDateByOpp,
  formatCompactUsd,
  formatPct,
  formatPerWatt,
  goalsFor,
  isMeetingActivity,
  isOpenStage,
  isPursued,
  lastWeekStarts,
  latestBidByOpp,
  lossReasonMix,
  medianCycleDays,
  mondayOf,
  monthStart,
  pipeline,
  queueBucket,
  todayIso,
  winRate,
  withinNextDays,
  type BdStage,
  type WeeklyGoals,
} from "@/lib/bd";
import { bdClient } from "@/lib/bd-db";
import { loadPipeline, oppLite } from "@/lib/bd-load";
import { formatCurrency, formatDate } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { buildUsMap } from "@/lib/us-map";
import { cn } from "@/lib/utils";
import {
  PerWattScatter,
  Sparkline,
  UsMapView,
  WeeklyTrend,
  type PerWattPoint,
  type MapPinInfo,
  type MapStateValue,
} from "../_components/dashboard-charts";
import { Card, Empty, TextLink, tdClass, thClass } from "../_components/fields";

const WEEKS = 12;
/** Below this many decided jobs a win rate is noise, and the tile says so. */
const MIN_DECIDED = 5;

// The scoreboard: Activity (this week), Pipeline (today), Results (the year
// picked at the top), Where we bid (all time). The to-do lists live on
// Follow-ups and the detail on Weekly; every count links to the list behind it.
export default async function BdDashboardPage({ searchParams }: { searchParams: { year?: string; map?: string; zoom?: string } }) {
  const data = await loadPipeline();
  const { data: historyRows } = await bdClient(createClient())
    .from("bd_stage_history")
    .select("company_id, opportunity_id, to_stage, changed_at");
  const history = historyRows ?? [];

  const today = todayIso();
  const thisYear = today.slice(0, 4);
  const year = searchParams.year ?? thisYear;
  const inYear = (d: string | null) => year === "all" || (!!d && d.startsWith(year));
  const weekStart = mondayOf(today);
  const weeks = lastWeekStarts(today, WEEKS);

  const latest = latestBidByOpp(data.bids);
  const lites = data.opps.map(oppLite);
  const companyOwner = new Map(data.companies.map((c) => [c.id, c.bd_owner_id ?? ""]));

  // ------------------------------------------------------------ this week ----
  // A client's touches and stage moves count for its owner, whoever logged them.
  const people = [...data.owners.map((o) => ({ id: o.id, name: o.name, goals: goalsFor(o) })), {
    id: "",
    name: "Unassigned",
    goals: { touches: 0, meetings: 0, quals: 0 } as WeeklyGoals,
  }];
  const pursued = data.companies.filter((c) => isPursued(c.relationship_stage));
  const openOpps = lites.filter((o) => isOpenStage(o.stage));
  const scoreboard = people
    .map((p) => {
      const mine = (companyId: string) => (companyOwner.get(companyId) ?? "") === p.id;
      const touches = data.touches.filter((t) => mine(t.company_id));
      const thisWeek = touches.filter((t) => t.occurred_on >= weekStart && t.occurred_on <= today);
      const accounts = pursued.filter((c) => (c.bd_owner_id ?? "") === p.id);
      const bids = openOpps.filter((o) => (o.bd_owner_id ?? "") === p.id);
      return {
        p,
        trend: countByWeek(touches.map((t) => t.occurred_on), weeks),
        touches: thisWeek.length,
        meetings: thisWeek.filter((t) => isMeetingActivity(t.activity_type)).length,
        quals: history.filter(
          (h) => !h.opportunity_id && h.to_stage === "quals_sent" && mine(h.company_id) && h.changed_at.slice(0, 10) >= weekStart,
        ).length,
        lastTouch: touches.reduce((m, t) => (t.occurred_on > m ? t.occurred_on : m), ""),
        accounts: accounts.length,
        acctOverdue: accounts.filter((c) => c.next_touch_date && c.next_touch_date < today).length,
        acctWeek: accounts.filter((c) => withinNextDays(c.next_touch_date, today, 7)).length,
        bids: bids.length,
        bidsOverdue: bids.filter((o) => queueBucket(o.next_follow_up_date, today) === "overdue").length,
      };
    })
    .filter((r) => r.p.id || r.accounts + r.bids + r.touches > 0);
  const teamTrend = weeks.map((_, i) => scoreboard.reduce((s, r) => s + r.trend[i], 0));
  const teamGoal = scoreboard.reduce((s, r) => s + r.p.goals.touches, 0);
  const lastTouchAll = data.touches.reduce((m, t) => (t.occurred_on > m ? t.occurred_on : m), "");
  const quietDays = lastTouchAll ? daysBetween(lastTouchAll, today) : null;

  // ------------------------------------------------------- data gaps ----
  // Open jobs with no date to plan around: bidding with no due date, or
  // submitted with no expected decision.
  const undated = data.opps.filter(
    (o) =>
      isOpenStage(o.stage) &&
      ((o.stage === "bidding" && !o.bid_due_date) ||
        ((o.stage === "submitted" || o.stage === "shortlist") && !o.expected_decision_date)),
  );

  // ------------------------------------------------------------- accounts ----
  const thisMonth = monthStart(today);
  const movesThisMonth = accountMovesInto(history, thisMonth, monthStart(today, 1));
  const movesLastMonth = accountMovesInto(history, monthStart(today, -1), thisMonth);
  const byStage = ACCOUNT_STAGES.map((s) => ({
    stage: s,
    count: data.companies.filter((c) => c.relationship_stage === s).length,
    inThis: movesThisMonth.get(s) ?? 0,
    inLast: movesLastMonth.get(s) ?? 0,
  }));
  const monthName = (iso: string) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });

  // ----------------------------------------------------------------- bids ----
  // Win rate counts jobs DECIDED in the period, whenever they were bid.
  const decided = lites.filter((o) => (o.stage === "won" || o.stage === "lost") && inYear(o.outcome_date));
  const wr = winRate(decided, latest);
  const nDecided = wr.won + wr.lost;
  const pipe = pipeline(lites, latest);
  const cycleOpps = decided.filter((o) => o.outcome_date);
  const cycle = medianCycleDays(decided, firstBidDateByOpp(data.bids));
  const losses = lossReasonMix(decided);
  const knownLosses = losses.filter((l) => l.reason !== "unknown").reduce((s, l) => s + l.count, 0);
  const unknownLossOpps = data.opps.filter(
    (o) => o.stage === "lost" && inYear(o.outcome_date) && (!o.loss_reason || o.loss_reason === "unknown"),
  );
  const maxLoss = Math.max(1, ...losses.map((l) => l.count));
  const bidsInYear = data.bids.filter((b) => inYear(b.submitted_on));

  const years = Array.from(
    new Set([
      thisYear,
      ...data.opps.map((o) => o.outcome_date?.slice(0, 4)).filter((y): y is string => !!y),
      ...data.bids.map((b) => b.submitted_on.slice(0, 4)),
    ]),
  ).sort((a, b) => b.localeCompare(a));

  // One point per job: its latest bid submitted in the period.
  const latestInYear = latestBidByOpp(bidsInYear);
  const oppById = new Map(data.opps.map((o) => [o.id, o]));
  const sizeById = new Map(lites.map((o) => [o.id, o.size_mw_dc]));
  const points: PerWattPoint[] = Array.from(latestInYear.values())
    .map((b) => {
      const mw = sizeById.get(b.opportunity_id) ?? null;
      const w = dollarsPerWatt(b.price, mw);
      return w === null || mw === null
        ? null
        : { name: oppById.get(b.opportunity_id)?.name ?? "", mw, perWatt: w, basis: b.equipment_basis, submitted: b.submitted_on };
    })
    .filter((p): p is Omit<PerWattPoint, "n"> => p !== null)
    .sort((a, b) => a.mw - b.mw || a.perWatt - b.perWatt)
    .map((p, i) => ({ ...p, n: i + 1 }));
  const unsizedOpps = Array.from(latestInYear.values())
    .filter((b) => dollarsPerWatt(b.price, sizeById.get(b.opportunity_id) ?? null) === null)
    .map((b) => oppById.get(b.opportunity_id))
    .filter((o): o is (typeof data.opps)[number] => !!o);

  const byClient = data.companies
    .map((c) => ({
      c,
      wr: winRate(
        decided.filter((o) => o.company_id === c.id),
        latest,
      ),
      bids: new Set(bidsInYear.filter((b) => oppById.get(b.opportunity_id)?.company_id === c.id).map((b) => b.opportunity_id)).size,
    }))
    .filter((r) => r.wr.won + r.wr.lost > 0 || r.bids > 0)
    .sort((a, b) => b.wr.wonDollars - a.wr.wonDollars || b.bids - a.bids);

  // Pricing and risk on the open book.
  const aging = data.opps
    .map((o) => ({ o, days: bidAgeDays(oppLite(o), latest.get(o.id), today), price: latest.get(o.id)?.price ?? null }))
    .filter((r): r is { o: (typeof data.opps)[number]; days: number; price: number | null } => r.days !== null)
    .sort((a, b) => b.days - a.days);
  const concentration = pipelineByClient(lites, latest);
  const concTop = concentration.slice(0, 5);
  const concRest = concentration.slice(5).reduce((s, c) => s + c.share, 0);
  const lossesInYear = data.opps
    .filter((o) => o.stage === "lost" && inYear(o.outcome_date))
    .map((o) => {
      const ours = latest.get(o.id)?.price ?? null;
      const theirs = o.winning_price === null ? null : Number(o.winning_price);
      return { o, ours, theirs, gap: gapToWinner(ours, theirs) };
    })
    .sort((a, b) => (b.o.outcome_date ?? "").localeCompare(a.o.outcome_date ?? ""));
  const gaps = lossesInYear.map((l) => l.gap).filter((g): g is number => g !== null);
  const avgGap = gaps.length ? gaps.reduce((s, g) => s + g, 0) / gaps.length : null;

  // ---------------------------------------------------------------- states ----
  // All time: a map of where AHC works should not empty out in January.
  const mapOpen = searchParams.map === "open";
  const states = stateRollup(lites, latest, mapOpen);
  const mapped = states.filter((r) => r.state);
  const mapValues = new Map<string, MapStateValue>(
    mapped.map((r) => {
      const v = mapOpen ? r.openDollars : r.bidDollars;
      return [
        r.state as string,
        {
          value: v,
          label: formatCompactUsd(v),
          tooltip: `${r.state}: ${r.jobs} job${r.jobs === 1 ? "" : "s"}, ${formatCompactUsd(r.bidDollars)} bid, ${formatCompactUsd(
            r.openDollars,
          )} open, ${formatCompactUsd(r.wonDollars)} won`,
          href: `/bd/pipeline?view=${mapOpen ? "open" : "all"}&state=${r.state}`,
        },
      ];
    }),
  );
  // Pins: the same jobs the shading counts, placed at their county.
  const mapJobs = data.opps.filter(
    (o) => normalizeState(o.state) && (mapOpen ? isOpenStage(o.stage) : latest.has(o.id) || isOpenStage(o.stage)),
  );
  const wholeUs = searchParams.zoom === "us";
  const usMap = buildUsMap({
    focus: wholeUs ? [] : mapped.map((r) => r.state as string),
    jobs: mapJobs.map((o) => ({ id: o.id, state: normalizeState(o.state), county: o.county })),
  });
  const jobById = new Map(data.opps.map((o) => [o.id, o]));
  const pins: MapPinInfo[] = usMap.pins.map((p) => {
    const jobs = p.jobIds.map((id) => jobById.get(id)!).filter(Boolean);
    const status = jobs.some((o) => isOpenStage(o.stage)) ? "open" : jobs.some((o) => o.stage === "won") ? "won" : "closed";
    return {
      key: p.key,
      x: p.x,
      y: p.y,
      status,
      count: jobs.length,
      tooltip: jobs
        .map((o) => `${o.name} (${o.county} Co., ${o.state}) - ${STAGE_LABEL[o.stage as BdStage] ?? o.stage}`)
        .join("\n"),
    };
  });
  // Data gaps are counted on the All bids basis whatever the map toggle shows,
  // so the list does not change length when someone flips the map.
  const onMapBasis = (o: (typeof data.opps)[number]) => latest.has(o.id) || isOpenStage(o.stage);
  const unplaced = new Set(usMap.unplaced);
  const noStateAll = data.opps.filter((o) => onMapBasis(o) && !normalizeState(o.state));
  const noCountyAll = data.opps.filter(
    (o) => onMapBasis(o) && normalizeState(o.state) && (!o.county?.trim() || unplaced.has(o.id)),
  );
  const dataGaps: { title: string; jobs: (typeof data.opps)[number][]; anchor?: string }[] = [
    { title: "Open jobs with no date to plan around", jobs: undated },
    { title: "Lost with no reason", jobs: unknownLossOpps, anchor: "outcome" },
    { title: `Bid in ${year === "all" ? "any year" : year} with no project size, so no $/W`, jobs: unsizedOpps },
    { title: "No state, so not on the map", jobs: noStateAll },
    { title: "No county, so no pin", jobs: noCountyAll },
  ].filter((g) => g.jobs.length > 0);
  const gapCount = dataGaps.reduce((n, g) => n + g.jobs.length, 0);
  const dashHref = (o: { year?: string; open?: boolean; us?: boolean; hash?: string }) => {
    const q = new URLSearchParams();
    const y = o.year ?? searchParams.year;
    if (y && y !== thisYear) q.set("year", y);
    if (o.open ?? mapOpen) q.set("map", "open");
    if (o.us ?? wholeUs) q.set("zoom", "us");
    const qs = q.toString();
    return `/bd/dashboard${qs ? `?${qs}` : ""}${o.hash ?? ""}`;
  };
  const mapHref = (open: boolean, us = wholeUs) => dashHref({ open, us, hash: "#states" });

  const smallSample = nDecided < MIN_DECIDED;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">BD dashboard</h1>
          <p className="text-sm text-muted-foreground">
            The scoreboard. The work itself is on <TextLink href="/bd">Follow-ups</TextLink>; what moved is on{" "}
            <TextLink href="/bd/weekly">Weekly</TextLink>. Every count links to the list behind it.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Results for</span>
          {[...years, "all"].map((y) => (
            <Link
              key={y}
              href={dashHref({ year: y })}
              scroll={false}
              className={cn(
                "rounded-full border px-3 py-1",
                year === y ? "border-foreground bg-foreground text-background" : "text-muted-foreground",
              )}
            >
              {y === "all" ? "All time" : y}
            </Link>
          ))}
        </div>
      </div>

      {/* ------------------------------------------------------- activity */}
      <section className="space-y-3">
        <SectionHead
          title="Activity"
          when="This week"
          sub={`${formatDate(weekStart)} to today, against each owner's weekly goal.`}
          action={<TextLink href="/bd/owners">Set goals</TextLink>}
        />
        {quietDays !== null && quietDays >= 7 && (
          <div className="rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm">
            <span className="font-semibold text-destructive">No touches logged in {quietDays} days.</span>{" "}
            The last one was {formatDate(lastTouchAll)}. Calls and emails that happen outside the platform do not
            count here.
          </div>
        )}
        <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
          <Card title="By owner">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b">
                    <th className={thClass}>Owner</th>
                    <th className={thClass}>Touches</th>
                    <th className={thClass}>{WEEKS}-week trend</th>
                    <th className={cn(thClass, "text-right")}>Meetings</th>
                    <th className={cn(thClass, "text-right")}>Quals sent</th>
                    <th className={cn(thClass, "text-right")}>Overdue</th>
                    <th className={thClass}>Last touch</th>
                  </tr>
                </thead>
                <tbody>
                  {scoreboard.map((r) => (
                    <tr key={r.p.id || "none"} className="border-b last:border-0">
                      <td className={tdClass}>{r.p.name}</td>
                      <td className={cn(tdClass, "whitespace-nowrap")}>
                        <VsGoal actual={r.touches} goal={r.p.goals.touches} />
                      </td>
                      <td className={tdClass}>
                        <Sparkline weeks={weeks} counts={r.trend} />
                      </td>
                      <td className={cn(tdClass, "text-right")}>
                        <VsGoal actual={r.meetings} goal={r.p.goals.meetings} />
                      </td>
                      <td className={cn(tdClass, "text-right")}>
                        <VsGoal actual={r.quals} goal={r.p.goals.quals} />
                      </td>
                      <td className={cn(tdClass, "text-right tabular-nums")}>
                        <CountLink n={r.acctOverdue + r.bidsOverdue} bad href={`/bd?who=${r.p.id || "none"}`} />
                      </td>
                      <td className={cn(tdClass, "whitespace-nowrap text-muted-foreground")}>
                        {r.lastTouch ? formatDate(r.lastTouch) : "Never"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              Meetings are touches logged as a meeting or site visit. Quals sent counts clients moved to
              Qualifications Sent this week. Overdue is account touches plus bid follow-ups past due; it opens that
              owner&apos;s Follow-ups.
            </p>
          </Card>
          <Card title={`Touches per week, last ${WEEKS} weeks`}>
            <WeeklyTrend weeks={weeks} counts={teamTrend} goal={teamGoal} />
          </Card>
        </div>
        <Card title={`Accounts by stage (${pursued.length} pursued of ${data.companies.length})`}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {byStage.map((s) => (
              <Link
                key={s.stage}
                href={`/bd/clients?stage=${s.stage}`}
                className="rounded-md border px-3 py-2 transition-colors hover:bg-muted/40"
              >
                <div className="truncate text-xs text-muted-foreground">{ACCOUNT_STAGE_LABEL[s.stage]}</div>
                <div className="text-xl font-semibold tabular-nums">{s.count}</div>
                <div className="text-xs text-muted-foreground tabular-nums">
                  {s.inThis ? <span className="font-medium text-foreground">+{s.inThis}</span> : "+0"} in{" "}
                  {monthName(thisMonth)}
                  {s.inLast ? `, +${s.inLast} in ${monthName(monthStart(today, -1))}` : ""}
                </div>
              </Link>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Moves count clients that entered a stage that month. Stage history starts 2026-11-02.
          </p>
        </Card>
      </section>

      {/* ------------------------------------------------------- pipeline */}
      <section className="space-y-3">
        <SectionHead title="Pipeline" when="Today" sub="What is open now and how long it has been waiting." />
        {concTop.length > 0 && concTop[0].share > CONCENTRATION_FLAG && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            <span className="font-semibold">{data.companyName.get(concTop[0].companyId)}</span> is{" "}
            {formatPct(concTop[0].share)} of the open pipeline. One decision there moves the whole book.
          </div>
        )}
        <div className="grid gap-6 lg:grid-cols-[1fr_2fr]">
          <div className="space-y-3">
            <Tile
              label="Open pipeline"
              value={formatCompactUsd(pipe.total)}
              sub={`${pipe.count} open`}
              href="/bd/pipeline?view=open"
            />
            <Tile label="Weighted pipeline" value={formatCompactUsd(pipe.weighted)} sub="value x win probability" />
            {concTop.length > 0 && (
              <details className="rounded-lg border bg-card px-4 py-3 text-sm shadow-sm">
                <summary className="cursor-pointer font-medium">Open pipeline by client</summary>
                <ul className="mt-3 space-y-2">
                  {concTop.map((c) => (
                    <li key={c.companyId} className="grid grid-cols-[minmax(0,8rem)_1fr_3rem] items-center gap-3">
                      <TextLink href={`/bd/clients/${c.companyId}`}>
                        <span className="block truncate">{data.companyName.get(c.companyId)}</span>
                      </TextLink>
                      <span
                        className="h-2 rounded-full bg-muted"
                        title={`${formatCompactUsd(c.value)}, ${c.jobs} job${c.jobs === 1 ? "" : "s"}`}
                      >
                        <span className="block h-2 rounded-full bg-foreground/70" style={{ width: `${c.share * 100}%` }} />
                      </span>
                      <span className="text-right tabular-nums">{formatPct(c.share)}</span>
                    </li>
                  ))}
                  {concRest > 0 && (
                    <li className="grid grid-cols-[minmax(0,8rem)_1fr_3rem] items-center gap-3 text-muted-foreground">
                      <span>Everyone else</span>
                      <span className="h-2 rounded-full bg-muted">
                        <span className="block h-2 rounded-full bg-foreground/40" style={{ width: `${concRest * 100}%` }} />
                      </span>
                      <span className="text-right tabular-nums">{formatPct(concRest)}</span>
                    </li>
                  )}
                </ul>
              </details>
            )}
          </div>
          <Card title="Bid aging">
            {aging.length ? (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b">
                    <th className={thClass}>Job</th>
                    <th className={cn(thClass, "text-right")}>Bid</th>
                    <th className={cn(thClass, "text-right")}>Waiting</th>
                  </tr>
                </thead>
                <tbody>
                  {aging.map(({ o, days, price }) => (
                    <tr key={o.id} className="border-b last:border-0">
                      <td className={tdClass}>
                        <TextLink href={`/bd/opportunities/${o.id}`}>{o.name}</TextLink>
                        <div className="text-xs text-muted-foreground">{data.companyName.get(o.company_id)}</div>
                      </td>
                      <td className={cn(tdClass, "text-right tabular-nums")}>{formatCompactUsd(price)}</td>
                      <td
                        className={cn(
                          tdClass,
                          "whitespace-nowrap text-right tabular-nums",
                          days >= BID_AGE_STALE_DAYS
                            ? "font-semibold text-destructive"
                            : days >= BID_AGE_WARN_DAYS && "font-medium text-amber-700 dark:text-amber-300",
                        )}
                      >
                        {days}d
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <Empty>No bids waiting on a decision.</Empty>
            )}
            <p className="mt-3 text-xs text-muted-foreground">
              Days since the latest bid on each submitted or shortlisted job. Amber at {BID_AGE_WARN_DAYS}, red at{" "}
              {BID_AGE_STALE_DAYS}: chase it, or record the outcome.
            </p>
          </Card>
        </div>
      </section>

      {/* -------------------------------------------------------- results */}
      <section className="space-y-3">
        <SectionHead
          title="Results"
          when={year === "all" ? "All time" : year}
          sub="Jobs decided in the period, whenever they were bid. No-bids, dead and retired jobs are left out of win rate."
        />
        <div className="grid gap-3 sm:grid-cols-3">
          <Tile
            label="Win rate, count"
            value={formatPct(wr.rateCount)}
            sub={`${wr.won} won of ${nDecided} decided`}
            warn={smallSample && nDecided > 0 ? `Only ${nDecided} decided - too few to read` : undefined}
            href="/bd/pipeline?view=closed"
          />
          <Tile
            label="Win rate, $"
            value={formatPct(wr.rateDollars)}
            sub={`${formatCompactUsd(wr.wonDollars)} of ${formatCompactUsd(wr.decidedDollars)}`}
            warn={smallSample && nDecided > 0 ? `n=${nDecided}` : undefined}
          />
          <Tile
            label="Bid to decision"
            value={cycle === null ? "-" : `${cycle} days`}
            sub={`median of ${cycleOpps.length} decided`}
            warn={cycleOpps.length > 0 && cycleOpps.length < MIN_DECIDED ? `n=${cycleOpps.length}` : undefined}
          />
        </div>

        <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
          <Card title="Bid $/W by project size">
            {points.length ? (
              <>
                <PerWattScatter points={points} />
                <p className="mt-3 text-xs text-muted-foreground">
                  One point per job, its latest bid. Partial means modules are owner-supplied, so compare it only with
                  other Partial bids.
                </p>
                <details className="mt-3 text-sm">
                  <summary className="cursor-pointer font-medium">Show jobs ({points.length})</summary>
                  <table className="mt-2 w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className={thClass}>#</th>
                        <th className={thClass}>Job</th>
                        <th className={cn(thClass, "text-right")}>MW DC</th>
                        <th className={cn(thClass, "text-right")}>$/W DC</th>
                        <th className={thClass}>Equipment</th>
                        <th className={thClass}>Stage</th>
                      </tr>
                    </thead>
                    <tbody>
                      {points.map((p) => {
                        const opp = data.opps.find((o) => o.name === p.name);
                        return (
                          <tr key={p.n} className="border-b last:border-0">
                            <td className={cn(tdClass, "tabular-nums text-muted-foreground")}>{p.n}</td>
                            <td className={tdClass}>
                              {opp ? <TextLink href={`/bd/opportunities/${opp.id}`}>{p.name}</TextLink> : p.name}
                            </td>
                            <td className={cn(tdClass, "text-right tabular-nums")}>{p.mw.toFixed(2)}</td>
                            <td className={cn(tdClass, "text-right tabular-nums")}>{formatPerWatt(p.perWatt)}</td>
                            <td className={tdClass}>
                              {EQUIPMENT_LABEL[p.basis as keyof typeof EQUIPMENT_LABEL] ?? p.basis}
                            </td>
                            <td className={cn(tdClass, "text-muted-foreground")}>
                              {opp ? STAGE_LABEL[opp.stage as BdStage] ?? opp.stage : "-"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </details>
              </>
            ) : (
              <Empty>No bids with a project size in this period.</Empty>
            )}
          </Card>

          <Card title="Losses">
            {wr.lost === 0 ? (
              <Empty>No losses in this period.</Empty>
            ) : (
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
                      {wr.lost} {wr.lost === 1 ? "loss" : "losses"}, {knownLosses} with a known reason. The chart shows
                      once 3 losses have one.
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
                  <ul className="space-y-2">
                    {lossesInYear.map(({ o, ours, theirs, gap }) => (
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
                          {o.winner ? `Lost to ${o.winner}` : "Winner unknown"}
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
            )}
          </Card>
        </div>

        <Card title="By client">
          {byClient.length ? (
            <div className="overflow-x-auto">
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
                  {byClient.map(({ c, wr: cw, bids }) => (
                    <tr key={c.id} className="border-b last:border-0">
                      <td className={tdClass}>
                        <TextLink href={`/bd/clients/${c.id}`}>{c.name}</TextLink>
                      </td>
                      <td className={cn(tdClass, "text-right tabular-nums")}>{bids}</td>
                      <td className={cn(tdClass, "text-right tabular-nums")}>
                        {cw.won} / {cw.lost}
                      </td>
                      <td className={cn(tdClass, "text-right tabular-nums")}>{formatPct(cw.rateCount)}</td>
                      <td className={cn(tdClass, "text-right tabular-nums")}>{formatPct(cw.rateDollars)}</td>
                      <td className={cn(tdClass, "text-right tabular-nums")}>
                        {cw.wonDollars ? formatCurrency(cw.wonDollars) : "-"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>No bids or decisions in this period.</Empty>
          )}
          <p className="mt-3 text-xs text-muted-foreground">Clients with a bid or a decision in the period.</p>
        </Card>
      </section>

      {/* --------------------------------------------------------- states */}
      <section id="states" className="scroll-mt-6 space-y-3">
        <SectionHead
          title="Where we bid"
          when="All time"
          sub={
            mapOpen
              ? "Open jobs only, shaded by open pipeline dollars."
              : "Every job that got a price or is still open, shaded by dollars bid."
          }
          action={
            <div className="flex flex-wrap gap-2">
              <div className="flex rounded-md border p-0.5 text-sm">
                {[
                  { open: false, label: "All bids" },
                  { open: true, label: "Open only" },
                ].map((o) => (
                  <Link
                    key={o.label}
                    href={mapHref(o.open)}
                    scroll={false}
                    className={cn(
                      "rounded px-3 py-1",
                      mapOpen === o.open ? "bg-foreground text-background" : "text-muted-foreground",
                    )}
                  >
                    {o.label}
                  </Link>
                ))}
              </div>
              <div className="flex rounded-md border p-0.5 text-sm">
                {[
                  { us: false, label: "Where we bid" },
                  { us: true, label: "Whole US" },
                ].map((z) => (
                  <Link
                    key={z.label}
                    href={mapHref(mapOpen, z.us)}
                    scroll={false}
                    className={cn(
                      "rounded px-3 py-1",
                      wholeUs === z.us ? "bg-foreground text-background" : "text-muted-foreground",
                    )}
                  >
                    {z.label}
                  </Link>
                ))}
              </div>
            </div>
          }
        />
        <Card>
          {mapped.length ? (
            <UsMapView
              width={usMap.width}
              height={usMap.height}
              states={usMap.states}
              values={mapValues}
              pins={pins}
              formatValue={formatCompactUsd}
            />
          ) : (
            <Empty>No jobs with a state yet.</Empty>
          )}
          {mapped.length > 0 && (
            <details className="mt-4 text-sm">
              <summary className="cursor-pointer font-medium">Show states ({mapped.length})</summary>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b">
                      <th className={thClass}>State</th>
                      <th className={cn(thClass, "text-right")}>Jobs</th>
                      <th className={cn(thClass, "text-right")}>MW DC</th>
                      <th className={cn(thClass, "text-right")}>$ bid</th>
                      <th className={cn(thClass, "text-right")}>Open $</th>
                      <th className={cn(thClass, "text-right")}>Won $</th>
                      <th className={cn(thClass, "text-right")}>Won / Lost</th>
                      <th className={cn(thClass, "text-right")}>Median $/W</th>
                    </tr>
                  </thead>
                  <tbody>
                    {states.map((r) => (
                      <tr key={r.state ?? "none"} className={cn("border-b last:border-0", !r.state && "text-muted-foreground")}>
                        <td className={tdClass}>
                          {r.state ? (
                            <TextLink href={`/bd/pipeline?view=${mapOpen ? "open" : "all"}&state=${r.state}`}>
                              {r.state}
                            </TextLink>
                          ) : (
                            "No state"
                          )}
                        </td>
                        <td className={cn(tdClass, "text-right tabular-nums")}>
                          {r.jobs}
                          {r.open > 0 && !mapOpen && <span className="text-xs text-muted-foreground"> ({r.open} open)</span>}
                        </td>
                        <td className={cn(tdClass, "text-right tabular-nums")}>{r.mw ? r.mw.toFixed(1) : "-"}</td>
                        <td className={cn(tdClass, "text-right tabular-nums")}>
                          {r.bidDollars ? formatCompactUsd(r.bidDollars) : "-"}
                        </td>
                        <td className={cn(tdClass, "text-right tabular-nums")}>
                          {r.openDollars ? formatCompactUsd(r.openDollars) : "-"}
                        </td>
                        <td className={cn(tdClass, "text-right tabular-nums")}>
                          {r.wonDollars ? formatCompactUsd(r.wonDollars) : "-"}
                        </td>
                        <td className={cn(tdClass, "text-right tabular-nums")}>
                          {r.won} / {r.lost}
                        </td>
                        <td className={cn(tdClass, "whitespace-nowrap text-right tabular-nums")}>
                          {r.perWatt === null ? (
                            "-"
                          ) : (
                            <>
                              {formatPerWatt(r.perWatt)}
                              <span className="ml-1 text-xs text-muted-foreground">
                                {EQUIPMENT_LABEL[r.perWattBasis as keyof typeof EQUIPMENT_LABEL] ?? r.perWattBasis}
                              </span>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-3 text-xs text-muted-foreground">
                Dollars use each job&apos;s latest bid. Median $/W is taken over the state&apos;s most common equipment
                basis, so Partial and full EPC prices are never mixed.
              </p>
            </details>
          )}
        </Card>
      </section>

      {/* ---------------------------------------------------- fix the data */}
      {gapCount > 0 && (
        <details className="rounded-lg border bg-muted/30 px-5 py-4 text-sm">
          <summary className="cursor-pointer font-semibold">
            Fix the data ({gapCount} {gapCount === 1 ? "gap" : "gaps"})
            <span className="ml-2 font-normal text-muted-foreground">
              Jobs missing something the numbers above need.
            </span>
          </summary>
          <div className="mt-3 space-y-3">
            {dataGaps.map((g) => (
              <div key={g.title}>
                <div className="font-medium">
                  {g.title} ({g.jobs.length})
                </div>
                <div className="mt-0.5">
                  {g.jobs.map((o, i) => (
                    <span key={o.id}>
                      {i > 0 && ", "}
                      <TextLink href={`/bd/opportunities/${o.id}${g.anchor ? `#${g.anchor}` : ""}`}>{o.name}</TextLink>
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function SectionHead({
  title,
  when,
  sub,
  action,
}: {
  title: string;
  /** The time frame every number in the section uses, shown beside the title. */
  when: string;
  sub: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 border-b pb-2">
      <div>
        <h2 className="flex items-baseline gap-2 text-lg font-semibold">
          {title}
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{when}</span>
        </h2>
        <p className="text-sm text-muted-foreground">{sub}</p>
      </div>
      {action}
    </div>
  );
}

/** "4 / 15" with the actual in red when behind the week's goal pace. */
function VsGoal({ actual, goal }: { actual: number; goal: number }) {
  if (!goal) return <span className="tabular-nums">{actual}</span>;
  const met = actual >= goal;
  return (
    <span className="tabular-nums">
      <span className={cn("font-semibold", met ? "text-foreground" : "text-destructive")}>{actual}</span>
      <span className="text-muted-foreground"> / {goal}</span>
      {met && <span className="ml-1 text-xs text-muted-foreground">met</span>}
    </span>
  );
}

function CountLink({ n, of, bad, href }: { n: number; of?: number; bad?: boolean; href: string }) {
  const body = (
    <>
      <span className={cn(bad && n > 0 && "font-semibold text-destructive")}>{n}</span>
      {of !== undefined && <span className="text-muted-foreground"> / {of}</span>}
    </>
  );
  if (!n) return <span className="text-muted-foreground">{body}</span>;
  return (
    <Link href={href} className="underline-offset-2 hover:underline">
      {body}
    </Link>
  );
}

function Tile({
  label,
  value,
  sub,
  warn,
  href,
}: {
  label: string;
  value: string;
  sub: string;
  warn?: string;
  href?: string;
}) {
  const inner = (
    <>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn("mt-1 text-2xl font-semibold tabular-nums", warn && "text-muted-foreground")}>{value}</div>
      <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>
      {warn && <div className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-300">{warn}</div>}
    </>
  );
  const cls = "block rounded-lg border bg-card p-4 shadow-sm";
  return href ? (
    <Link href={href} className={cn(cls, "transition-colors hover:bg-muted/40")}>
      {inner}
    </Link>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

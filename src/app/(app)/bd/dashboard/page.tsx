import Link from "next/link";

import {
  BID_AGE_STALE_DAYS,
  BID_AGE_WARN_DAYS,
  CONCENTRATION_FLAG,
  STAGE_LABEL,
  addDays,
  bidAgeDays,
  countByWeek,
  daysBetween,
  formatCompactUsd,
  formatPct,
  goalsFor,
  isMeetingActivity,
  isOpenStage,
  isPursued,
  lastWeekStarts,
  latestBidByOpp,
  mondayOf,
  normalizeState,
  pipeline,
  pipelineByClient,
  queueBucket,
  stateRollup,
  todayIso,
  winRate,
  type BdStage,
  type WeeklyGoals,
} from "@/lib/bd";
import { bdClient } from "@/lib/bd-db";
import { loadPipeline, oppLite } from "@/lib/bd-load";
import { formatDate } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { buildUsMap } from "@/lib/us-map";
import { cn } from "@/lib/utils";

import { Sparkline, UsMapView, type MapPinInfo, type MapStateValue } from "../_components/dashboard-charts";
import { Card, Empty, TextLink, tdClass, thClass } from "../_components/fields";

const WEEKS = 12;
/** Below this many decided jobs a win rate is noise, and the tile says so. */
const MIN_DECIDED = 5;

// A quick overview, one screen: four numbers, the owners against their goals,
// and where the work is. The work itself is on Follow-ups, the history and
// losses on Pipeline (closed views), account stages and results by client on
// Clients. Every count links to the list behind it.
export default async function BdDashboardPage() {
  const data = await loadPipeline();
  const { data: historyRows } = await bdClient(createClient())
    .from("bd_stage_history")
    .select("company_id, opportunity_id, to_stage, changed_at");
  const history = historyRows ?? [];

  const today = todayIso();
  const thisYear = today.slice(0, 4);
  const weekStart = mondayOf(today);
  const weeks = lastWeekStarts(today, WEEKS);

  const latest = latestBidByOpp(data.bids);
  const lites = data.opps.map(oppLite);
  const companyOwner = new Map(data.companies.map((c) => [c.id, c.bd_owner_id ?? ""]));

  // ------------------------------------------------------------ owners ----
  // A client's touches and stage moves count for its owner, whoever logged them.
  const people = [
    ...data.owners.map((o) => ({ id: o.id, name: o.name, goals: goalsFor(o) })),
    { id: "", name: "Unassigned", goals: { touches: 0, meetings: 0, quals: 0 } as WeeklyGoals },
  ];
  const pursued = data.companies.filter((c) => isPursued(c.relationship_stage));
  const openOpps = lites.filter((o) => isOpenStage(o.stage));
  const openJobs = data.opps.filter((o) => isOpenStage(o.stage));
  const dueJobs = openJobs.filter((o) => (o.stage === "lead" || o.stage === "bidding") && o.bid_due_date && o.bid_due_date <= addDays(today, 14)).sort((a,b) => (a.bid_due_date ?? "").localeCompare(b.bid_due_date ?? ""));
  const missingOwner = openJobs.filter((o) => !o.bd_owner_id).length;
  const missingNextStep = openJobs.filter((o) => !o.next_step?.trim()).length;
  const awaitingHandoff = data.opps.filter((o) => o.stage === "won" && !o.project_id);
  const db=bdClient(createClient());
  const [work,approvals,registers]=await Promise.all([db.from("bd_precon_tasks").select("id,due_date,status").neq("status","done"),db.from("bd_proposal_drafts").select("id,status").in("status",["review","approved"]),db.from("bd_precon_records").select("id,kind,status,due_date")]);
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
          (h) =>
            !h.opportunity_id && h.to_stage === "quals_sent" && mine(h.company_id) && h.changed_at.slice(0, 10) >= weekStart,
        ).length,
        lastTouch: touches.reduce((m, t) => (t.occurred_on > m ? t.occurred_on : m), ""),
        overdue:
          accounts.filter((c) => c.next_touch_date && c.next_touch_date < today).length +
          bids.filter((o) => queueBucket(o.next_follow_up_date, today) === "overdue").length,
        active: accounts.length + bids.length,
      };
    })
    .filter((r) => r.p.id || r.active + r.touches > 0);
  const teamTouches = scoreboard.reduce((s, r) => s + r.touches, 0);
  const teamGoal = scoreboard.reduce((s, r) => s + r.p.goals.touches, 0);
  const lastTouchAll = data.touches.reduce((m, t) => (t.occurred_on > m ? t.occurred_on : m), "");
  const quietDays = lastTouchAll ? daysBetween(lastTouchAll, today) : null;

  // ------------------------------------------------------- four numbers ----
  const pipe = pipeline(lites, latest);
  // Win rate counts jobs DECIDED this year, whenever they were bid. Earlier
  // years are on Pipeline, All closed.
  const decided = lites.filter(
    (o) => (o.stage === "won" || o.stage === "lost") && !!o.outcome_date && o.outcome_date.startsWith(thisYear),
  );
  const wr = winRate(decided, latest);
  const nDecided = wr.won + wr.lost;
  const ages = lites
    .map((o) => bidAgeDays(o, latest.get(o.id), today))
    .filter((d): d is number => d !== null);
  const stale = ages.filter((d) => d >= BID_AGE_STALE_DAYS).length;
  const aging = ages.filter((d) => d >= BID_AGE_WARN_DAYS && d < BID_AGE_STALE_DAYS).length;
  const concentration = pipelineByClient(lites, latest);
  const topClient = concentration[0] && concentration[0].share > CONCENTRATION_FLAG ? concentration[0] : null;

  // ---------------------------------------------------------------- map ----
  // Every job that got a price or is still open, all time: where the work is.
  const states = stateRollup(lites, latest, false).filter((r) => r.state);
  const mapValues = new Map<string, MapStateValue>(
    states.map((r) => [
      r.state as string,
      {
        value: r.bidDollars,
        label: formatCompactUsd(r.bidDollars),
        tooltip: `${r.state}: ${r.jobs} job${r.jobs === 1 ? "" : "s"}, ${formatCompactUsd(r.bidDollars)} bid, ${formatCompactUsd(
          r.openDollars,
        )} open, ${formatCompactUsd(r.wonDollars)} won`,
        href: `/bd/pipeline?view=all&state=${r.state}`,
      },
    ]),
  );
  const mapJobs = data.opps.filter(
    (o) => normalizeState(o.state) && (latest.has(o.id) || isOpenStage(o.stage)),
  );
  const usMap = buildUsMap({
    focus: states.map((r) => r.state as string),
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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Preconstruction command center</h1>
        <p className="text-sm text-muted-foreground">
          A quick overview. The work is on <TextLink href="/bd">Follow-ups</TextLink>; history and losses on{" "}
          <TextLink href="/bd/pipeline?view=closed">Pipeline</TextLink>.
        </p>
      </div>

      <Card title="Preconstruction priorities" action={<div className="flex gap-4 text-sm"><TextLink href="/bd/forecast">Award forecast</TextLink><TextLink href="/bd/estimating">Estimating queue</TextLink></div>}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[{label:"Bids due within 14 days / overdue",value:dueJobs.length,href:"/bd/estimating"},{label:"Open jobs without owner",value:missingOwner,href:"/bd/pipeline?view=open"},{label:"Open jobs without next step",value:missingNextStep,href:"/bd"},{label:"Won awaiting handoff",value:awaitingHandoff.length,href:"/bd/proposals"}].map((item)=><Link key={item.label} href={item.href} className="rounded-md border p-3 hover:bg-muted/50"><div className="text-xs text-muted-foreground">{item.label}</div><div className="mt-1 text-2xl font-semibold tabular-nums">{item.value}</div></Link>)}
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">{[{label:"Overdue assigned deliverables",value:work.error?"Unavailable":(work.data??[]).filter(t=>t.due_date<today).length,href:"/bd/work"},{label:"Proposals awaiting review / submission",value:approvals.error?"Unavailable":approvals.data?.length??0,href:"/bd/proposals"},{label:"Open RFIs / risks",value:registers.error?"Unavailable":(registers.data??[]).filter(r=>(r.kind==="rfi"||r.kind==="risk")&&r.status!=="closed").length,href:"/bd/pipeline"}].map(x=><Link key={x.label} href={x.href} className="rounded-md border p-3 hover:bg-muted/50"><div className="text-xs text-muted-foreground">{x.label}</div><div className="mt-1 text-xl font-semibold">{x.value}</div></Link>)}</div>
        {dueJobs.length > 0 && <div className="mt-4 divide-y">{dueJobs.slice(0, 8).map((o)=><div key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"><TextLink href={`/bd/opportunities/${o.id}`}>{o.name}</TextLink><span className={cn("tabular-nums", o.bid_due_date! < today && "text-destructive")}>{formatDate(o.bid_due_date!)}</span></div>)}</div>}
      </Card>
      {quietDays !== null && quietDays >= 7 && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm">
          <span className="font-semibold text-destructive">No touches logged in {quietDays} days.</span> The last one
          was {formatDate(lastTouchAll)}. Calls and emails that happen outside the platform do not count here.
        </div>
      )}
      {topClient && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          <span className="font-semibold">{data.companyName.get(topClient.companyId)}</span> is{" "}
          {formatPct(topClient.share)} of the open pipeline. One decision there moves the whole book.
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile
          label="Touches this week"
          value={teamGoal ? `${teamTouches} / ${teamGoal}` : String(teamTouches)}
          sub={teamGoal ? (teamTouches >= teamGoal ? "Team goal met" : `${teamGoal - teamTouches} short of the team goal`) : "No goals set"}
          tone={teamGoal && teamTouches < teamGoal ? "bad" : undefined}
          href="/bd/weekly"
        />
        <Tile
          label="Open pipeline"
          value={formatCompactUsd(pipe.total)}
          sub={`${pipe.count} open · ${formatCompactUsd(pipe.weighted)} weighted`}
          href="/bd/pipeline?view=open"
        />
        <Tile
          label={`Win rate, ${thisYear}`}
          value={nDecided ? formatPct(wr.rateCount) : "-"}
          sub={nDecided ? `${wr.won} won of ${nDecided} decided · ${formatPct(wr.rateDollars)} of dollars` : "Nothing decided yet"}
          warn={nDecided > 0 && nDecided < MIN_DECIDED ? `Only ${nDecided} decided - too few to read` : undefined}
          href="/bd/pipeline?view=closed"
        />
        <Tile
          label="Bids waiting too long"
          value={String(stale)}
          sub={`${BID_AGE_STALE_DAYS}+ days since the bid${aging ? ` · ${aging} more past ${BID_AGE_WARN_DAYS}` : ""}`}
          tone={stale > 0 ? "bad" : undefined}
          href="/bd?who=all#jobs"
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="By owner, this week">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className={thClass}>Owner</th>
                  <th className={thClass}>Touches</th>
                  <th className={thClass}>{WEEKS} weeks</th>
                  <th className={cn(thClass, "text-right")}>Meetings</th>
                  <th className={cn(thClass, "text-right")}>Quals</th>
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
                      <CountLink n={r.overdue} href={`/bd?who=${r.p.id || "none"}`} />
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
            Against each owner&apos;s weekly goal, set on <TextLink href="/bd/owners">Owners</TextLink>. Overdue is
            account touches plus bid follow-ups past due, and opens that owner&apos;s Follow-ups.
          </p>
        </Card>

        <Card title="Where the work is">
          {states.length ? (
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
          <p className="mt-3 text-xs text-muted-foreground">
            Every job that got a price or is still open, all time. Click a state for its jobs.
          </p>
        </Card>
      </div>
    </div>
  );
}

/** "4 / 15" with the actual in red when behind the week's goal. */
function VsGoal({ actual, goal }: { actual: number; goal: number }) {
  if (!goal) return <span className="tabular-nums">{actual}</span>;
  const met = actual >= goal;
  return (
    <span className="tabular-nums">
      <span className={cn("font-semibold", met ? "text-foreground" : "text-destructive")}>{actual}</span>
      <span className="text-muted-foreground"> / {goal}</span>
    </span>
  );
}

function CountLink({ n, href }: { n: number; href: string }) {
  if (!n) return <span className="text-muted-foreground">0</span>;
  return (
    <Link href={href} className="font-semibold text-destructive underline-offset-2 hover:underline">
      {n}
    </Link>
  );
}

function Tile({
  label,
  value,
  sub,
  warn,
  tone,
  href,
}: {
  label: string;
  value: string;
  sub: string;
  warn?: string;
  tone?: "bad";
  href: string;
}) {
  return (
    <Link href={href} className="block rounded-lg border bg-card p-4 shadow-sm transition-colors hover:bg-muted/40">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div
        className={cn(
          "mt-1 text-2xl font-semibold tabular-nums",
          tone === "bad" && "text-destructive",
          warn && "text-muted-foreground",
        )}
      >
        {value}
      </div>
      <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>
      {warn && <div className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-300">{warn}</div>}
    </Link>
  );
}

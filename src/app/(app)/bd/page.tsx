import Link from "next/link";

import { Button } from "@/components/ui/button";
import {
  ACCOUNT_STAGE_LABEL,
  BID_AGE_STALE_DAYS,
  BID_AGE_WARN_DAYS,
  STAGE_LABEL,
  STALE_CLIENT_DAYS,
  bidAgeDays,
  daysBetween,
  dollarsPerWatt,
  isOpenStage,
  isPursued,
  latestBidByOpp,
  needsOutcome,
  normalizeState,
  queueBucket,
  todayIso,
  type AccountStage,
  type BdStage,
} from "@/lib/bd";
import { ownerLabel, type BdOpportunity } from "@/lib/bd-db";
import { loadPipeline, oppLite, type PipelineData } from "@/lib/bd-load";
import { formatDate } from "@/lib/format";
import { can } from "@/lib/roles";
import { getEffectiveRole } from "@/lib/roles-server";
import { cn } from "@/lib/utils";
import { Card, Empty, StagePill, TextLink, tdClass, thClass } from "./_components/fields";

type Bucket = "overdue" | "today" | "week" | "later";
const BUCKET_RANK: Record<Bucket, number> = { overdue: 0, today: 1, week: 2, later: 3 };
const GROUPS: { key: Bucket; title: string; note?: string }[] = [
  { key: "overdue", title: "Overdue" },
  { key: "today", title: "Due today" },
  { key: "week", title: "Next 7 days" },
  { key: "later", title: "Coming up", note: "Bid deadlines and client decisions further out." },
];

/** One reason a job is on the list. A job can have several; it shows once. */
type Reason = {
  label: string;
  bucket: Bucket;
  /** The date the reason is about, if it has one. */
  date: string | null;
  /** Record the outcome rather than log a touch. */
  record?: boolean;
};

function bucketFor(date: string, today: string): Bucket {
  const d = daysBetween(today, date);
  if (d < 0) return "overdue";
  if (d === 0) return "today";
  if (d <= 7) return "week";
  return "later";
}

// Why each open job needs someone this week. Before 2026-12-14 these were six
// separate lists, and a bid could sit on three of them at once.
function reasonsFor(o: BdOpportunity, today: string, bidAge: number | null): Reason[] {
  const r: Reason[] = [];
  const lite = oppLite(o);
  const outcome = needsOutcome(lite, today);

  // Being priced: the bid deadline, whenever it is. No date sorts first,
  // because nobody can plan around it.
  if (o.stage === "bidding" || (o.stage === "lead" && o.bid_due_date)) {
    r.push(
      o.bid_due_date
        ? { label: "Bid due", bucket: bucketFor(o.bid_due_date, today), date: o.bid_due_date }
        : { label: "No bid date", bucket: "overdue", date: null },
    );
  }
  // The client's decision date has passed: find out who won and record it.
  // That is the one action, so the follow-up and the wait are not listed too.
  if (outcome) {
    r.push({ label: "Decision passed", bucket: "overdue", date: o.expected_decision_date, record: true });
    return r;
  }
  if (o.stage !== "lead" && o.expected_decision_date && daysBetween(today, o.expected_decision_date) <= 30) {
    r.push({ label: "Decision expected", bucket: bucketFor(o.expected_decision_date, today), date: o.expected_decision_date });
  }
  // A follow-up further out than a week is not this week's work.
  const fu = queueBucket(o.next_follow_up_date, today);
  if (fu !== "later") r.push({ label: "Follow up", bucket: fu, date: o.next_follow_up_date });
  // Waiting on the client since the bid went in. No date to hit, so red waits
  // count as overdue and amber ones as this week.
  if (bidAge !== null && bidAge >= BID_AGE_WARN_DAYS) {
    r.push({
      label: `Waiting ${bidAge}d`,
      bucket: bidAge >= BID_AGE_STALE_DAYS ? "overdue" : "week",
      date: null,
    });
  }
  return r.sort((a, b) => BUCKET_RANK[a.bucket] - BUCKET_RANK[b.bucket]);
}

export default async function FollowUpQueuePage({
  searchParams,
}: {
  searchParams: { who?: string };
}) {
  const data = await loadPipeline();
  const { effective } = await getEffectiveRole();
  // Luke and Shannon open on their own list; Phil opens on everyone's.
  const who = searchParams.who ?? (effective === "bd" ? "mine" : "all");
  const today = todayIso();
  const canTransfer = can(effective, "transferBdToProject");

  // A user with no owner row has no work of their own, not everything unassigned.
  // The dashboard links here with an owner id ("none" = unassigned).
  const ownerPick = who !== "all" && who !== "mine" ? who : null;
  const isMine = (ownerId: string | null) => {
    if (who === "all") return true;
    if (ownerPick) return ownerPick === "none" ? !ownerId : ownerId === ownerPick;
    return !!data.me && ownerId === data.me;
  };

  const latest = latestBidByOpp(data.bids);
  const open = data.opps.filter((o) => isOpenStage(o.stage) && isMine(o.bd_owner_id));

  // ---------------------------------------------------------- the jobs ----
  const jobs = open
    .map((o) => {
      const reasons = reasonsFor(o, today, bidAgeDays(oppLite(o), latest.get(o.id), today));
      const top = reasons[0];
      const dated = reasons.find((x) => x.date);
      return { o, reasons, bucket: top?.bucket ?? null, date: dated?.date ?? null, record: reasons.some((x) => x.record) };
    })
    .filter((j): j is typeof j & { bucket: Bucket } => j.bucket !== null)
    // Undated first within a group (nobody can plan around them), then by date.
    .sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""));
  const notThisWeek = open.length - jobs.length;

  // ------------------------------------------------- relationship work ----
  const myCompanies = data.companies.filter((c) => isPursued(c.relationship_stage) && isMine(c.bd_owner_id));
  // Accounts due within the week, most overdue first. A client whose owner is
  // already chasing an open bid there is worked from the job list; listing it
  // twice is noise.
  const accountsDue = myCompanies
    .filter((c) => !data.opps.some((o) => o.company_id === c.id && isOpenStage(o.stage) && o.bd_owner_id === c.bd_owner_id))
    .filter((c) => c.next_touch_date && daysBetween(today, c.next_touch_date) <= 7)
    .sort((a, b) => (a.next_touch_date ?? "").localeCompare(b.next_touch_date ?? ""));

  // ------------------------------------------ closed, still owing a step ----
  // Won with no project yet, and lost in the last year with no reason. Past a
  // year the client will not remember why, so it stops asking.
  const yearAgo = new Date(Date.parse(`${today}T00:00:00Z`) - 365 * 86_400_000).toISOString().slice(0, 10);
  const closedSteps = data.opps
    .filter((o) => isMine(o.bd_owner_id))
    .flatMap((o) => {
      if (o.stage === "won" && !o.project_id)
        return [
          {
            o,
            what: "Set up the project",
            action: canTransfer ? "Set up project" : "Open",
            href: canTransfer ? `/bd/opportunities/${o.id}/transfer` : `/bd/opportunities/${o.id}`,
          },
        ];
      if (o.stage === "lost" && (!o.loss_reason || o.loss_reason === "unknown") && (o.outcome_date ?? "") >= yearAgo)
        return [{ o, what: "Ask the client why", action: "Record reason", href: `/bd/opportunities/${o.id}#outcome` }];
      return [];
    })
    .sort((a, b) => (b.o.outcome_date ?? "").localeCompare(a.o.outcome_date ?? ""));

  // --------------------------------------------------------- data gaps ----
  // Jobs missing something the dashboard and pipeline numbers need. Only jobs
  // that got a price or are still open: a dead lead with no county is no gap.
  const counted = data.opps.filter((o) => isMine(o.bd_owner_id) && (latest.has(o.id) || isOpenStage(o.stage)));
  const dataGaps = [
    {
      title: "Bid with no project size, so no $/W",
      jobs: counted.filter((o) => latest.has(o.id) && dollarsPerWatt(latest.get(o.id)!.price, oppLite(o).size_mw_dc) === null),
    },
    { title: "No state, so not on the map", jobs: counted.filter((o) => !normalizeState(o.state)) },
    { title: "No county, so no pin on the map", jobs: counted.filter((o) => normalizeState(o.state) && !o.county?.trim()) },
  ].filter((g) => g.jobs.length > 0);
  const gapCount = dataGaps.reduce((n, g) => n + g.jobs.length, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">My Work</h1>
          <p className="mt-2 text-sm"><TextLink href="/bd/work?who=mine">Preconstruction work queue</TextLink></p>
          <p className="text-sm text-muted-foreground">
            Every job that needs someone, once, most urgent first. Work it top to bottom.
            {ownerPick && (
              <span className="ml-1 font-medium text-foreground">
                Showing {ownerPick === "none" ? "unassigned" : data.ownerName.get(ownerPick) ?? "one owner"}&apos;s list.
              </span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-md border p-0.5 text-sm">
            {[
              { v: "mine", label: "Mine" },
              { v: "all", label: "Everyone" },
            ].map((o) => (
              <Link
                key={o.v}
                href={`/bd?who=${o.v}`}
                className={cn("rounded px-3 py-1", who === o.v ? "bg-foreground text-background" : "text-muted-foreground")}
              >
                {o.label}
              </Link>
            ))}
          </div>
          <Button asChild size="sm">
            <Link href="/bd/opportunities/new">New opportunity</Link>
          </Button>
        </div>
      </div>

      <Card id="jobs" title={`Jobs (${jobs.length})`}>
        {jobs.length ? (
          <div className="space-y-5">
            {GROUPS.map((g) => {
              const rows = jobs.filter((j) => j.bucket === g.key);
              if (!rows.length) return null;
              return (
                <div key={g.key}>
                  <div className="mb-1 flex items-baseline gap-2">
                    <h3
                      className={cn(
                        "text-xs font-semibold uppercase tracking-wide",
                        g.key === "overdue" ? "text-destructive" : "text-muted-foreground",
                      )}
                    >
                      {g.title} ({rows.length})
                    </h3>
                    {g.note && <span className="text-xs text-muted-foreground">{g.note}</span>}
                  </div>
                  <JobTable rows={rows} data={data} today={today} />
                </div>
              );
            })}
          </div>
        ) : (
          <Empty>Nothing needs anyone this week.</Empty>
        )}
        {notThisWeek > 0 && (
          <p className="mt-4 text-sm text-muted-foreground">
            {notThisWeek} more open {notThisWeek === 1 ? "job has" : "jobs have"} nothing due this week.{" "}
            <TextLink href="/bd/pipeline">See the pipeline</TextLink>.
          </p>
        )}
      </Card>

      <Card title={`Accounts to touch (${accountsDue.length})`}>
        <p className="mb-3 text-sm text-muted-foreground">
          Relationship follow-ups due this week or late. Last touch turns red at {STALE_CLIENT_DAYS}+ days or Never.
        </p>
        {accountsDue.length ? (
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
                  <th className={thClass} />
                </tr>
              </thead>
              <tbody>
                {accountsDue.map((c) => {
                  const late = daysBetween(c.next_touch_date!, today);
                  const last = data.lastTouchByCompany.get(c.id) ?? null;
                  const cold = !last || daysBetween(last, today) >= STALE_CLIENT_DAYS;
                  return (
                    <tr key={c.id} className="border-b last:border-0">
                      <td className={tdClass}>
                        <TextLink href={`/bd/clients/${c.id}`}>{c.name}</TextLink>
                      </td>
                      <td className={cn(tdClass, "whitespace-nowrap")}>
                        {ACCOUNT_STAGE_LABEL[c.relationship_stage as AccountStage] ?? c.relationship_stage}
                      </td>
                      <td className={cn(tdClass, "max-w-xs")}>{c.next_step ?? "-"}</td>
                      <td className={cn(tdClass, "whitespace-nowrap", late > 0 && "font-medium text-destructive")}>
                        {formatDate(c.next_touch_date)}
                        {late > 0 && <span className="ml-1 text-xs">({late}d late)</span>}
                      </td>
                      <td className={cn(tdClass, "whitespace-nowrap", cold && "font-medium text-destructive")}>
                        {last ? formatDate(last) : "Never"}
                      </td>
                      <td className={tdClass}>{ownerLabel(c.bd_owner_id, data.ownerName)}</td>
                      <td className={cn(tdClass, "text-right")}>
                        <Button asChild size="sm" variant="outline">
                          <Link href={`/bd/clients/${c.id}#log`}>Log touch</Link>
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>No account touches due this week.</Empty>
        )}
      </Card>

      {closedSteps.length > 0 && (
        <Card title={`Closed jobs still owing a step (${closedSteps.length})`}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className={thClass}>Opportunity</th>
                  <th className={thClass}>Client</th>
                  <th className={thClass}>What</th>
                  <th className={thClass}>Decided</th>
                  <th className={thClass}>Owner</th>
                  <th className={thClass} />
                </tr>
              </thead>
              <tbody>
                {closedSteps.map(({ o, what, action, href }) => (
                  <tr key={o.id} className="border-b last:border-0">
                    <td className={tdClass}>
                      <TextLink href={`/bd/opportunities/${o.id}`}>{o.name}</TextLink>
                    </td>
                    <td className={tdClass}>{data.companyName.get(o.company_id) ?? "-"}</td>
                    <td className={tdClass}>
                      <StagePill stage={o.stage} label={what} />
                    </td>
                    <td className={cn(tdClass, "whitespace-nowrap")}>{formatDate(o.outcome_date)}</td>
                    <td className={tdClass}>{ownerLabel(o.bd_owner_id, data.ownerName)}</td>
                    <td className={cn(tdClass, "text-right")}>
                      <Button asChild size="sm" variant="outline">
                        <Link href={href}>{action}</Link>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {gapCount > 0 && (
        <details className="rounded-lg border bg-muted/30 px-5 py-4 text-sm">
          <summary className="cursor-pointer font-semibold">
            Fix the data ({gapCount})
            <span className="ml-2 font-normal text-muted-foreground">Jobs missing something the numbers need.</span>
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
                      <TextLink href={`/bd/opportunities/${o.id}`}>{o.name}</TextLink>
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

const REASON_TONE: Record<Bucket, string> = {
  overdue: "bg-destructive/10 text-destructive",
  today: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  week: "bg-muted text-foreground",
  later: "bg-muted text-muted-foreground",
};

function JobTable({
  rows,
  data,
  today,
}: {
  rows: { o: BdOpportunity; reasons: Reason[]; date: string | null; record: boolean }[];
  data: PipelineData;
  today: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b">
            <th className={thClass}>Opportunity</th>
            <th className={thClass}>Client</th>
            <th className={thClass}>Stage</th>
            <th className={thClass}>Why</th>
            <th className={thClass}>Next step</th>
            <th className={thClass}>Date</th>
            <th className={thClass}>Last touch</th>
            <th className={thClass}>Owner</th>
            <th className={thClass} />
          </tr>
        </thead>
        <tbody>
          {rows.map(({ o, reasons, date, record }) => {
            const d = date ? daysBetween(today, date) : null;
            return (
              <tr key={o.id} className="border-b last:border-0">
                <td className={tdClass}>
                  <TextLink href={`/bd/opportunities/${o.id}`}>{o.name}</TextLink>
                </td>
                <td className={tdClass}>{data.companyName.get(o.company_id) ?? "-"}</td>
                <td className={tdClass}>
                  <StagePill stage={o.stage} label={STAGE_LABEL[o.stage as BdStage] ?? o.stage} />
                  {(o.stage === "submitted" || o.stage === "shortlist") && !o.expected_decision_date && (
                    <div className="mt-1 text-xs text-muted-foreground">No decision date</div>
                  )}
                </td>
                <td className={tdClass}>
                  <div className="flex flex-wrap gap-1">
                    {reasons.map((x) => (
                      <span
                        key={x.label}
                        className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium", REASON_TONE[x.bucket])}
                      >
                        {x.label}
                      </span>
                    ))}
                  </div>
                </td>
                <td className={cn(tdClass, "max-w-xs", !o.next_step && "text-muted-foreground")}>{o.next_step ?? "-"}</td>
                <td className={cn(tdClass, "whitespace-nowrap", d !== null && d < 0 && "font-medium text-destructive")}>
                  {date ? formatDate(date) : "-"}
                  {d !== null && d < 0 && <span className="ml-1 text-xs">({-d}d late)</span>}
                  {d !== null && d > 0 && <span className="ml-1 text-xs text-muted-foreground">(in {d}d)</span>}
                </td>
                <td className={cn(tdClass, "whitespace-nowrap")}>{formatDate(data.lastTouchByOpp.get(o.id) ?? null)}</td>
                <td className={tdClass}>{ownerLabel(o.bd_owner_id, data.ownerName)}</td>
                <td className={cn(tdClass, "text-right")}>
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/bd/opportunities/${o.id}#${record ? "outcome" : "log"}`}>
                      {record ? "Record" : "Log touch"}
                    </Link>
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

import Link from "next/link";

import { Button } from "@/components/ui/button";
import {
  ACCOUNT_STAGE_LABEL,
  BID_AGE_STALE_DAYS,
  BID_AGE_WARN_DAYS,
  bidAgeDays,
  dollarsPerWatt,
  formatCompactUsd,
  latestBidByOpp,
  normalizeState,
  STAGE_LABEL,
  STALE_CLIENT_DAYS,
  daysBetween,
  isOpenStage,
  isPursued,
  needsOutcome,
  queueBucket,
  withinNextDays,
  todayIso,
  type AccountStage,
  type BdStage,
  type QueueBucket,
} from "@/lib/bd";
import { ownerLabel, type BdOpportunity } from "@/lib/bd-db";
import { loadPipeline, oppLite, type PipelineData } from "@/lib/bd-load";
import { formatDate } from "@/lib/format";
import { can } from "@/lib/roles";
import { getEffectiveRole } from "@/lib/roles-server";
import { cn } from "@/lib/utils";
import { Card, Empty, StagePill, TextLink, tdClass, thClass } from "./_components/fields";

const BUCKETS: { key: QueueBucket; title: string }[] = [
  { key: "overdue", title: "Overdue" },
  { key: "today", title: "Due today" },
  { key: "week", title: "Next 7 days" },
];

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

  const open = data.opps.filter((o) => isOpenStage(o.stage) && isMine(o.bd_owner_id));
  // Lead or Bidding: no price in yet. A bid with no date sorts first, because
  // nobody can plan around it.
  const bidsDue = open
    .filter((o) => o.stage === "bidding" || (o.stage === "lead" && o.bid_due_date))
    .sort((a, b) => (a.bid_due_date ?? "").localeCompare(b.bid_due_date ?? ""));
  const outcomeDue = open.filter((o) => needsOutcome(oppLite(o), today));
  const outcomeIds = new Set(outcomeDue.map((o) => o.id));
  const byBucket = new Map<QueueBucket, BdOpportunity[]>();
  for (const o of open) {
    if (outcomeIds.has(o.id)) continue;
    const b = queueBucket(o.next_follow_up_date, today);
    byBucket.set(b, [...(byBucket.get(b) ?? []), o]);
  }
  byBucket.forEach((list) =>
    list.sort((a, b) => (a.next_follow_up_date ?? "").localeCompare(b.next_follow_up_date ?? "")),
  );
  const laterCount = byBucket.get("later")?.length ?? 0;
  // The client says it decides within the month: chase it before the date, not
  // after. Past dates are already on "Record the outcome".
  const decisionsSoon = open
    .filter((o) => o.stage !== "lead" && withinNextDays(o.expected_decision_date, today, 30))
    .sort((a, b) => (a.expected_decision_date ?? "").localeCompare(b.expected_decision_date ?? ""));
  // Won, and nobody has made it a project yet.
  const wonNoProject = data.opps
    .filter((o) => o.stage === "won" && !o.project_id && isMine(o.bd_owner_id))
    .sort((a, b) => (b.outcome_date ?? "").localeCompare(a.outcome_date ?? ""));
  // Lost in the last year with no reason recorded. Past a year the client will
  // not remember, so it stops asking.
  // Submitted or shortlisted and waiting past the amber line since the bid went
  // in. A job whose decision date has already passed is on Record the outcome.
  const latest = latestBidByOpp(data.bids);
  const waiting = open
    .filter((o) => !outcomeIds.has(o.id))
    .map((o) => ({ o, days: bidAgeDays(oppLite(o), latest.get(o.id), today), price: latest.get(o.id)?.price ?? null }))
    .filter((r): r is { o: BdOpportunity; days: number; price: number | null } => r.days !== null && r.days >= BID_AGE_WARN_DAYS)
    .sort((a, b) => b.days - a.days);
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
  const yearAgo = new Date(Date.parse(`${today}T00:00:00Z`) - 365 * 86_400_000).toISOString().slice(0, 10);
  const askWhy = data.opps
    .filter(
      (o) =>
        o.stage === "lost" &&
        isMine(o.bd_owner_id) &&
        (!o.loss_reason || o.loss_reason === "unknown") &&
        (o.outcome_date ?? "") >= yearAgo,
    )
    .sort((a, b) => (b.outcome_date ?? "").localeCompare(a.outcome_date ?? ""));

  const myCompanies = data.companies.filter(
    (c) => isPursued(c.relationship_stage) && isMine(c.bd_owner_id),
  );
  // Accounts due within the week, most overdue first. Bid follow-ups above,
  // relationship touches here - the weekly tracker, worked from the platform.
  // A client whose owner is already chasing an open bid there is worked from
  // the bid list above; listing it twice is noise.
  const accountsDue = myCompanies
    .filter((c) => !data.opps.some((o) => o.company_id === c.id && isOpenStage(o.stage) && o.bd_owner_id === c.bd_owner_id))
    .filter((c) => c.next_touch_date && daysBetween(today, c.next_touch_date) <= 7)
    .sort((a, b) => (a.next_touch_date ?? "").localeCompare(b.next_touch_date ?? ""));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Follow-ups</h1>
          <p className="text-sm text-muted-foreground">
            Every open bid has a next follow-up date. Work this list top to bottom.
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
                className={cn(
                  "rounded px-3 py-1",
                  who === o.v ? "bg-foreground text-background" : "text-muted-foreground",
                )}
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

      <Card title={`Bid deadlines (${bidsDue.length})`}>
        {bidsDue.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className={thClass}>Opportunity</th>
                  <th className={thClass}>Client</th>
                  <th className={thClass}>Stage</th>
                  <th className={thClass}>Bid due</th>
                  <th className={thClass}>Owner</th>
                </tr>
              </thead>
              <tbody>
                {bidsDue.map((o) => {
                  const left = o.bid_due_date ? daysBetween(today, o.bid_due_date) : null;
                  return (
                    <tr key={o.id} className="border-b last:border-0">
                      <td className={tdClass}>
                        <TextLink href={`/bd/opportunities/${o.id}`}>{o.name}</TextLink>
                      </td>
                      <td className={tdClass}>{data.companyName.get(o.company_id) ?? "-"}</td>
                      <td className={tdClass}>
                        <StagePill stage={o.stage} label={STAGE_LABEL[o.stage as BdStage] ?? o.stage} />
                      </td>
                      <td
                        className={cn(
                          tdClass,
                          "whitespace-nowrap",
                          (left === null || left <= 3) && "font-medium text-destructive",
                        )}
                      >
                        {o.bid_due_date ? formatDate(o.bid_due_date) : "No date set"}
                        {left !== null && left < 0 && <span className="ml-1 text-xs">({-left}d late)</span>}
                        {left !== null && left >= 0 && <span className="ml-1 text-xs">({left}d left)</span>}
                      </td>
                      <td className={tdClass}>{ownerLabel(o.bd_owner_id, data.ownerName)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>No bids being priced.</Empty>
        )}
      </Card>

      {outcomeDue.length > 0 && (
        <Card title={`Record the outcome (${outcomeDue.length})`}>
          <p className="mb-3 text-sm text-muted-foreground">
            The client&apos;s decision date has passed. Find out who won and record it.
          </p>
          <QueueTable rows={outcomeDue} data={data} today={today} kind="outcome" />
        </Card>
      )}

      {waiting.length > 0 && (
        <Card id="waiting" title={`Waiting on a decision (${waiting.length})`}>
          <p className="mb-3 text-sm text-muted-foreground">
            Days since the latest bid. Amber at {BID_AGE_WARN_DAYS}, red at {BID_AGE_STALE_DAYS}: chase it, or record
            the outcome.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className={thClass}>Opportunity</th>
                  <th className={thClass}>Client</th>
                  <th className={cn(thClass, "text-right")}>Bid</th>
                  <th className={cn(thClass, "text-right")}>Waiting</th>
                  <th className={thClass}>Owner</th>
                  <th className={thClass} />
                </tr>
              </thead>
              <tbody>
                {waiting.map(({ o, days, price }) => (
                  <tr key={o.id} className="border-b last:border-0">
                    <td className={tdClass}>
                      <TextLink href={`/bd/opportunities/${o.id}`}>{o.name}</TextLink>
                    </td>
                    <td className={tdClass}>{data.companyName.get(o.company_id) ?? "-"}</td>
                    <td className={cn(tdClass, "text-right tabular-nums")}>{formatCompactUsd(price)}</td>
                    <td
                      className={cn(
                        tdClass,
                        "whitespace-nowrap text-right tabular-nums",
                        days >= BID_AGE_STALE_DAYS
                          ? "font-semibold text-destructive"
                          : "font-medium text-amber-700 dark:text-amber-300",
                      )}
                    >
                      {days}d
                    </td>
                    <td className={tdClass}>{ownerLabel(o.bd_owner_id, data.ownerName)}</td>
                    <td className={cn(tdClass, "text-right")}>
                      <Button asChild size="sm" variant="outline">
                        <Link href={`/bd/opportunities/${o.id}#log`}>Log touch</Link>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {decisionsSoon.length > 0 && (
        <Card title={`Decisions expected, next 30 days (${decisionsSoon.length})`}>
          <p className="mb-3 text-sm text-muted-foreground">
            The client expects to decide soon. A touch before the date is worth more than one after.
          </p>
          <QueueTable rows={decisionsSoon} data={data} today={today} kind="decision" />
        </Card>
      )}

      {wonNoProject.length > 0 && (
        <Card title={`Won, set up the project (${wonNoProject.length})`}>
          <ClosedTable
            rows={wonNoProject}
            data={data}
            dateLabel="Won"
            action={canTransfer ? "Set up project" : "Open"}
            href={(id) => (canTransfer ? `/bd/opportunities/${id}/transfer` : `/bd/opportunities/${id}`)}
          />
        </Card>
      )}

      {askWhy.length > 0 && (
        <Card title={`Ask the client why (${askWhy.length})`}>
          <p className="mb-3 text-sm text-muted-foreground">
            Lost in the last year with no reason recorded. Win rate and the loss mix on the dashboard only learn from
            losses that have one.
          </p>
          <ClosedTable rows={askWhy} data={data} dateLabel="Lost" action="Record reason" href={(id) => `/bd/opportunities/${id}#outcome`} />
        </Card>
      )}

      {BUCKETS.map(({ key, title }) => {
        const rows = byBucket.get(key) ?? [];
        return (
          <Card key={key} title={`${title} (${rows.length})`}>
            {rows.length ? (
              <QueueTable rows={rows} data={data} today={today} kind="follow_up" />
            ) : (
              <Empty>Nothing here.</Empty>
            )}
          </Card>
        );
      })}

      {laterCount > 0 && (
        <p className="text-sm text-muted-foreground">
          {laterCount} more open {laterCount === 1 ? "opportunity is" : "opportunities are"} scheduled
          past next week. <TextLink href="/bd/pipeline">See the pipeline</TextLink>.
        </p>
      )}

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

const QUEUE_KIND = {
  follow_up: { field: "next_follow_up_date", label: "Follow up", anchor: "log", action: "Log touch" },
  outcome: { field: "expected_decision_date", label: "Decision was", anchor: "outcome", action: "Record" },
  decision: { field: "expected_decision_date", label: "Decision expected", anchor: "log", action: "Log touch" },
} as const;

function QueueTable({
  rows,
  data,
  today,
  kind,
}: {
  rows: BdOpportunity[];
  data: PipelineData;
  today: string;
  kind: keyof typeof QUEUE_KIND;
}) {
  const k = QUEUE_KIND[kind];
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b">
            <th className={thClass}>Opportunity</th>
            <th className={thClass}>Client</th>
            <th className={thClass}>Stage</th>
            <th className={thClass}>{k.label}</th>
            <th className={thClass}>Last touch</th>
            <th className={thClass}>Owner</th>
            <th className={thClass} />
          </tr>
        </thead>
        <tbody>
          {rows.map((o) => {
            const date = o[k.field];
            const late = date ? daysBetween(date, today) : 0;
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
                <td className={cn(tdClass, "whitespace-nowrap", late > 0 && "font-medium text-destructive")}>
                  {formatDate(date)}
                  {late > 0 && <span className="ml-1 text-xs">({late}d late)</span>}
                  {late < 0 && <span className="ml-1 text-xs text-muted-foreground">(in {-late}d)</span>}
                </td>
                <td className={cn(tdClass, "whitespace-nowrap")}>
                  {formatDate(data.lastTouchByOpp.get(o.id) ?? null)}
                </td>
                <td className={tdClass}>{ownerLabel(o.bd_owner_id, data.ownerName)}</td>
                <td className={cn(tdClass, "text-right")}>
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/bd/opportunities/${o.id}#${k.anchor}`}>{k.action}</Link>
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

/** Jobs that are decided but still owe the team a step. */
function ClosedTable({
  rows,
  data,
  dateLabel,
  action,
  href,
}: {
  rows: BdOpportunity[];
  data: PipelineData;
  dateLabel: string;
  action: string;
  href: (id: string) => string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b">
            <th className={thClass}>Opportunity</th>
            <th className={thClass}>Client</th>
            <th className={thClass}>{dateLabel}</th>
            <th className={thClass}>Owner</th>
            <th className={thClass} />
          </tr>
        </thead>
        <tbody>
          {rows.map((o) => (
            <tr key={o.id} className="border-b last:border-0">
              <td className={tdClass}>
                <TextLink href={`/bd/opportunities/${o.id}`}>{o.name}</TextLink>
              </td>
              <td className={tdClass}>{data.companyName.get(o.company_id) ?? "-"}</td>
              <td className={cn(tdClass, "whitespace-nowrap")}>{formatDate(o.outcome_date)}</td>
              <td className={tdClass}>{ownerLabel(o.bd_owner_id, data.ownerName)}</td>
              <td className={cn(tdClass, "text-right")}>
                <Button asChild size="sm" variant="outline">
                  <Link href={href(o.id)}>{action}</Link>
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

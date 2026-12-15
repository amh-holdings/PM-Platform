// The project dashboard, in three parts:
//
//   1. Headline   - one row of numbers, one tile style.
//   2. Attention  - only what is wrong, as a list of sentences with a link each.
//                   A zero is not news, so it is not drawn.
//   3. Cash flow and Schedule.
//
// The month-by-month working behind the cash flow is its own page
// (cash-flow/page.tsx); everything else has a page of its own already.
//
// Every figure comes from dashboard-data.ts, worked out once. Colour means a
// problem: red needs action, amber needs a look, everything else is neutral.

import Link from "next/link";
import { AlertTriangle, ChevronRight, CircleAlert, Info } from "lucide-react";

import { cn } from "@/lib/utils";
import { formatCurrency, formatDate, formatMoneyShort } from "@/lib/format";

import { DashboardCashflowChart, type CashflowDatum } from "./dashboard-cashflow-chart";
import { DPR_STALE_DAYS, RFI_LOOKAHEAD_DAYS, type DashboardData } from "./dashboard-data";

type Tone = "bad" | "warn" | "neutral";

const TONE_TEXT: Record<Tone, string> = {
  bad: "text-destructive",
  warn: "text-amber-600",
  neutral: "",
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function Card({
  title,
  sub,
  href,
  hrefLabel,
  className,
  children,
}: {
  title: string;
  sub?: string;
  href?: string;
  hrefLabel?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={cn("rounded-lg border bg-card p-5 shadow-sm", className)}>
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          {sub && <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>}
        </div>
        {href && (
          <Link
            href={href}
            className="shrink-0 text-xs text-muted-foreground hover:text-foreground"
          >
            {hrefLabel ?? "Open"} &rarr;
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

// ============================================================ 1. Headline

type Stat = { label: string; value: string; sub: string; tone?: Tone; exact?: string };

export function DashboardHeadline({ data }: { data: DashboardData }) {
  const { schedule: s, field: f, money: m, costs: c } = data;
  const gap = s.actualPct - s.plannedPct;
  const progress: Stat = {
    label: "Progress",
    value: s.hasData ? `${s.actualPct.toFixed(0)}%` : "-",
    sub: s.hasData
      ? `Plan ${s.plannedPct.toFixed(0)}%${Math.abs(gap) >= 1 ? ` · ${Math.abs(gap).toFixed(0)} pts ${gap < 0 ? "behind" : "ahead"}` : " · on plan"}`
      : "No dated tasks yet",
    tone: !s.hasData ? "neutral" : gap < -15 ? "bad" : gap < -5 ? "warn" : "neutral",
  };

  const stats: Stat[] = [progress];
  if (m) {
    stats.push(
      {
        label: "Billed to date",
        value: formatMoneyShort(m.billed),
        exact: formatCurrency(m.billed),
        sub: `${m.billedPct.toFixed(0)}% of ${formatMoneyShort(m.contractValue)} contract`,
      },
      {
        label: "Cash today",
        value: formatMoneyShort(m.cashToday),
        exact: formatCurrency(m.cashToday),
        sub: "Received less paid",
        tone: m.cashToday < 0 ? "bad" : "neutral",
      },
      {
        label: "Low point ahead",
        value: m.lowPoint ? formatMoneyShort(m.lowPoint.value) : "-",
        exact: m.lowPoint ? formatCurrency(m.lowPoint.value) : undefined,
        sub: !m.lowPoint
          ? "Nothing projected"
          : m.lowPoint.value < 0
            ? `${m.lowPoint.label} · funding needed`
            : `${m.lowPoint.label} · never negative`,
        tone: m.lowPoint && m.lowPoint.value < 0 ? "bad" : "neutral",
      },
    );
  }
  if (m && c) {
    stats.push(
      {
        label: "Margin at completion",
        value: formatMoneyShort(c.margin),
        exact: formatCurrency(c.margin),
        sub:
          m.contractValue > 0
            ? `${((c.margin / m.contractValue) * 100).toFixed(1)}% of contract`
            : "No contract set",
        tone: c.margin < 0 ? "bad" : "neutral",
      },
      {
        label: "Cost to date",
        value: formatMoneyShort(c.costToDate),
        exact: formatCurrency(c.costToDate),
        sub:
          c.budget > 0
            ? `${((c.costToDate / c.budget) * 100).toFixed(0)}% of ${formatMoneyShort(c.budget)} budget`
            : "No budget set",
      },
    );
  }
  if (!m) {
    // Construction Manager: the field picture in place of the money.
    stats.push(
      {
        label: "Last field report",
        value: f.daysSinceDpr == null ? "None" : f.daysSinceDpr === 0 ? "Today" : `${f.daysSinceDpr}d ago`,
        sub: f.lastDprDate ? formatDate(f.lastDprDate) : "None filed yet",
        tone: f.daysSinceDpr != null && f.daysSinceDpr > DPR_STALE_DAYS ? "warn" : "neutral",
      },
      {
        label: "Open RFIs",
        value: String(f.openRfis),
        sub: f.blockingRfis > 0 ? `${f.blockingRfis} needed in ${RFI_LOOKAHEAD_DAYS}d` : "None needed soon",
        tone: f.blockingRfis > 0 ? "bad" : "neutral",
      },
      {
        label: "Pending submittals",
        value: String(f.pendingSubmittals),
        sub: "Awaiting owner or EOR",
      },
      {
        label: "Safety, 30 days",
        value: String(f.safetyIncidents + f.nearMisses),
        sub: `${plural(f.safetyIncidents, "incident")}, ${plural(f.nearMisses, "near miss", "near misses")}`,
        tone: f.safetyIncidents > 0 ? "bad" : f.nearMisses > 0 ? "warn" : "neutral",
      },
    );
  }

  return (
    <div
      className={cn(
        "grid gap-px overflow-hidden rounded-lg border bg-border shadow-sm",
        "grid-cols-2 md:grid-cols-3",
        stats.length >= 6 ? "xl:grid-cols-6" : "xl:grid-cols-5",
      )}
    >
      {stats.map((st) => (
        <div key={st.label} className="bg-card px-4 py-3" title={st.exact}>
          <div className="text-xs text-muted-foreground">{st.label}</div>
          <div className={cn("mt-1 text-2xl font-semibold tabular-nums tracking-tight", TONE_TEXT[st.tone ?? "neutral"])}>
            {st.value}
          </div>
          <div className="mt-0.5 truncate text-xs text-muted-foreground">{st.sub}</div>
        </div>
      ))}
    </div>
  );
}

// ============================================================ 2. Attention

type Item = { tone: Tone | "info"; text: string; detail?: string; href: string };

export function DashboardAttention({ data, projectId }: { data: DashboardData; projectId: string }) {
  const { schedule: s, field: f, money: m, costs: c, nav, subs } = data;
  const base = `/projects/${projectId}`;
  const items: Item[] = [];

  // Money first: these are the ones that cost something if missed.
  if (m?.lowPoint && m.lowPoint.value < 0) {
    items.push({
      tone: "bad",
      text: `Cash goes to ${formatMoneyShort(m.lowPoint.value)} in ${m.lowPoint.label}`,
      detail: "Funding needed before then",
      href: `${base}/billing`,
    });
  }
  if (m && m.sovDrift !== 0) {
    items.push({
      tone: "bad",
      text: `SOV is ${m.sovDrift > 0 ? "over" : "under"} the contract by ${formatMoneyShort(Math.abs(m.sovDrift))}`,
      detail: `SOV ${formatCurrency(m.sovTotal)} against ${formatCurrency(m.contractValue)}`,
      href: `${base}/billing`,
    });
  }
  if (c) {
    const over = c.codes.filter((x) => x.variance > 0).sort((a, b) => b.variance - a.variance);
    if (over.length > 0) {
      items.push({
        tone: "bad",
        text: `${plural(over.length, "cost code")} over budget`,
        detail: `Largest: ${over[0].code} ${over[0].name}, +${formatMoneyShort(over[0].variance)}`,
        href: `${base}/costs`,
      });
    }
  }
  if (nav["sub-billing"]) {
    items.push({
      tone: "warn",
      text: `${plural(nav["sub-billing"], "sub bill")} to verify`,
      href: `${base}/sub-billing`,
    });
  }
  if (nav["pay-apps"]) {
    items.push({
      tone: "warn",
      text: `${plural(nav["pay-apps"], "pay app")} submitted to the owner, not yet approved`,
      href: `${base}/pay-apps`,
    });
  }
  if (nav["change-orders"]) {
    items.push({
      tone: "warn",
      text: `${plural(nav["change-orders"], "change order")} awaiting a decision`,
      href: `${base}/change-orders`,
    });
  }

  // Field.
  if (f.safetyIncidents > 0 || f.nearMisses > 0) {
    items.push({
      tone: f.safetyIncidents > 0 ? "bad" : "warn",
      text: `${plural(f.safetyIncidents, "safety incident")} and ${plural(f.nearMisses, "near miss", "near misses")} in the last 30 days`,
      href: `${base}/field-reports`,
    });
  }
  if (f.daysSinceDpr != null && f.daysSinceDpr > DPR_STALE_DAYS) {
    items.push({
      tone: "warn",
      text: `No field report in ${f.daysSinceDpr} days`,
      detail: `Last one ${formatDate(f.lastDprDate)}`,
      href: `${base}/field-reports`,
    });
  }
  if (f.dprsAwaitingReview > 0) {
    items.push({
      tone: "warn",
      text: `${plural(f.dprsAwaitingReview, "field report")} waiting for review`,
      href: `${base}/field-reports`,
    });
  }
  if (f.blockingRfis > 0) {
    items.push({
      tone: "bad",
      text: `${plural(f.blockingRfis, "RFI")} needed within ${RFI_LOOKAHEAD_DAYS} days`,
      detail: `${f.openRfis} open in total`,
      href: `${base}/rfis`,
    });
  }
  if (f.pendingSubmittals > 0) {
    items.push({
      tone: "warn",
      text: `${plural(f.pendingSubmittals, "submittal")} awaiting owner or EOR review`,
      href: `${base}/documents`,
    });
  }

  // Schedule.
  if (s.pastFinish.length > 0) {
    items.push({
      tone: "bad",
      text: `${plural(s.pastFinish.length, "task")} past finish date and not complete`,
      detail: s.pastFinish
        .slice(0, 3)
        .map((t) => t.task_name)
        .join(", ") + (s.pastFinish.length > 3 ? ` and ${s.pastFinish.length - 3} more` : ""),
      href: `${base}/schedule`,
    });
  }
  if (s.lateStart.length > 0) {
    items.push({
      tone: "warn",
      text: `${plural(s.lateStart.length, "task")} should have started and show 0%`,
      detail: s.lateStart
        .slice(0, 3)
        .map((t) => t.task_name)
        .join(", ") + (s.lateStart.length > 3 ? ` and ${s.lateStart.length - 3} more` : ""),
      href: `${base}/schedule`,
    });
  }
  if (s.flagged.length > 0) {
    items.push({
      tone: "warn",
      text: `${plural(s.flagged.length, "task")} flagged at risk`,
      detail: s.flagged
        .slice(0, 2)
        .map((t) => `${t.task_name} (due ${formatDate(t.end_date)})`)
        .join(", "),
      href: `${base}/schedule`,
    });
  }

  // Paperwork.
  const noCoi = subs.filter((x) => x.coi !== "received" && x.coi !== "waived").length;
  const noW9 = subs.filter((x) => x.w9 !== "received" && x.w9 !== "waived").length;
  if (noCoi > 0 || noW9 > 0) {
    const parts = [
      noCoi > 0 ? `${plural(noCoi, "sub")} missing a COI` : null,
      noW9 > 0 ? `${plural(noW9, "sub")} missing a W-9` : null,
    ].filter(Boolean);
    items.push({ tone: "warn", text: parts.join(", "), href: `${base}/subs` });
  }

  if (m && c && m.projection.warnings.length > 0) {
    items.push({
      tone: "info",
      text: `${plural(m.projection.warnings.length, "item")} the cash forecast could not account for`,
      href: `${base}/cash-flow#forecast-gaps`,
    });
  }
  if (f.daysSinceDpr == null) {
    items.push({ tone: "info", text: "No field reports filed on this job yet", href: `${base}/field-reports` });
  }

  const rank = { bad: 0, warn: 1, neutral: 2, info: 3 } as const;
  items.sort((a, b) => rank[a.tone] - rank[b.tone]);
  const problems = items.filter((i) => i.tone !== "info").length;

  return (
    <Card
      title="Needs attention"
      sub={problems === 0 ? "Nothing is behind or waiting on you." : `${plural(problems, "item")} to deal with`}
    >
      {items.length === 0 ? null : (
        <ul className="-mx-2 divide-y">
          {items.map((it, i) => {
            const Icon = it.tone === "bad" ? CircleAlert : it.tone === "warn" ? AlertTriangle : Info;
            return (
              <li key={i}>
                <Link
                  href={it.href}
                  className="group flex items-start gap-3 rounded-md px-2 py-2.5 hover:bg-muted/50"
                >
                  <Icon
                    className={cn(
                      "mt-0.5 h-4 w-4 shrink-0",
                      it.tone === "bad" && "text-destructive",
                      it.tone === "warn" && "text-amber-500",
                      it.tone === "info" && "text-muted-foreground",
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <div className={cn("text-sm", it.tone === "info" ? "text-muted-foreground" : "font-medium")}>
                      {it.text}
                    </div>
                    {it.detail && (
                      <div className="mt-0.5 truncate text-xs text-muted-foreground">{it.detail}</div>
                    )}
                  </div>
                  <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground/50 group-hover:text-foreground" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

// ============================================================ 3a. Schedule

export function DashboardScheduleCard({ data, projectId }: { data: DashboardData; projectId: string }) {
  const s = data.schedule;
  const gap = s.actualPct - s.plannedPct;
  const bar = (label: string, pct: number, color: string) => (
    <div>
      <div className="mb-1 flex justify-between text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-medium tabular-nums">{pct.toFixed(0)}%</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div className={cn("h-full rounded-full", color)} style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
    </div>
  );

  return (
    <Card
      title="Schedule"
      sub="Progress against plan, weighted by task duration"
      href={`/projects/${projectId}/schedule`}
      hrefLabel="Schedule"
      className="flex flex-col"
    >
      {s.hasData ? (
        <div className="space-y-3">
          {bar("Planned by today", s.plannedPct, "bg-muted-foreground/40")}
          {bar("Actual", s.actualPct, gap < -15 ? "bg-destructive" : gap < -5 ? "bg-amber-500" : "bg-emerald-600")}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          No dated tasks yet. Import a schedule with start and finish dates.
        </p>
      )}

      <div className="mt-5 border-t pt-4">
        <h3 className="mb-2 text-xs font-medium text-muted-foreground">
          {s.upcomingAreMilestones ? "Next milestones" : "Next tasks to finish"}
        </h3>
        {s.upcoming.length === 0 ? (
          <p className="text-xs text-muted-foreground">Nothing scheduled ahead.</p>
        ) : (
          <ul className="space-y-2.5">
            {s.upcoming.map((t) => (
              <li key={t.id} className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">
                  {t.name}
                  {t.parent && <span className="ml-1.5 text-xs text-muted-foreground">{t.parent}</span>}
                  {t.atRisk && (
                    <span className="ml-2 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                      At risk
                    </span>
                  )}
                </span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                  {formatDate(t.end).replace(/, \d{4}$/, "")}
                  <span className={cn("ml-1.5", t.daysOut <= 7 && "text-amber-600")}>
                    {t.daysOut === 0 ? "today" : t.daysOut === 1 ? "tomorrow" : `${t.daysOut}d`}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

// ============================================================ 3b. Cash flow

export function DashboardCashflowCard({ data, projectId }: { data: DashboardData; projectId: string }) {
  const m = data.money;
  if (!m) return null;
  const thisMonth = new Date().toISOString().slice(0, 7) + "-01";
  // Quiet months are dropped; the position line still carries across them.
  const chart: CashflowDatum[] = m.projection.rows
    .filter((r) => r.cashIn !== 0 || r.totalCashOut !== 0 || r.retainageActual !== 0 || r.retainageForecast !== 0)
    .map((r) => ({
      month: r.month,
      label: r.label,
      cashInActual: r.cashIn > 0 ? Math.min(r.cashIn, r.revenueActual) : 0,
      cashInForecast: Math.max(0, r.cashIn - Math.min(r.cashIn, r.revenueActual)),
      retainageHeld: r.retainageActual + r.retainageForecast,
      cashOutActual: -r.cashOutActual,
      cashOutForecast: -r.cashOutForecast,
      cumulative: r.cumulativeCash,
      isFuture: r.month > thisMonth,
    }));

  return (
    <Card
      title="Cash flow"
      sub="Money in and out by month, and the running position. Lighter bars are forecast."
      href={`/projects/${projectId}/billing`}
      hrefLabel="Billing"
    >
      <DashboardCashflowChart data={chart} />
      <div className="mt-2 flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
        <p>
          Retainage held: {formatMoneyShort(m.retainageHeld)} now, {formatMoneyShort(m.retainageAtCompletion)} by
          completion. {formatMoneyShort(m.leftToBill)} left to bill.
        </p>
        {data.costs && (
          <Link href={`/projects/${projectId}/cash-flow`} className="shrink-0 font-medium hover:text-foreground">
            Monthly detail &rarr;
          </Link>
        )}
      </div>
    </Card>
  );
}

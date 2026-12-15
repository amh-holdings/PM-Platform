// The working layer under the dashboard's Cash flow chart: the month-by-month
// figures, the same money split by trade, and what the forecast assumed or
// could not account for. Reached from "Monthly detail" on the Cash flow card.
// Phil-only, like every cost and margin figure.

import Link from "next/link";

import { buildProjection } from "@/lib/projection";
import { groupNotes, groupWarnings } from "@/lib/projection-warnings";
import { guardCapability } from "@/lib/roles-server";
import { createClient } from "@/lib/supabase/server";

import { DashboardProjection } from "../dashboard-projection";
import { DashboardTradeBreakdown } from "../dashboard-trade-breakdown";

type Params = { id: string };

function Section({ id, title, sub, children }: { id?: string; title: string; sub: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 rounded-lg border bg-card p-5 shadow-sm">
      <h2 className="text-sm font-semibold">{title}</h2>
      <p className="mb-4 mt-0.5 text-xs text-muted-foreground">{sub}</p>
      {children}
    </section>
  );
}

export default async function CashFlowDetailPage({ params }: { params: Params }) {
  await guardCapability("viewCosts");
  const supabase = createClient();
  const projection = await buildProjection(supabase, params.id, { monthsAhead: 18 });
  const { notes, warnings } = projection;

  return (
    <div className="space-y-6">
      <div className="flex items-baseline justify-between">
        <h1 className="text-xl font-semibold tracking-tight">Cash flow detail</h1>
        <Link href={`/projects/${params.id}`} className="text-xs text-muted-foreground hover:text-foreground">
          &larr; Dashboard
        </Link>
      </div>

      <Section title="By month" sub="Revenue, cost and margin by work month, and cash by the month it moves">
        <DashboardProjection projectId={params.id} embedded />
      </Section>

      <Section title="By trade" sub="Billing against cost for each trade, and where cost runs ahead">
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
      </Section>

      {warnings.length > 0 && (
        <Section
          id="forecast-gaps"
          title="Forecast gaps"
          sub={`${warnings.length} thing${warnings.length === 1 ? "" : "s"} the forecast could not account for`}
        >
          <div className="space-y-3 text-xs">
            {groupWarnings(warnings).map((g) => (
              <div key={g.kind}>
                <div className="font-medium">{g.items.length} {g.title.toLowerCase()}</div>
                {g.effect && <div className="text-muted-foreground">{g.effect}</div>}
                <ul className="mt-1 space-y-0.5 text-muted-foreground">
                  {g.items.map((w, i) => <li key={`${w.ref}-${i}`}>{w.message}</li>)}
                </ul>
              </div>
            ))}
          </div>
        </Section>
      )}

      {notes.length > 0 && (
        <Section
          title="Forecast notes"
          sub={`${notes.length} call${notes.length === 1 ? "" : "s"} the forecast made on its own`}
        >
          <div className="space-y-3 text-xs">
            {groupNotes(notes).map((g) => (
              <div key={g.kind}>
                <div className="font-medium">{g.items.length} {g.title.toLowerCase()}</div>
                <ul className="mt-1 space-y-0.5 text-muted-foreground">
                  {g.items.map((n, i) => <li key={`${n.ref}-${i}`}>{n.message}</li>)}
                </ul>
              </div>
            ))}
          </div>
        </Section>
      )}
    </div>
  );
}

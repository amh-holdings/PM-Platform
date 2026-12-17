import Link from "next/link";
import { bdClient } from "@/lib/bd-db";
import { redirect } from "next/navigation";

import {
  DashboardAttention,
  DashboardCashflowCard,
  DashboardHeadline,
  DashboardScheduleCard,
} from "./dashboard-panels";
import { loadDashboard } from "./dashboard-data";
import { ProjectChat } from "./project-chat";
import { can } from "@/lib/roles";
import { ensureWeeklySnapshot, syncScheduleDates } from "@/lib/schedule-sync-server";
import { createClient } from "@/lib/supabase/server";
import { getEffectiveRole } from "@/lib/roles-server";

type Params = { id: string };

// Headline numbers, then what needs attention beside cash flow and schedule.
// See dashboard-panels.tsx for the rules each follows.
export default async function ProjectDashboardPage({ params }: { params: Params }) {
  const aiEnabled = Boolean(process.env.RELAY_URL && process.env.RELAY_SHARED_SECRET);

  const { effective } = await getEffectiveRole();
  // Subs have no dashboard - send them to their field reports so the project
  // root never exposes the financial dashboard to them.
  if (!can(effective, "viewDashboard")) {
    redirect(`/projects/${params.id}/field-reports`);
  }
  // Construction Manager sees schedule, field and paperwork only - billing,
  // cash and the cash flow are Phil-only.
  const showFinancials = can(effective, "viewBilling");
  // Within that, cost, margin and the cost-by-code detail are a further cut.
  const showCosts = showFinancials && can(effective, "viewCosts");

  // The schedule and the cash-flow projection both read Start and Finish,
  // which are the live forecast - sync before anything is worked out.
  const supabase = createClient();
  await syncScheduleDates(supabase, params.id);
  await ensureWeeklySnapshot(supabase, params.id);

  const bd = bdClient(supabase);
  const [engagement, origin] = effective === "full" ? await Promise.all([
    bd.from("service_engagements").select("id").eq("project_id", params.id).maybeSingle(),
    bd.from("bd_opportunities").select("id").eq("project_id", params.id).limit(1).maybeSingle(),
  ]) : [null, null];
  const inherited = !engagement?.data && origin?.data
    ? await bd.from("service_engagements").select("id").eq("opportunity_id", origin.data.id).maybeSingle()
    : null;
  const engagementId = engagement?.data?.id ?? inherited?.data?.id;
  const data = await loadDashboard(supabase, params.id, effective, { showFinancials, showCosts });

  return (
    <div className="space-y-6">
      <DashboardHeadline data={data} />
      {engagementId && <Link className="inline-block text-sm font-medium text-primary underline"
        href={"/bd/engagements/" + engagementId}>Open delivery engagement</Link>}

      <div className="grid items-start gap-6 lg:grid-cols-5">
        <div className="lg:col-span-2">
          <DashboardAttention data={data} projectId={params.id} />
        </div>
        <div className="space-y-6 lg:col-span-3">
          {data.money && <DashboardCashflowCard data={data} projectId={params.id} />}
          <DashboardScheduleCard data={data} projectId={params.id} />
        </div>
      </div>

      {aiEnabled && <ProjectChat projectId={params.id} />}
    </div>
  );
}

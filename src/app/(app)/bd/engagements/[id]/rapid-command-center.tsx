import Link from "next/link";
import {
  ArrowRight, AlertCircle, CheckCircle2, Clock3, FileText, MapPinned, Ruler,
  Calculator, Package, DraftingCompass, ShieldCheck, CalendarDays, Wallet, ClipboardCheck,
} from "lucide-react";
import { bdClient } from "@/lib/bd-db";
import { bidSheetClient, loadBidSheet } from "@/lib/bid-sheet-db";
import { rfpClient } from "@/lib/rfp-db";
import { takeoffClient } from "@/lib/takeoff-db";
import { priceLines, type Carry } from "@/lib/bid-sheet";
import { formatCurrency } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { ActionForm } from "../../_components/action-form";
import { connectRapidOpportunity, startRapidEstimate } from "../actions";
import type { ServiceEngagement } from "@/lib/service-engagements";

type Stage = { title: string; detail: string; href: string; state: "ready" | "action" | "unknown"; action: string };

export async function RapidCommandCenter({ engagement, opportunity, opportunityError, projectId, progress, progressError }: {
  engagement: ServiceEngagement; opportunity: { id: string; name: string; size_mw_dc: number | null } | null;
  opportunityError: boolean; projectId: string | null;
  progress: { total: number; completed: number; blocked: number }; progressError: boolean;
}) {
  const client = createClient(), db = bdClient(client), rfp = rfpClient(client), takeoff = takeoffClient(client);
  const id = engagement.id, path = `/bd/engagements/${id}`, opp = opportunity ? `/bd/opportunities/${opportunity.id}` : null;
  const project = projectId ? `/projects/${projectId}` : null;
  const active = (code: string) => engagement.service_codes.some(s => s === code);
  const [scopes, site, feasibility, drawings, permits, schedule, sources, finance, handoff, takeoffs, estimate, quotes, projectData, projectTasks, sov, clients, contract] = await Promise.all([
    db.from("service_package_scopes").select("id", { count: "exact", head: true }).eq("engagement_id", id),
    db.from("engineering_site_records").select("id", { count: "exact", head: true }).eq("engagement_id", id),
    db.from("feasibility_review_versions").select("revision,decision").eq("engagement_id", id).order("reviewed_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("engineering_deliverable_revisions").select("id,status").eq("engagement_id", id),
    db.from("service_permits").select("id,status").eq("engagement_id", id),
    db.from("precon_schedule_versions").select("id,revision,forecast,source_snapshot,weeks").eq("engagement_id", id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    db.rpc("precon_schedule_sources", { p_engagement: id }),
    db.from("preaward_financial_versions").select("revision,owner_budget_cents").eq("engagement_id", id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("preaward_handoff_versions").select("revision,snapshot").eq("engagement_id", id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    opportunity ? takeoff.from("takeoff_sources").select("id", { count: "exact", head: true }).eq("opportunity_id", opportunity.id) : null,
    opportunity ? loadBidSheet(bidSheetClient(client), opportunity.id) : null,
    opportunity ? rfp.from("rfp_bid_versions").select("id", { count: "exact", head: true }).eq("opportunity_id", opportunity.id) : null,
    projectId ? client.from("projects").select("contract_value,owner_payment_terms_days,retainage_pct_default").eq("id", projectId).maybeSingle() : null,
    projectId ? client.from("schedule_tasks").select("id", { count: "exact", head: true }).eq("project_id", projectId) : null,
    projectId ? client.from("billing_lines").select("scheduled_value").eq("project_id", projectId) : null,
    !opportunity && !opportunityError && projectId ? db.from("bd_companies").select("id,name").order("name") : null,
    db.from("rapid_contract_reviews").select("revision").eq("engagement_id", id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const stages: Stage[] = [];
  function add(title: string, detail: string, href: string, ready: boolean, action: string, error?: boolean) {
    stages.push({ title, detail: error ? "Could not load this workspace" : detail, href, state: error ? "unknown" : ready ? "ready" : "action", action });
  }
  add("Contract and scope", `${contract.data ? `Contract review ${contract.data.revision} · ` : "No retained contract review · "}${scopes.count ?? 0} retained scope revisions${projectData?.data?.contract_value != null ? ` · ${formatCurrency(Number(projectData.data.contract_value))} project contract value` : ""}`,
    `${path}/contract-intake`, (scopes.count ?? 0) > 0 && !!engagement.scope_source, engagement.scope_source ? "Review scope and terms" : "Review contract or intake source", !!scopes.error || !!projectData?.error || !!contract.error);
  if (active("feasibility")) add("Feasibility", `${site.count ?? 0} source records · ${feasibility.data ? `${feasibility.data.revision}: ${feasibility.data.decision}` : "No retained decision"}`,
    `${path}/feasibility`, feasibility.data?.decision === "advance", "Review site evidence and decision", !!site.error || !!feasibility.error);
  if (active("sourcing")) {
    add("Drawing takeoff", opportunity ? `${takeoffs?.count ?? 0} drawing sources` : "No linked opportunity", opp ? `${opp}/takeoff` : `${path}#start-opportunity`, (takeoffs?.count ?? 0) > 0, opp ? "Review quantities and drawings" : "Link an opportunity", opportunityError || !!takeoffs?.error);
    const entries = new Map(estimate?.bids.map(b => [`${b.line_id}:${b.bidder_id}`, b]));
    const prices = estimate?.sheet ? priceLines(estimate.lines, estimate.bidders, (lineId, bidderId) => entries.get(`${lineId}:${bidderId}`), estimate.sheet.default_carry as Carry) : null;
    const pending = prices ? Array.from(prices.values()).filter(p => p.status !== "priced" && p.status !== "excluded").length : 0;
    add("Working estimate", estimate?.sheet ? `${estimate.lines.length} scope lines · ${pending} need pricing or review` : "Estimate not initialized", opp ? `${opp}/bid-sheet` : `${path}#start-opportunity`, !!prices && prices.size > 0 && pending === 0, estimate?.sheet ? "Review quantities, rates and crew estimates" : "Start working estimate", opportunityError || !!estimate?.error);
    add("Procurement and sourcing", `${quotes?.count ?? 0} retained confirmed quotes`, `${path}/preaward-sourcing`, (quotes?.count ?? 0) > 0, "Review vendor coverage and lead times", opportunityError || !!quotes?.error);
  }
  if (active("engineering") || active("production")) add("Engineering and drawings", `${drawings.data?.length ?? 0} revisions · ${drawings.data?.filter(d => d.status === "issued").length ?? 0} issued`, `${path}/engineering`, !!drawings.data?.length && drawings.data.every(d => d.status === "issued" || d.status === "superseded"), "Review drawing and QA status", !!drawings.error);
  if (active("permitting")) add("Permits and interconnection", `${permits.data?.length ?? 0} permits · ${permits.data?.filter(p => p.status !== "approved" && p.status !== "closed").length ?? 0} open`, `${path}/permits`, !!permits.data?.length && permits.data.every(p => p.status === "approved" || p.status === "closed"), "Review jurisdiction and utility evidence", !!permits.error);
  const stale = !!schedule.data && schedule.data.source_snapshot.some(saved => !sources.data?.some(current => current.key === saved.key && current.fingerprint === saved.fingerprint));
  add("Integrated schedule", schedule.data ? `${schedule.data.forecast.length} tasks · ${stale ? "Sources changed" : schedule.data.revision}${projectId ? ` · ${projectTasks?.count ?? 0} PM tasks` : ""}` : "No retained planning revision", `${path}/precon-schedule`, !!schedule.data && !stale, "Review dependencies, forecast and GC", !!schedule.error || !!sources.error || !!projectTasks?.error);
  if (active("sourcing") || active("reporting")) {
    const sovTotal = sov?.data?.reduce((sum, row) => sum + Math.round(Number(row.scheduled_value ?? 0) * 100), 0);
    const contractCents = projectData?.data?.contract_value != null ? Math.round(Number(projectData.data.contract_value) * 100) : null;
    const reconciled = contractCents !== null && sovTotal === contractCents && !!sov?.data?.length;
    add("Owner finance and billing", finance.data ? `${finance.data.revision} · ${formatCurrency(Number(finance.data.owner_budget_cents) / 100)}` : sov?.data?.length ? `${sov.data.length} SOV lines · ${formatCurrency((sovTotal ?? 0) / 100)}${reconciled ? " · reconciled" : " · reconciliation required"}` : "No financial scenario or SOV", `${path}/handoff`, !!finance.data || reconciled, "Review payment terms and cash forecast", !!finance.error || !!sov?.error);
    add("Delivery handoff", handoff.data ? `${handoff.data.revision} · ${handoff.data.snapshot.readiness === "blocked" ? "Blocked" : "Reviewed package"}` : "No retained handoff review", `${path}/handoff`, handoff.data?.snapshot.readiness === "reviewed_package", "Check readiness and outstanding approvals", !!handoff.error);
  }
  const next = stages.filter(s => s.state !== "ready");
  const available = stages.length - next.length;
  const stageGroups = [
    { label: "Scope & estimating", titles: ["Contract and scope", "Feasibility", "Drawing takeoff", "Working estimate", "Procurement and sourcing"] },
    { label: "Engineering & approvals", titles: ["Engineering and drawings", "Permits and interconnection"] },
    { label: "Schedule & delivery", titles: ["Integrated schedule", "Owner finance and billing", "Delivery handoff"] },
  ];
  const icons = {
    "Contract and scope": FileText, "Feasibility": MapPinned, "Drawing takeoff": Ruler,
    "Working estimate": Calculator, "Procurement and sourcing": Package, "Engineering and drawings": DraftingCompass,
    "Permits and interconnection": ShieldCheck, "Integrated schedule": CalendarDays,
    "Owner finance and billing": Wallet, "Delivery handoff": ClipboardCheck,
  };
  const additionalLinks: Record<string, {label: string; href: string}[]> = {
    "Contract and scope": [{label:"Packages",href:path+"?view=scope"}, {label:"Service fees",href:path+"/fees"}],
    "Working estimate": opp?[{label:"Crew estimating",href:opp+"/crew-estimating"}]:[],
    "Procurement and sourcing": opp?[{label:"RFPs & quotes",href:opp+"/sourcing"}]:[],
    "Permits and interconnection": [{label:"Interconnection",href:path+"/interconnection"}, {label:"Requirements",href:path+"/requirements"}],
    "Integrated schedule": project?[{label:"PM schedule",href:project+"/schedule"}]:[],
    "Owner finance and billing": project?[{label:"PM billing",href:project+"/billing"}]:[],
  };
  const setupOpportunity = !opportunity && !opportunityError && projectId && clients && !clients.error;
  const setupEstimate = opportunity && engagement.operating_company === "AHC" && active("sourcing") && estimate && !estimate.sheet && !estimate.error;
  const percent = progress.total ? Math.round(progress.completed / progress.total * 100) : 0;
  return (
    <section aria-label="Rapid Precon command center" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold tracking-tight">Project command center</h2>
        <p className="text-sm text-muted-foreground"><strong className="font-semibold text-foreground">{next.length}</strong> areas need attention</p>
      </div>
      <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <aside className="space-y-4 xl:order-2">
          <div className="rounded-xl border border-sky-200 bg-sky-50 p-5 dark:border-sky-900 dark:bg-sky-950/40">
            <p className="flex items-center gap-2 text-sm font-semibold text-sky-800 dark:text-sky-200"><Clock3 className="h-4 w-4"/>Next action</p>
            {next.length ? <><p className="mt-3 text-lg font-semibold leading-snug">{next[0].title}</p><p className="mt-1 text-sm text-muted-foreground">{next[0].detail}</p><Link className="mt-4 flex items-center justify-between gap-2 rounded-lg bg-sky-700 px-3 py-2.5 text-sm font-semibold text-white hover:bg-sky-800" href={next[0].href}>{next[0].action}<ArrowRight className="h-4 w-4 shrink-0"/></Link></> : <p className="mt-3 text-sm">All listed workspaces have the indicated records. Review any outstanding milestone approvals.</p>}
          </div>
          <div className="rounded-xl border bg-card p-5 shadow-sm">
            <h3 className="font-semibold">Project progress</h3>
            {progressError?<p className="mt-3 text-sm text-muted-foreground">Milestone status unavailable.</p>:<>
              <div className="mt-4 flex items-end justify-between gap-2"><span className="text-3xl font-semibold tabular-nums tracking-tight">{percent}%</span><span className="text-right text-xs text-muted-foreground">{progress.completed} of {progress.total}<br/>milestones verified</span></div>
              <progress className="mt-3 h-2 w-full overflow-hidden rounded-full accent-emerald-600" aria-label="Verified milestones" value={progress.completed} max={Math.max(progress.total,1)}/>
              <Link href={path+"?view=milestones"} className="mt-3 flex items-center justify-between text-sm font-medium hover:underline">Review milestones <ArrowRight className="h-4 w-4 text-muted-foreground"/></Link>
              {!!progress.blocked&&<p className="mt-2 text-sm font-medium text-destructive">{progress.blocked} blocked milestones</p>}
            </>}
            <div className="mt-4 space-y-2 border-t pt-4 text-sm">
              <div className="flex items-center justify-between gap-2"><span className="text-muted-foreground">Workspaces with records</span><strong className="tabular-nums">{available} / {stages.length}</strong></div>
              <div className="flex items-center justify-between gap-2"><span className="text-muted-foreground">Need attention</span><strong className="tabular-nums">{next.length}</strong></div>
            </div>
          </div>
          {projectData?.data?.contract_value!=null&&<div className="rounded-xl border bg-card p-5 shadow-sm"><h3 className="text-sm font-medium text-muted-foreground">Project contract value</h3><p className="mt-2 break-words text-2xl font-semibold tabular-nums tracking-tight">{formatCurrency(Number(projectData.data.contract_value))}</p><div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">{projectData.data.owner_payment_terms_days!=null&&<span>{projectData.data.owner_payment_terms_days} day terms</span>}{projectData.data.retainage_pct_default!=null&&<span>{projectData.data.retainage_pct_default}% retainage</span>}</div><Link className="mt-3 inline-flex items-center gap-2 text-sm font-medium hover:underline" href={path+"/contract-intake"}>Review contract <ArrowRight className="h-4 w-4 text-muted-foreground"/></Link></div>}
          {(active("oversight")||active("reporting")||active("construction"))&&<div className="rounded-xl border bg-card p-5 shadow-sm space-y-3"><h3 className="font-semibold">Project resources</h3>{active("oversight")&&<Link className="block text-sm underline" href={path+"/oversight"}>Owner oversight</Link>}{active("reporting")&&project&&<Link className="block text-sm underline" href={project+"/reports"}>Construction reports</Link>}{active("construction")&&project&&<Link className="block text-sm underline" href={project}>Construction project</Link>}</div>}
        </aside>
        <div className="min-w-0 space-y-4">
          {setupOpportunity&&<details className="rounded-xl border bg-card p-4 text-sm" id="start-opportunity"><summary className="cursor-pointer font-semibold">Create the linked estimating opportunity</summary><ActionForm action={connectRapidOpportunity.bind(null,id)} submitLabel="Create linked opportunity"><div className="mt-3 grid gap-3 sm:grid-cols-3"><label>Existing client<select name="company" required className="mt-1 block w-full rounded border bg-background p-2"><option value="">Select client</option>{clients.data?.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label>State<input name="state" maxLength={2} className="mt-1 block w-full rounded border bg-background p-2"/></label><label>Follow-up date<input type="date" name="follow_up" required className="mt-1 block w-full rounded border bg-background p-2"/></label></div><p className="text-muted-foreground">Creates an open lead linked to this project. Estimates, takeoff and sourcing reuse that record.</p></ActionForm></details>}
          {setupEstimate&&<details className="rounded-xl border bg-card p-4 text-sm"><summary className="font-semibold cursor-pointer">Initialize the working estimate</summary><ActionForm action={startRapidEstimate.bind(null,id)} submitLabel="Initialize AHC working estimate"><p className="mt-2 text-muted-foreground">Uses the existing AHC estimating template, source takeoff quantities and unpriced scope lines. Starter general-conditions assumptions still require review.</p><label className="flex gap-2"><input type="checkbox" name="confirm" required/>Use the AHC draft template for this engagement.</label></ActionForm></details>}
          {opportunityError&&<p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">Linked opportunity is ambiguous or unavailable. Reconcile it before starting estimating.</p>}
          {stageGroups.map(group=>{
            const rows=stages.filter(stage=>group.titles.includes(stage.title));
            if(!rows.length)return null;
            return <section key={group.label} className="overflow-hidden rounded-xl border bg-card shadow-sm">
              <h3 className="border-b bg-muted/40 px-4 py-3 text-sm font-semibold sm:px-5">{group.label}</h3>
              <div className="divide-y">{rows.map(stage=>{
                const Icon=icons[stage.title as keyof typeof icons]??FileText;
                const stateLabel=stage.state==="ready"?"Record available":stage.state==="unknown"?"Unavailable":"Needs review";
                const stateClass=stage.state==="ready"?"bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200":stage.state==="unknown"?"bg-destructive/10 text-destructive":"bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-200";
                const StatusIcon=stage.state==="ready"?CheckCircle2:stage.state==="unknown"?AlertCircle:Clock3;
                return <article key={stage.title} className="group px-4 py-4 sm:px-5">
                  <Link href={stage.href} className="grid min-w-0 grid-cols-[36px_minmax(0,1fr)_16px] items-start gap-3 sm:grid-cols-[40px_minmax(0,1fr)_auto_16px] sm:items-center">
                    <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200 sm:h-10 sm:w-10"><Icon className="h-5 w-5"/></span>
                    <div className="min-w-0"><h4 className="font-semibold group-hover:text-sky-700 dark:group-hover:text-sky-300">{stage.title}</h4><p className="mt-1 break-words text-sm text-muted-foreground">{stage.detail}</p><span className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground sm:hidden"><StatusIcon className="h-3.5 w-3.5"/>{stateLabel}</span></div>
                    <span className={`hidden items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium sm:inline-flex ${stateClass}`}><StatusIcon className="h-3.5 w-3.5"/>{stateLabel}</span>
                    <ArrowRight className="mt-2 h-4 w-4 text-muted-foreground sm:mt-0"/>
                  </Link>
                  {!!additionalLinks[stage.title]?.length&&<div className="ml-12 mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium sm:ml-[52px]">{additionalLinks[stage.title].map(link=><Link key={link.href} className="text-sky-700 hover:underline dark:text-sky-300" href={link.href}>{link.label}</Link>)}</div>}
                </article>;
              })}</div>
            </section>;
          })}
        </div>
      </div>
    </section>
  );
}

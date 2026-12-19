import Link from "next/link";
import { ArrowRight, AlertCircle, CheckCircle2, Clock3 } from "lucide-react";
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

export async function RapidCommandCenter({ engagement, opportunity, opportunityError, projectId }: {
  engagement: ServiceEngagement; opportunity: { id: string; name: string; size_mw_dc: number | null } | null;
  opportunityError: boolean; projectId: string | null;
}) {
  const client = createClient(), db = bdClient(client), rfp = rfpClient(client), takeoff = takeoffClient(client);
  const id = engagement.id, path = `/bd/engagements/${id}`, opp = opportunity ? `/bd/opportunities/${opportunity.id}` : null;
  const project = projectId ? `/projects/${projectId}` : null;
  const active = (code: string) => engagement.service_codes.some(s => s === code);
  const [scopes, site, feasibility, drawings, permits, schedule, sources, finance, handoff, takeoffs, estimate, quotes, projectData, projectTasks, sov, clients, contract] = await Promise.all([
    db.from("service_package_scopes").select("id", { count: "exact", head: true }).eq("engagement_id", id),
    db.from("engineering_site_records").select("id", { count: "exact", head: true }).eq("engagement_id", id),
    db.from("feasibility_review_versions").select("revision,decision").eq("engagement_id", id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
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
    add("Owner finance and billing", finance.data ? `${finance.data.revision} · ${formatCurrency(Number(finance.data.owner_budget_cents) / 100)}` : sov?.data?.length ? `${sov.data.length} SOV lines · ${formatCurrency((sovTotal ?? 0) / 100)}${reconciled ? " · reconciled" : " · reconciliation required"}` : "No financial scenario or SOV", project && sov?.data?.length ? `${project}/billing` : `${path}/handoff`, !!finance.data || reconciled, "Review payment terms and cash forecast", !!finance.error || !!sov?.error);
    add("Delivery handoff", handoff.data ? `${handoff.data.revision} · ${handoff.data.snapshot.readiness === "blocked" ? "Blocked" : "Reviewed package"}` : "No retained handoff review", `${path}/handoff`, handoff.data?.snapshot.readiness === "reviewed_package", "Check readiness and outstanding approvals", !!handoff.error);
  }
  const next = stages.filter(s => s.state !== "ready");
  return <section className="rounded-xl border bg-card p-4 sm:p-5 space-y-4" aria-label="Rapid Precon command center">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-xl font-semibold">Project command center</h2><p className="text-sm text-muted-foreground">{next.length} areas need review · {stages.length - next.length} currently have the indicated records</p></div>
      <div id="linked-opportunity" className="flex flex-wrap gap-2 text-sm">{opp ? <Link href={opp} className="rounded-md border px-3 py-2">Opportunity</Link> : <Link href="/bd/pipeline" className="rounded-md border px-3 py-2">Open opportunities</Link>}{project && <Link className="rounded-md border px-3 py-2" href={project}>PM project</Link>}</div></div>
    {!opportunity && !opportunityError && projectId && clients && !clients.error && <details className="rounded-md border p-3 text-sm" id="start-opportunity"><summary className="cursor-pointer font-medium">Create the linked estimating opportunity</summary><ActionForm action={connectRapidOpportunity.bind(null,id)} submitLabel="Create linked opportunity"><div className="grid gap-3 sm:grid-cols-3 mt-3"><label>Existing client<select name="company" required className="block w-full rounded border bg-background p-2"><option value="">Select client</option>{clients.data?.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label>State<input name="state" maxLength={2} className="block w-full rounded border bg-background p-2"/></label><label>Follow-up date<input type="date" name="follow_up" required className="block w-full rounded border bg-background p-2"/></label></div><p className="text-muted-foreground">Creates an open lead linked to this project. Estimates, takeoff and sourcing reuse that record.</p></ActionForm></details>}
    {opportunity && engagement.operating_company === "AHC" && active("sourcing") && estimate && !estimate.sheet && !estimate.error && <details className="rounded-md border p-3 text-sm"><summary className="font-medium cursor-pointer">Initialize the working estimate</summary><ActionForm action={startRapidEstimate.bind(null,id)} submitLabel="Initialize AHC working estimate"><p className="mt-2 text-muted-foreground">Uses the existing AHC estimating template, source takeoff quantities and unpriced scope lines. Starter general-conditions assumptions still require review.</p><label className="flex gap-2"><input type="checkbox" name="confirm" required/>Use the AHC draft template for this engagement.</label></ActionForm></details>}
    {opportunityError && <p role="alert" className="text-sm text-destructive">Linked opportunity is ambiguous or unavailable. Reconcile it before starting estimating.</p>}
    {next.length > 0 && <div className="rounded-md border bg-muted/40 p-3"><p className="text-sm font-medium">Next action</p><Link className="mt-1 inline-flex items-center gap-2 font-semibold text-primary" href={next[0].href}>{next[0].action} <ArrowRight className="h-4 w-4"/></Link></div>}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{stages.map(stage => <Link href={stage.href} key={stage.title} className="flex flex-col justify-between gap-3 rounded-lg border p-3 hover:bg-muted/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"><div className="flex items-start justify-between gap-2"><h3 className="font-medium">{stage.title}</h3>{stage.state === "ready" ? <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" aria-label="Record ready for review"/> : stage.state === "unknown" ? <AlertCircle className="h-5 w-5 shrink-0 text-destructive" aria-label="Unavailable"/> : <Clock3 className="h-5 w-5 shrink-0 text-amber-600" aria-label="Action required"/>}</div><p className="text-sm text-muted-foreground">{stage.detail}</p><span className="flex items-center gap-1 text-sm font-medium text-primary">{stage.action}<ArrowRight className="h-4 w-4"/></span></Link>)}</div>
  </section>;
}

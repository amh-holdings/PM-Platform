import Link from "next/link";
import { notFound } from "next/navigation";
import { bdClient } from "@/lib/bd-db";
import {loadEngagementOpportunity} from "@/lib/rapid-engagement-opportunity";
import { createClient } from "@/lib/supabase/server";
import {utilityReadiness} from "@/lib/service-interconnection";
import {bidSheetClient,loadBidSheet} from "@/lib/bid-sheet-db";
import {priceLines,rollup,type Carry} from "@/lib/bid-sheet";
import { formatCurrency } from "@/lib/format";
import { OPERATING_COMPANIES, engagementProgress } from "@/lib/service-engagements";
import { Card, Empty } from "../../_components/fields";
import {PROJECT_BASIS_FIELDS,PROJECT_BASIS_TITLE,readProjectBasis,type BasisKey} from "@/lib/rapid-project-basis";
import LegacyDashboard, { Milestone } from "./legacy-dashboard";

export default async function EngagementDashboard({params,searchParams}: {params: {id: string};searchParams?:{view?:string}}) {
  const client = createClient(), db = bdClient(client), id = params.id;
  const engagementResult = await db.from("service_engagements").select("*").eq("id", id).maybeSingle();
  if (!engagementResult.data) notFound();
  const engagement = engagementResult.data;
  if (engagement.engagement_type !== "rapid_precon") return <LegacyDashboard params={params}/>;
  const base = `/bd/engagements/${id}`;
  const technical=searchParams?.view==="technical";
  const [opp, project, milestones, fees, feasibility, engineering, permits, procurement, schedules, intake] = await Promise.all([
    loadEngagementOpportunity(db,engagement),
    engagement.project_id ? client.from("projects").select("id,name,dc_capacity_mw,zip_code").eq("id", engagement.project_id).maybeSingle() : null,
    db.from("service_engagement_milestones").select("*").eq("engagement_id", id).order("sequence"),
    db.from("service_fee_revisions").select("*").eq("engagement_id", id).neq("status", "superseded").order("created_at", {ascending: false}),
    db.from("feasibility_review_versions").select("*").eq("engagement_id", id).order("reviewed_at", {ascending: false}).limit(1),
    db.from("engineering_deliverable_revisions").select("id,status").eq("engagement_id", id).neq("status", "superseded"),
    db.from("service_permits").select("id,status").eq("engagement_id", id),
    db.from("precon_procurement_drafts").select("id,status").eq("engagement_id", id),
    db.from("precon_schedule_versions").select("*").eq("engagement_id", id).order("created_at", {ascending:false}).limit(1),
    db.from("engineering_site_records").select("*").eq("engagement_id", id).eq("kind", "intake").order("created_at",{ascending:false}),
  ]);
  const permitIds=permits.data?.map(row=>row.id)??[];
  const cases=permitIds.length?await db.from("service_interconnection_cases").select("id,utility").in("permit_id",permitIds):null;
  const caseIds=cases?.data?.map(row=>row.id)??[];
  const [utilityRequirements,utilityEvents,utilityRevisions]=caseIds.length?await Promise.all([
    db.from("service_utility_requirements").select("*").in("case_id",caseIds),
    db.from("service_utility_events").select("*").in("case_id",caseIds),
    db.from("service_utility_application_revisions").select("*").in("case_id",caseIds).order("created_at",{ascending:false}).order("id",{ascending:false}),
  ]):[null,null,null];
  const utilityError=cases?.error||utilityRequirements?.error||utilityEvents?.error||utilityRevisions?.error;
  const utilityStates=utilityError?[]:(cases?.data??[]).map(row=>utilityReadiness((utilityRequirements?.data??[]).filter(item=>item.case_id===row.id),(utilityEvents?.data??[]).filter(item=>item.case_id===row.id),utilityRevisions?.data?.find(item=>item.case_id===row.id)?.id??null));
  const basisRecord=intake.data?.find(row=>row.title===PROJECT_BASIS_TITLE&&row.status==="verified");
  const basis=basisRecord?readProjectBasis(basisRecord):null;
  const opportunity = opp?.data, name = basis?.project_name?.value ?? opportunity?.name ?? project?.data?.name ?? "Project intake";
  const technology=(basis?.technology?.value??"").toLowerCase();
  const hasSolar=Number(basis?.solar_dc_mw?.value??opportunity?.size_mw_dc??project?.data?.dc_capacity_mw??0)>0||Number(basis?.solar_ac_mw?.value??0)>0||/\b(solar|pv)\b/.test(technology);
  const hasStorage=Number(basis?.storage_mwh?.value??opportunity?.size_mwh??0)>0||/\b(battery|storage|bess)\b/.test(technology);
  const solarOnly=/\b(solar|pv)\b/.test(technology)&&!hasStorage;
  const storageOnly=/\b(battery|storage|bess)\b/.test(technology)&&!hasSolar;
  const technicalFields:BasisKey[]=["technology","parcel_ids","mapped_geography","latitude","longitude",...(!storageOnly?["solar_dc_mw","solar_ac_mw"] as const:[]),...(!solarOnly?["storage_mwh"] as const:[]),"equipment","drawings","jurisdiction","utility"];
  const bidSheet=opportunity&&engagement.service_codes.includes("sourcing")?await loadBidSheet(bidSheetClient(client),opportunity.id):null;
  const totals=bidSheet?.sheet&&!bidSheet.error&&bidSheet.lines.length?(()=>{const bids=new Map(bidSheet.bids.map(bid=>[`${bid.line_id}:${bid.bidder_id}`,bid]));const prices=priceLines(bidSheet.lines,bidSheet.bidders,(line,bidder)=>bids.get(`${line}:${bidder}`),bidSheet.sheet.default_carry as Carry);return rollup(bidSheet.sheet,bidSheet.gc,bidSheet.lines.map(line=>({section:line.section,price:prices.get(line.id)!})));})():null;
  const completeEstimate=!!totals&&totals.missing===0&&totals.selfPending===0&&Number.isFinite(totals.sell)&&totals.sell>0;
  const progress = engagementProgress(engagement.service_codes, milestones.data ?? []);
  const fee = fees.data?.find(row => row.purpose === "base" || row.purpose === "amendment");
  const budget = fee?.budget_cents == null || fee.overhead_cents == null ? null : Number(fee.budget_cents) + Number(fee.overhead_cents);
  const money = (cents: number | null | undefined) => cents == null ? "Pending" : formatCurrency(Number(cents)/100);
  const screen = feasibility.data?.[0], schedule = schedules.data?.[0];
  const active = (code: typeof engagement.service_codes[number]) => engagement.service_codes.includes(code);
  const readiness = [
    { label: "RFP intake", value: intake.error ? "Unavailable" : intake.data.some(row => ["verified","resolved"].includes(row.status)) ? "Reviewed intake" : "Review required", detail: "Documented project basis", href: base+"/intake", show: true },
    { label: "Feasibility", value: screen?.decision ?? "Pending review", detail: screen ? screen.revision : "Site assessment needed", href: base+"/feasibility", show: active("feasibility") },
    { label: "Engineering", value: engineering.error ? "Unavailable" : engineering.data.length?`${engineering.data.filter(row => row.status === "issued").length} / ${engineering.data.length} issued`:"Not started", detail: "Registered drawing revisions", href: base+"/engineering", show: active("engineering")||active("production") },
    { label: "Permitting", value: permits.error ? "Unavailable" : permits.data.length?`${permits.data.filter(row => ["approved","closed"].includes(row.status)).length} / ${permits.data.length} approved`:"Research required", detail: "Recorded permit requirements", href: base+"/permits", show: active("permitting") },
    { label: "Interconnection", value: utilityError?"Unavailable":utilityStates.length?`${utilityStates.filter(item=>item.authorized).length} / ${utilityStates.length} authorized`:"Utility unidentified / unreviewed", detail: utilityStates.length?`${utilityStates.reduce((sum,item)=>sum+item.open.length,0)} required items open`:"Utility requirements and authorization", href: base+"/interconnection", show: active("permitting") },
    { label: "Procurement", value: procurement.error ? "Unavailable" : procurement.data.length?`${procurement.data.filter(row => row.status === "reviewed").length} / ${procurement.data.length} reviewed`:"Not started", detail: "Procurement drafts", href: base+"/preaward-sourcing", show: active("sourcing") },
  ].filter(item => item.show);
  const pending = (milestones.data ?? []).filter(row => active(row.service_code) && row.status !== "verified");
  return <main className="space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Command center</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">{name}</h1><p className="mt-1 text-sm text-muted-foreground">{basis?.address?.value ?? ([opportunity?.county, opportunity?.state].filter(Boolean).join(", ") || (project?.data?.zip_code?`ZIP ${project.data.zip_code}`:"Location pending"))} · {OPERATING_COMPANIES[engagement.operating_company]} · {engagement.delivery_lead ?? "Delivery lead unassigned"}</p></div><Link href={base+"/intake"} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">Review project intake →</Link></header>
    <nav aria-label="Dashboard view" className="inline-flex gap-1 rounded-lg border bg-muted/30 p-1">{[["Executive",base],["Technical",base+"?view=technical"]].map(([label,href],index)=><Link key={href} href={href} aria-current={technical===Boolean(index)?"page":undefined} className={`rounded-md px-4 py-2 text-sm font-medium ${technical===Boolean(index)?"bg-card shadow-sm text-foreground":"text-muted-foreground hover:bg-card/60"}`}>{label}</Link>)}</nav>
    {!technical&&<div className="overflow-hidden rounded-xl border bg-card"><div className="border-b px-4 py-3 text-xs font-semibold uppercase tracking-widest text-muted-foreground">Commercial & project summary</div><div className="grid grid-cols-2 divide-x md:grid-cols-4">{[
      ["Solar DC", storageOnly?"Not applicable":basis?.solar_dc_mw?`${basis.solar_dc_mw.value} MWdc`:(opportunity?.size_mw_dc??project?.data?.dc_capacity_mw) != null ? `${opportunity?.size_mw_dc??project?.data?.dc_capacity_mw} MWdc` : "Pending"],
      ["Storage", solarOnly?"Not applicable":basis?.storage_mwh?`${basis.storage_mwh.value} MWh`:opportunity?.size_mwh != null ? `${opportunity.size_mwh} MWh` : "Pending"],
      ["Fee revision", fee ? money(fee.fee_cents) : "Pending"],
      ["Estimated fee profit", budget != null && fee ? money(Number(fee.fee_cents)-budget) : "Pending"],
    ].map(([label,value]) => <div key={label} className="p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-xl font-semibold tabular-nums">{value}</p></div>)}</div><div className="flex flex-wrap justify-between gap-2 border-t px-4 py-2 text-xs text-muted-foreground"><span>{fee ? `Fee ${fee.revision} · ${fee.status}` : "Professional fee basis pending"}</span><span>{opportunity?.bid_due_date ? `Bid due ${opportunity.bid_due_date}` : "Bid deadline pending"}</span></div></div>}
    {!technical&&active("sourcing")&&opportunity&&<div className="overflow-hidden rounded-xl border bg-card"><div className="flex justify-between gap-2 border-b px-4 py-3 text-xs font-semibold uppercase tracking-widest text-muted-foreground"><span>EPC estimate</span><Link href={`/bd/opportunities/${opportunity.id}/bid-sheet`} className="text-primary underline normal-case tracking-normal">Open bid sheet →</Link></div><div className="grid grid-cols-2 gap-3 md:grid-cols-4 p-4">{[["Estimated EPC value",completeEstimate?formatCurrency(totals!.sell):"Pending"],["Estimated EPC profit",completeEstimate?formatCurrency(totals!.profit):"Pending"],["Estimated EPC margin",completeEstimate?`${(totals!.profit/totals!.sell*100).toFixed(1)}%`:"Pending"],["Opportunity planning value",opportunity.est_value!=null?formatCurrency(opportunity.est_value):"Pending"]].map(([label,value])=><div key={label}><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-lg font-semibold tabular-nums">{value}</p></div>)}</div><p className="border-t px-4 py-2 text-xs text-muted-foreground">{completeEstimate?"Current working EPC estimate; review and approval remain required.":totals?`${totals.missing} missing prices · ${totals.selfPending} pending self-perform lines. Complete pricing before relying on EPC totals.`:"Complete the linked EPC estimate to establish costs, value and profitability."}</p></div>}
    {basisRecord&&<div className="rounded-lg border px-4 py-3 text-sm"><span className="font-medium">Reviewed RFP basis {basisRecord.revision}</span><Link className="ml-3 underline" href={base+"/intake"}>Review source references</Link>{((basis?.solar_dc_mw&&opportunity?.size_mw_dc!=null&&Number(basis.solar_dc_mw.value)!==Number(opportunity.size_mw_dc))||(basis?.storage_mwh&&opportunity?.size_mwh!=null&&Number(basis.storage_mwh.value)!==Number(opportunity.size_mwh)))&&<p className="mt-2 text-amber-700 dark:text-amber-300">Reviewed capacity and opportunity capacity differ. Reconcile the project basis before pricing or proposal approval.</p>}</div>}
    {technical&&<div className="grid gap-4 xl:grid-cols-2"><Card title="Reviewed RFP data"><p className="mb-3 text-sm text-muted-foreground">Selected technical inputs and their retained source references.</p><dl className="divide-y text-sm">{technicalFields.map(key=><div key={key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-3 py-2"><dt className="text-muted-foreground">{PROJECT_BASIS_FIELDS[key]}</dt><dd className="break-words font-medium">{basis?.[key]?.value??"Review required"}{basis?.[key]?.reference&&<span className="mt-0.5 block text-xs font-normal text-muted-foreground">{basis[key]?.reference}</span>}</dd></div>)}</dl><Link href={base+"/intake"} className="mt-3 block text-sm underline">Review full source register</Link></Card><Card title="Feasibility findings">{screen?<><p className="text-sm font-medium capitalize">{screen.decision} · {screen.revision}</p><p className="mt-2 text-sm text-muted-foreground">{screen.rationale}</p><div className="mt-4 space-y-2">{screen.scorecard.map(item=><div key={item.factor} className="rounded-md border p-2 text-sm"><div className="flex items-center justify-between gap-2"><span className="font-medium capitalize">{item.factor.replaceAll("_"," ")}</span><span className={`rounded px-2 py-1 text-xs capitalize ${item.rating==="green"?"bg-emerald-100 text-emerald-900":item.rating==="yellow"?"bg-amber-100 text-amber-900":item.rating==="red"?"bg-red-100 text-red-900":"bg-muted text-muted-foreground"}`}>{item.rating}</span></div><p className="mt-1 text-xs text-muted-foreground">{item.reason}</p></div>)}</div></>:<Empty>Record a reviewed feasibility decision to see current findings.</Empty>}<Link href={base+"/feasibility"} className="mt-3 block text-sm underline">Open feasibility workspace</Link></Card></div>}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{readiness.map(item => <Link key={item.label} href={item.href} className="rounded-xl border bg-card p-4 transition-colors hover:border-primary"><span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{item.label}</span><div className="mt-2 text-lg font-semibold capitalize">{item.value}</div><div className="mt-1 flex justify-between gap-2 text-xs text-muted-foreground"><span>{item.detail}</span><span>→</span></div></Link>)}</div>
    <div className="grid gap-4 xl:grid-cols-2"><Card title="Decision center"><div className="mb-3 text-sm text-muted-foreground">{progress.completed} of {progress.total} service milestones verified · {progress.blocked} blocked</div><progress className="h-2 w-full accent-primary" aria-label="Verified milestones" value={progress.completed} max={Math.max(1,progress.total)}/><div className="mt-3 space-y-2">{milestones.error ? <Empty>Milestones unavailable.</Empty> : pending.length ? pending.slice(0,5).map(row => <Milestone key={row.milestone_key} row={row}/>) : <Empty>No open service milestones recorded.</Empty>}</div><Link href={base+"/delivery"} className="mt-3 block text-sm underline">All delivery milestones</Link></Card>
    <Card title="Critical schedule"><p className="text-sm text-muted-foreground">{schedule ? `Reviewed schedule ${schedule.revision}` : "No reviewed integrated schedule"}</p>{schedule && <div className="mt-2 divide-y">{schedule.forecast.filter(row => row.critical).sort((a,b)=>a.finish.localeCompare(b.finish)).slice(0,5).map(row => <div key={row.code} className="flex justify-between gap-2 py-2 text-sm"><span>{row.label}</span><span className="tabular-nums text-muted-foreground">{row.finish}</span></div>)}</div>}<Link href={base+"/precon-schedule"} className="mt-3 block text-sm underline">Open integrated schedule →</Link></Card></div>
  </main>;
}

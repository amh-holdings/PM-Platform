import Link from "next/link";
import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {formatCurrency} from "@/lib/format";
import {SCORECARD_FACTORS} from "@/lib/feasibility-review";
import type {ServiceEngagement,ServiceMilestone} from "@/lib/service-engagements";
import {serviceProfitability} from "@/lib/service-fees";
import {utilityReadiness} from "@/lib/service-interconnection";
import {ArrowUpRight, Clock, AlertTriangle} from "lucide-react";

const money=(cents:number|null|undefined)=>cents==null?"Pending":formatCurrency(Number(cents)/100);
const label=(s:string)=>s.replaceAll("_"," ");
export async function RapidDashboard({engagement,milestones,name}:{engagement:ServiceEngagement;milestones:ServiceMilestone[];name:string}){
  const db=bdClient(createClient()),id=engagement.id,base="/bd/engagements/"+id;
  const [opp,review,fee,drawings,permits,procurement,schedule,finance,costs]=await Promise.all([
    engagement.opportunity_id?db.from("bd_opportunities").select("*").eq("id",engagement.opportunity_id).maybeSingle():null,
    db.from("feasibility_review_versions").select("*").eq("engagement_id",id).order("reviewed_at",{ascending:false}).limit(1).maybeSingle(),
    db.from("service_fee_revisions").select("*").eq("engagement_id",id).order("created_at",{ascending:false}),
    db.from("engineering_deliverable_revisions").select("*").eq("engagement_id",id).neq("status","superseded"),
    db.from("service_permits").select("*").eq("engagement_id",id),
    db.from("precon_procurement_drafts").select("*").eq("engagement_id",id),
    db.from("precon_schedule_versions").select("*").eq("engagement_id",id).order("created_at",{ascending:false}).limit(1).maybeSingle(),
    db.from("preaward_financial_versions").select("*").eq("engagement_id",id).order("created_at",{ascending:false}).limit(1).maybeSingle(),
    db.from("service_actual_costs").select("*").eq("engagement_id",id)
  ]);
  const opportunity=opp?.data;
  const [documents,utility,company]=await Promise.all([
    opportunity?db.from("bd_precon_records").select("*").eq("opportunity_id",opportunity.id):null,
    permits.data?.length?db.from("service_interconnection_cases").select("*").in("permit_id",permits.data.map(p=>p.id)):null,
    opportunity?db.from("bd_companies").select("name").eq("id",opportunity.company_id).maybeSingle():null
  ]);
  const documentRows=documents?.data?.filter(r=>r.kind==="document"&&r.status!=="superseded")??[];
  const verifiedDocs=documentRows.filter(r=>r.status==="verified").length;
  const rows=drawings.data??[],permitRows=permits.data??[],utilityRows=utility?.data??[];
  const caseIds=utilityRows.map(row=>row.id);
  const [utilityEvents,utilityRequirements,utilityRevisions]=caseIds.length?await Promise.all([
    db.from("service_utility_events").select("*").in("case_id",caseIds),
    db.from("service_utility_requirements").select("*").in("case_id",caseIds),
    db.from("service_utility_application_revisions").select("id,case_id").in("case_id",caseIds).order("created_at",{ascending:false}).order("id",{ascending:false})
  ]):[null,null,null];
  const authorizedCases=utilityEvents?.error||utilityRequirements?.error||utilityRevisions?.error?0:utilityRows.filter(row=>utilityReadiness((utilityRequirements?.data??[]).filter(r=>r.case_id===row.id),(utilityEvents?.data??[]).filter(e=>e.case_id===row.id),utilityRevisions?.data?.find(r=>r.case_id===row.id)?.id??null).authorized).length;
  const feeRows=fee.data??[],proposed=feeRows.find(r=>r.status==="draft"||r.status==="approved");
  const contracted=serviceProfitability(feeRows,costs.data??[]);
  const activeFee=feeRows.some(r=>r.status==="active");
  const estimate=proposed?.fee_cents??(activeFee?contracted.fee:null);
  const budget=proposed?proposed.budget_cents==null||proposed.overhead_cents==null?null:Number(proposed.budget_cents)+Number(proposed.overhead_cents):activeFee?contracted.budget:null;
  const profit=estimate==null||budget==null?null:Number(estimate)-budget;
  const service=(code:typeof engagement.service_codes[number])=>engagement.service_codes.includes(code);
  const readiness=[
    {name:"RFP documents",href:"/intake",current:verifiedDocs,total:documentRows.length,empty:"Review the RFP or site information"},
    ...(service("engineering")||service("production")?[{name:"Engineering",href:"/engineering",current:rows.filter(r=>r.status==="issued").length,total:rows.length,empty:"Prepare the deliverable register"}]:[]),
    ...(service("permitting")?[{name:"Permitting",href:"/permits",current:permitRows.filter(p=>["approved","closed"].includes(p.status)).length,total:permitRows.length,empty:"Identify applicable authorities"},{name:"Interconnection",href:"/interconnection",current:authorizedCases,total:utilityRows.length,empty:"Utility and capacity require verification"}]:[]),
    ...(service("sourcing")?[{name:"Procurement",href:"/preaward-sourcing",current:procurement.data?.filter(p=>p.status==="reviewed").length??0,total:procurement.data?.length??0,empty:"Retain reviewed packages and quotes"}]:[])
  ];
  const tasks=(schedule.data?.forecast??[]).filter(t=>t.critical).sort((a,b)=>a.start.localeCompare(b.start)).slice(0,5);
  const pending=milestones.filter(m=>m.status!=="verified").sort((a,b)=>Number(b.status==="blocked")-Number(a.status==="blocked")||(a.due_on??"9999").localeCompare(b.due_on??"9999"));
  return <div className="space-y-5">
    <header className="flex flex-wrap justify-between gap-3"><div><p className="text-xs uppercase font-semibold tracking-widest text-muted-foreground">Command center</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">{name}</h1><p className="text-sm text-muted-foreground">{company?.data?.name??"Client pending"} · {[opportunity?.county,opportunity?.state].filter(Boolean).join(", ")||"Location pending"}</p></div><Link href={base+"/intake"} className="self-start rounded-md bg-foreground text-background px-4 py-2.5 text-sm font-medium">Review RFP intake <ArrowUpRight className="inline h-4 w-4"/></Link></header>
    <section className="rounded-xl border bg-card overflow-hidden"><div className="grid grid-cols-2 md:grid-cols-4 divide-x p-4"><div className="px-3"><p className="text-xs text-muted-foreground uppercase">Solar capacity</p><p className="text-xl font-semibold">{opportunity?.size_mw_dc!=null?opportunity.size_mw_dc+" MWdc":"Pending"}</p></div><div className="px-3"><p className="text-xs text-muted-foreground uppercase">Storage</p><p className="text-xl font-semibold">{opportunity?.size_mwh!=null?opportunity.size_mwh+" MWh":"Pending"}</p></div><div className="px-3"><p className="text-xs text-muted-foreground uppercase">Bid deadline</p><p className="text-xl font-semibold">{opportunity?.bid_due_date??"Pending"}</p></div><div className="px-3"><p className="text-xs text-muted-foreground uppercase">Feasibility</p><p className="text-xl font-semibold capitalize">{review.data?.decision??"Pending"}</p></div></div><div className="grid grid-cols-2 md:grid-cols-4 gap-3 border-t bg-muted/20 p-4">{[{title:proposed?"Fee under review":"Active service fees",value:money(estimate)},{title:"Delivery budget",value:money(budget)},{title:"Estimated gross profit",value:money(profit)},{title:"Estimated margin",value:estimate&&profit!=null?(profit/estimate*100).toFixed(1)+"%":"Pending"}].map(x=><div key={x.title}><p className="text-xs text-muted-foreground">{x.title}</p><p className="text-xl font-semibold tabular-nums">{x.value}</p></div>)}</div></section>
    {(fee.error||costs.error||drawings.error||permits.error||review.error||schedule.error||procurement.error||finance.error||documents?.error||utility?.error)&&<p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">Some records could not be retrieved. Open the relevant workspace to verify its current status.</p>}
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{readiness.map(r=><Link key={r.href} href={base+r.href} className="rounded-xl border bg-card p-4 hover:border-blue-400"><div className="flex justify-between items-center"><h2 className="font-semibold text-sm">{r.name}</h2><ArrowUpRight className="h-4 w-4 text-muted-foreground"/></div><p className="mt-2 text-xl font-semibold">{r.total?r.current+" / "+r.total:"Pending"}</p>{r.total?<progress className="h-2 w-full accent-blue-600" value={r.current} max={r.total} aria-label={r.name+" progress"}/>:<p className="text-xs text-muted-foreground mt-1">{r.empty}</p>}</Link>)}</section>
    <div className="grid gap-4 xl:grid-cols-2">
      <section className="rounded-xl border bg-card p-4"><div className="flex justify-between"><h2 className="font-semibold">Feasibility findings</h2>{service("feasibility")&&<Link href={base+"/feasibility"} className="text-xs underline">Review findings</Link>}</div>{review.data?<><p className="mt-2 text-sm">{review.data.rationale}</p><div className="mt-3 grid grid-cols-2 gap-2">{review.data.scorecard.map(item=><div key={item.factor} className="rounded-lg border p-2"><div className="flex gap-2 items-center"><span className={"h-2.5 w-2.5 rounded-full "+({green:"bg-emerald-500",red:"bg-red-500",yellow:"bg-amber-500",unknown:"bg-slate-400"}[item.rating])}/><strong className="text-xs">{SCORECARD_FACTORS[item.factor]}</strong></div><p className="text-xs text-muted-foreground mt-1">{item.reason}</p></div>)}</div></>:<p className="mt-3 text-sm text-muted-foreground">No reviewed feasibility assessment is available.</p>}</section>
      <section className="rounded-xl border bg-card p-4"><div className="flex justify-between"><h2 className="font-semibold">Decision center</h2><Link href={base+"/delivery"} className="text-xs underline">Milestones</Link></div><div className="divide-y mt-2">{!documentRows.length&&<Link href={base+"/intake"} className="flex gap-2 items-center py-3 text-sm"><AlertTriangle className="h-4 w-4 text-amber-600"/> Review incoming source documents</Link>}{pending.slice(0,5).map(row=><Link href={base+"/delivery"} key={row.milestone_key} className="flex gap-2 py-3 text-sm"><Clock className="h-4 w-4 text-muted-foreground shrink-0"/><span><strong>{row.label}</strong><span className="block text-xs text-muted-foreground">{label(row.status)} · {row.due_on??"Date pending"} · {row.assigned_to??"Unassigned"}</span></span></Link>)}{!pending.length&&<p className="text-sm text-muted-foreground py-3">No open milestone records.</p>}</div></section>
    </div>
    <section className="rounded-xl border bg-card p-4"><div className="flex justify-between"><h2 className="font-semibold">Critical schedule activities</h2><Link href={base+"/precon-schedule"} className="text-xs underline">Open schedule</Link></div>{tasks.length?<div className="mt-3 divide-y">{tasks.map(t=><div className="flex flex-wrap justify-between gap-2 py-2 text-sm" key={t.code}><span>{t.label}</span><span className="tabular-nums text-muted-foreground">{t.start} — {t.finish}</span></div>)}</div>:<p className="mt-3 text-sm text-muted-foreground">Build and review an integrated schedule to identify critical activities.</p>}{finance.data&&<p className="border-t mt-3 pt-3 text-sm">Reviewed {finance.data.perspective} financial scenario: {money(finance.data.owner_budget_cents)}</p>}</section>
  </div>;
}

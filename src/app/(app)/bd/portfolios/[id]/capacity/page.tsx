import Link from "next/link";
import {notFound} from "next/navigation";
import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {guardCapability} from "@/lib/roles-server";
import {ENTITLEMENT_UNITS,capacityPeriod,roleCostTotal} from "@/lib/retainer-capacity";
import type {PortfolioDeliverySite} from "@/lib/portfolio-delivery";
import {formatCurrency} from "@/lib/format";
import {ActionForm} from "../../../_components/action-form";
import {Card,Empty} from "../../../_components/fields";
import {addEntitlement,addAllocation,recordUsage,saveTeamAvailability,recordRoleCost} from "./actions";

const control="mt-1 block w-full rounded-md border bg-background p-2 text-sm";
function Input({name,label,type="text",required=false,min,step,defaultValue}:{name:string;label:string;type?:string;required?:boolean;min?:string;step?:string;defaultValue?:string}){
 return <label className="text-sm">{label}<input name={name} type={type} required={required} min={min} step={step} defaultValue={defaultValue} className={control}/></label>;
}

export default async function CapacityPage({params,searchParams}:{params:{id:string};searchParams:{company?:string;period?:string}}){
 await guardCapability("transferBdToProject");
 const company=searchParams.company==="AHC"?"AHC":"AMH",month=/^\d{4}-(0[1-9]|1[0-2])$/.test(searchParams.period??"")?searchParams.period!:new Date().toISOString().slice(0,7);
 const db=bdClient(createClient());
 const [portfolio,siteResult,fees,team]=await Promise.all([
  db.from("bd_portfolios").select("id,name").eq("id",params.id).maybeSingle(),
  db.rpc("portfolio_delivery_snapshot",{p_portfolio:params.id,p_company:company}),
  db.from("service_fee_revisions").select("*").eq("portfolio_id",params.id).eq("mode","retainer"),
  db.rpc("service_team_capacity_snapshot",{p_company:company,p_period:month+"-01"}),
 ]);
 if(!portfolio.data)notFound();
 if(siteResult.error||!Array.isArray(siteResult.data)||fees.error||team.error)return <Card><Empty>Portfolio capacity unavailable.</Empty></Card>;
 const sites=(siteResult.data as unknown as PortfolioDeliverySite[]).filter(s=>s.engagement_id);
 const siteNames=new Map(sites.map(s=>[s.engagement_id!,s.name]));
 const scopedFees=fees.data.filter(f=>siteNames.has(f.engagement_id)),active=scopedFees.filter(f=>f.status==="active"),feeIds=scopedFees.map(f=>f.id);
 const entitlements=feeIds.length?await db.from("service_retainer_entitlements").select("*").in("fee_revision_id",feeIds):null;
 if(entitlements?.error)return <Card><Empty>Entitlements unavailable.</Empty></Card>;
 const plans=entitlements?.data??[],ids=plans.map(e=>e.id);
 const usage=ids.length?await db.from("service_retainer_usage").select("*").in("entitlement_id",ids).eq("period_month",month+"-01"):null;
 if(usage?.error)return <Card><Empty>Usage records unavailable.</Empty></Card>;
 const taskIds=(usage?.data??[]).filter(row=>row.planned_units!==null).map(row=>row.id);const roleCosts=taskIds.length?await db.from("service_retainer_role_costs").select("*").in("plan_id",taskIds):null;
 if(roleCosts?.error)return <Card><Empty>Role economics unavailable.</Empty></Card>;
 return <main className="space-y-5">
  <Link href={"/bd/portfolios/"+params.id+"/report?company="+company} className="text-sm underline">Delivery report</Link>
  <h1 className="text-2xl font-semibold">{portfolio.data.name} · Capacity</h1>
  <form className="flex flex-wrap items-end gap-3">
   <label className="text-sm">Operating company<select name="company" className={control} defaultValue={company}><option>AMH</option><option>AHC</option></select></label>
   <Input name="period" label="Period" type="month" defaultValue={month} required/>
   <button className="rounded border px-3 py-2 text-sm">View period</button>
  </form>
  <Link href={`/bd/portfolios/${params.id}/capacity/client?company=${company}&period=${month}`} className="inline-block rounded border px-3 py-2 text-sm">Download client capacity CSV</Link>
  <Card title="Company team availability">
   {team.data.length?<div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left border-b">{["Responsible party","Available hours","Forecast hours","Recorded human hours","Remaining known hours","Tasks with unknown hours"].map(label=><th key={label} className="p-2">{label}</th>)}</tr></thead>
   <tbody>{team.data.map(row=>{
    const remaining=row.available_hours===null?null:Number(row.available_hours)-Number(row.forecast_hours??0)-Number(row.recorded_human_hours??0);
    return <tr key={row.person} className="border-b"><td className="p-2">{row.person}</td><td className="p-2">{row.available_hours??"Unknown"}</td><td className="p-2">{row.forecast_hours??"Unreported"}</td><td className="p-2">{row.recorded_human_hours??"Unreported"}</td><td className={"p-2 "+(remaining!==null&&remaining<0?"text-destructive font-semibold":"")}>{remaining===null?"Unknown":remaining.toFixed(2)}</td><td className="p-2">{row.unknown_tasks}</td></tr>;
   })}</tbody></table></div>:<Empty>No team availability or assignments in this period.</Empty>}
   <details className="rounded border p-3"><summary className="cursor-pointer text-sm">Record team availability revision</summary>
    <ActionForm action={saveTeamAvailability.bind(null,params.id,company)} submitLabel="Record availability">
     <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      <Input name="person" label="Team member" required/><Input name="period" label="Period" type="month" required defaultValue={month}/>
      <Input name="revision" label="Revision" type="number" min="1" required/><Input name="hours" label="Available hours" type="number" min="0" step=".01" required/><Input name="source" label="Availability evidence URL" type="url" required/>
     </div>
    </ActionForm>
   </details>
  </Card>
  <Card title="Contracted entitlement and workload">
   {!plans.length?<Empty>No configured retainer entitlements.</Empty>:plans.map(entitlement=>{
    const fee=scopedFees.find(f=>f.id===entitlement.fee_revision_id)!;
    const period=capacityPeriod(entitlement,usage?.data??[],month+"-01");
    return <article key={entitlement.id} className="space-y-4 rounded-md border p-3">
     <h2 className="font-semibold">{entitlement.unit} · {fee.revision} · {fee.status}</h2>
     <div className="grid grid-cols-3 gap-3 text-sm">
      <div><p className="text-muted-foreground">Monthly entitlement</p><strong>{entitlement.monthly_limit}</strong></div>
      <div><p className="text-muted-foreground">Allocated / actual</p><strong>{period.used}</strong></div>
      <div><p className="text-muted-foreground">Remaining</p><strong className={period.remaining<0?"text-destructive":""}>{period.remaining}</strong></div>
     </div>
     <p className="text-sm">Term starts {entitlement.starts_month.slice(0,7)} · {fee.term_months} months · <a href={entitlement.agreement_url} className="underline">Capacity agreement</a></p>
     {period.plans.map(({plan,actual})=><details key={plan.id} className="rounded border p-3 text-sm">
      <summary className="cursor-pointer">{siteNames.get(plan.engagement_id)??"Portfolio engagement"} · {plan.task} · {actual?actual.actual_units:plan.planned_units} {entitlement.unit}</summary>
      <p className="mt-2">{plan.assigned_to} · Due {plan.due_on??"Unassigned"} · {actual?"Actual recorded":"Planned"}</p>
      <p>Estimated traditional hours {plan.traditional_hours??"Unknown"} · Estimated assisted hours {plan.assisted_hours??"Unknown"}</p>
      <a href={plan.source_url} className="underline">Assignment source</a>
      {actual&&<><a href={actual.source_url} className="ml-4 underline">Actual evidence</a><p>Actual human hours {actual.actual_human_hours??"Unreported"} · Completed {actual.completed_on??"Unreported"} · Rework rounds {actual.rework_rounds??"Unreported"}</p></>}
      {!actual&&fee.status==="active"&&<ActionForm action={recordUsage.bind(null,params.id,entitlement.id,plan.id)} submitLabel="Record actual usage">
       <div className="grid gap-3 sm:grid-cols-2"><Input name="units" label={"Actual "+entitlement.unit} type="number" min="0" step={entitlement.unit==="hours"?".01":"1"} required/><Input name="source" label="Actual evidence URL" type="url" required/><Input name="reference" label="Unique evidence reference" required/><Input name="overage" label="Overage approval URL if needed" type="url"/><Input name="actual_hours" label="Actual human hours" type="number" min="0" step=".01"/><Input name="completed_on" label="Completion date" type="date"/><Input name="rework_rounds" label="Rework rounds" type="number" min="0"/></div>
      </ActionForm>}
      <div className="mt-3 space-y-2 rounded border p-3"><h3 className="font-medium">Role-level task economics</h3>
       {(()=>{const rows=(roleCosts?.data??[]).filter(row=>row.plan_id===plan.id),totals=roleCostTotal(rows);return <><p>Traditional basis {rows.some(r=>r.phase==="plan")?formatCurrency(totals.traditionalCents/100):"Unknown"} · Assisted basis {rows.some(r=>r.phase==="plan")?formatCurrency(totals.assistedCents/100):"Unknown"} · Actual labor {rows.some(r=>r.phase==="actual")?formatCurrency(totals.actualCents/100):"Unreported"}</p>{rows.map(row=><p key={row.id}>{row.role_name} · {row.phase} · {row.phase==="plan"?`${row.traditional_hours} / ${row.assisted_hours} hours`: `${row.actual_hours} hours`} · <a href={row.evidence_url} className="underline">Evidence</a></p>)}</>;})()}
       {(["plan",...(actual?["actual"]:[])] as ("plan"|"actual")[]).map(phase=><details key={phase}><summary className="cursor-pointer">Record {phase==="plan"?"role cost forecast":"reviewed actual role cost"}</summary><ActionForm action={recordRoleCost.bind(null,params.id,entitlement.id,plan.id,phase)} submitLabel={phase==="plan"?"Save role forecast":"Post reviewed role actual"}><div className="grid gap-2 sm:grid-cols-2"><Input name="role" label="Labor role" required/>{phase==="plan"?<><Input name="traditional" label="Traditional hours" type="number" min="0" step=".01" required/><Input name="assisted" label="Assisted hours" type="number" min="0" step=".01" required/></>:<><Input name="actual" label="Actual human hours" type="number" min="0" step=".01" required/><Input name="posted_on" label="Actual cost date" type="date" required/></>}<Input name="rate" label="Reviewed burdened hourly rate ($)" type="number" min="0" step=".01" required/><Input name="rate_source" label="Rate source URL" type="url" required/><Input name="evidence" label="Task cost or time evidence URL" type="url" required/><Input name="reference" label="Unique cost evidence reference" required/></div><label className="flex gap-2"><input type="checkbox" name="confirm" required/> Review hours, rate and evidence{phase==="actual"?" and post or link the exact ledger cost":""}.</label></ActionForm></details>)}
      </div>
     </details>)}
     {fee.status==="active"&&<details className="rounded border p-3"><summary className="cursor-pointer text-sm font-semibold">Allocate capacity</summary>
      <ActionForm action={addAllocation.bind(null,params.id,entitlement.id)} submitLabel="Save planned allocation">
       <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="text-sm">Engagement<select name="engagement" className={control} required><option value="">Choose site</option>{sites.map(s=><option key={s.id} value={s.engagement_id!}>{s.name}</option>)}</select></label>
        <Input name="period" label="Period" type="month" defaultValue={month} required/>
        <Input name="task" label="Contracted task" required/><Input name="assigned_to" label="Responsible party" required/><Input name="due" label="Due date" type="date"/>
        <Input name="units" label={"Planned "+entitlement.unit} type="number" step={entitlement.unit==="hours"?".01":"1"} required/>
        <Input name="traditional" label="Estimated traditional hours" type="number" min="0" step=".01"/><Input name="assisted" label="Estimated assisted hours" type="number" min="0" step=".01"/>
        <Input name="source" label="Scope evidence URL" type="url" required/><Input name="reference" label="Unique evidence reference" required/><Input name="overage" label="Overage approval URL if needed" type="url"/>
       </div>
      </ActionForm>
     </details>}
    </article>;
   })}
  </Card>
  <Card title="Configure monthly entitlement">
   {!active.length?<Empty>Activate an approved signed portfolio retainer through the existing fee workflow first.</Empty>:
    <ActionForm action={addEntitlement.bind(null,params.id)} submitLabel="Record contracted entitlement">
     <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <label className="text-sm">Active retainer<select name="fee" className={control} required><option value="">Choose retainer</option>{active.map(f=><option key={f.id} value={f.id}>{f.revision} · {formatCurrency(Number(f.fee_cents)/100)} term fee</option>)}</select></label>
      <label className="text-sm">Entitlement unit<select name="unit" className={control}>{ENTITLEMENT_UNITS.map(u=><option key={u}>{u}</option>)}</select></label>
      <Input name="limit" label="Monthly limit" type="number" min=".01" step=".01" required/><Input name="start" label="Start month" type="month" required/><Input name="agreement" label="Signed entitlement evidence URL" type="url" required/>
     </div>
    </ActionForm>}
  </Card>
 </main>;
}

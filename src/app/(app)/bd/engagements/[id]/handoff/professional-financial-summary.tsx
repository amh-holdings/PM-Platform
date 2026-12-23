import Link from "next/link";
import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {formatCurrency} from "@/lib/format";
import {serviceProfitability,FEE_PURPOSES} from "@/lib/service-fees";
import {Card,Empty} from "../../../_components/fields";
export async function ProfessionalFinancialSummary({id}:{id:string}){
 const db=bdClient(createClient()),[fees,costs]=await Promise.all([
  db.from("service_fee_revisions").select("*").eq("engagement_id",id).neq("status","superseded").order("created_at",{ascending:false}),
  db.from("service_actual_costs").select("*").eq("engagement_id",id),
 ]);
 const money=(cents:number)=>formatCurrency(cents/100);
 if(fees.error||costs.error)return <Card title="Professional services finance"><Empty>Professional service financial records unavailable.</Empty></Card>;
 const active=fees.data.filter(row=>row.status==="active"),pending=fees.data.filter(row=>row.status!=="active"&&row.purpose!=="free_screen");
 const totals=serviceProfitability(fees.data,costs.data),activeCostKnown=active.length>0&&active.every(row=>row.budget_cents!==null&&row.overhead_cents!==null);
 return <Card title="Professional services finance"><div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">{[["Active service fees",active.length?money(totals.fee):"Pending"],["Estimated delivery cost",activeCostKnown?money(totals.budget):"Pending"],["Estimated gross profit",activeCostKnown?money(totals.fee-totals.budget):"Pending"],["Estimated margin",activeCostKnown&&totals.fee>0?`${((totals.fee-totals.budget)/totals.fee*100).toFixed(1)}%`:"Pending"],["Actual recorded costs",money(totals.actual)]].map(([label,value])=><div key={label} className="rounded border p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-lg font-semibold tabular-nums">{value}</p></div>)}</div>{pending.length>0&&<details className="mt-3 rounded border p-3 text-sm"><summary className="cursor-pointer font-medium">Proposed fee scenarios</summary><div className="mt-3 divide-y">{pending.map(row=><div key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span>{row.revision} · {FEE_PURPOSES[row.purpose]} · {row.status}</span><strong>{money(Number(row.fee_cents))}</strong></div>)}</div></details>}<p className="mt-3 text-sm text-muted-foreground">Client service billing dates and deposits depend on the reviewed agreement. Record actual delivery costs and retain pricing revisions in the fee workspace.</p><Link className="mt-2 block text-sm underline" href={`/bd/engagements/${id}/fees`}>Review professional fees, labor costs and signed evidence</Link></Card>;
}

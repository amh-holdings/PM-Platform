import Link from "next/link";
import {notFound} from "next/navigation";
import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {preawardCashflow} from "@/lib/preaward-financial";
import {formatCurrency} from "@/lib/format";
import {ActionForm} from "../../../_components/action-form";
import {Card,Empty} from "../../../_components/fields";
import {saveFinancialVersion,freezeHandoff} from "./actions";
import SovRows from "./sov-rows";

const control="mt-1 block w-full rounded-md border bg-background p-2 text-sm";
const cash=(cents:number)=>formatCurrency(Number(cents)/100);
function Input({name,label,type="text",min,step}:{name:string;label:string;type?:string;min?:string;step?:string}){
 return <label className="text-sm">{label}<input name={name} type={type} min={min} step={step} required className={control}/></label>;
}

export default async function HandoffPage({params}:{params:{id:string}}){
 const db=bdClient(createClient());
 const [engagement,finance,handoffs]=await Promise.all([
  db.from("service_engagements").select("service_codes,opportunity_id").eq("id",params.id).maybeSingle(),
  db.from("preaward_financial_versions").select("*").eq("engagement_id",params.id).order("created_at",{ascending:false}),
  db.from("preaward_handoff_versions").select("*").eq("engagement_id",params.id).order("created_at",{ascending:false}),
 ]);
 if(!engagement.data?.service_codes.some(code=>code==="sourcing"||code==="reporting"))notFound();
 if(finance.error||handoffs.error)return <Card><Empty>Pre-award finance workspace unavailable.</Empty></Card>;
 const opportunity=engagement.data.opportunity_id;
 return <main className="space-y-5">
  <Link href={"/bd/engagements/"+params.id} className="text-sm underline">Engagement dashboard</Link>
  <h1 className="text-2xl font-semibold">Pre-award finance and handoff</h1>
  <p className="text-sm text-muted-foreground">Owner construction planning budget and payout assumptions are separate from AMH service fees.</p>
  <div className="flex flex-wrap gap-4 text-sm">{opportunity&&<><Link className="underline" href={"/bd/opportunities/"+opportunity+"/bid-sheet"}>Estimate</Link><Link className="underline" href={"/bd/opportunities/"+opportunity+"/sourcing"}>Procurement and sourcing</Link><Link className="underline" href={"/bd/opportunities/"+opportunity+"/proposals"}>Proposal review</Link></>}</div>
  <Card title="Reviewed financial scenarios">
   {!finance.data.length?<Empty>No pre-award financial scenarios.</Empty>:finance.data.map(version=>{
    const flow=preawardCashflow(version);
    return <details key={version.id} className="rounded border p-3">
     <summary className="cursor-pointer font-medium">{version.revision} · {version.perspective} · {cash(version.owner_budget_cents)}</summary>
     <div className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
      <div><p className="text-muted-foreground">Owner cash receipts</p><strong>{cash(flow.ownerCents)}</strong></div><div><p className="text-muted-foreground">Forecast payouts</p><strong>{cash(flow.costCents)}</strong></div><div><p className="text-muted-foreground">Peak negative cash</p><strong>{cash(flow.peakNegative)}</strong></div>
     </div>
     <div className="mt-3 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left">{["Month","Owner cash in","Cash out","Cumulative balance"].map(h=><th className="p-2" key={h}>{h}</th>)}</tr></thead><tbody>{flow.rows.map(row=><tr key={row.month} className="border-b"><td className="p-2">{row.month.slice(0,7)}</td><td className="p-2">{cash(row.owner)}</td><td className="p-2">{cash(row.cost)}</td><td className="p-2">{cash(row.balance)}</td></tr>)}</tbody></table></div>
     <p className="mt-2 text-xs text-muted-foreground">Monthly payment-term approximation. Retainage released in {version.retainage_release_month.slice(0,7)}.</p>
     <div className="flex flex-wrap gap-3 text-sm"><a className="underline" href={version.schedule_source}>Schedule basis</a><a className="underline" href={version.budget_source}>Budget source</a><a className="underline" href={version.review_source}>Review evidence</a></div>
    </details>;
   })}
  </Card>
  <Card title="New financial scenario">
   <ActionForm action={saveFinancialVersion.bind(null,params.id)} submitLabel="Freeze reviewed scenario">
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
     <Input name="revision" label="Revision"/><label className="text-sm">Perspective<select name="perspective" className={control}><option value="epc">EPC construction estimate</option><option value="developer">Developer independent cost plan</option></select></label>
     <Input name="owner_budget" label="Owner construction budget ($)" type="number" min="0" step=".01"/>
     <Input name="owner_terms" label="Owner payment terms (days)" type="number" min="0"/>
     <Input name="owner_retainage" label="Owner retainage (%)" type="number" min="0" step=".01"/>
     <Input name="retainage_month" label="Retainage release month" type="month"/>
     <Input name="schedule_source" label="Schedule basis URL" type="url"/><Input name="budget_source" label="Owner budget basis URL" type="url"/><Input name="review_source" label="Scenario review evidence URL" type="url"/>
    </div>
    <SovRows/>
   </ActionForm>
  </Card>
  <Card title="Frozen handoff reviews">
   {!handoffs.data.length?<Empty>No handoff review records.</Empty>:handoffs.data.map(h=><article key={h.id} className="rounded-md border p-3 text-sm">
    <h2 className="font-semibold">{h.revision} · {h.recipient} · {h.snapshot.readiness==="blocked"?"Blocked":"Reviewed package"}</h2>
    <p>Open milestones {h.snapshot.pending_milestones} · Drawings {h.snapshot.pending_drawings} · Permits {h.snapshot.pending_permits} · Utility {h.snapshot.pending_utility} · Risks {h.snapshot.open_risks}</p>
    <p>{h.snapshot.proposal_ready?"Owner budget basis reviewed":"Owner proposal approval required"}</p>
    <p className="whitespace-pre-wrap">{h.client_summary}</p>
    <a className="underline" href={"/bd/engagements/"+params.id+"/handoff/"+h.id+"/export"}>Download owner-facing manifest</a>
   </article>)}
   {finance.data.length>0&&<ActionForm action={freezeHandoff.bind(null,params.id)} submitLabel="Freeze handoff review">
    <div className="grid gap-3 sm:grid-cols-2">
     <Input name="handoff_revision" label="Handoff revision"/><Input name="recipient" label="Intended recipient"/>
     <label className="text-sm">Financial version<select name="finance" className={control} required>{finance.data.map(v=><option key={v.id} value={v.id}>{v.revision} · {v.perspective}</option>)}</select></label>
     <Input name="scope_review" label="Scope review evidence" type="url"/><Input name="drawing_review" label="Drawing / permit review evidence" type="url"/>
     <Input name="procurement_review" label="Procurement review evidence" type="url"/><Input name="risk_review" label="Risk and open-item review evidence" type="url"/>
    </div><label className="text-sm">Owner-facing summary and open items<textarea name="client_summary" required maxLength={3000} className={control}/></label>
   </ActionForm>}
  </Card>
 </main>;
}

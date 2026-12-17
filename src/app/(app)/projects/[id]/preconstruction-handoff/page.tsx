import { notFound } from "next/navigation";
import { guardCapability, readDbRole } from "@/lib/roles-server";
import { createClient } from "@/lib/supabase/server";
import { bdClient } from "@/lib/bd-db";
import type { Json } from "@/lib/database.types";
import { isReferenceBidder } from "@/lib/bid-sheet";
import { formatCurrency } from "@/lib/format";
import { Input } from "@/components/ui/input";
import { ActionForm } from "../../../bd/_components/action-form";
import { Card,Empty,TextLink,Field } from "../../../bd/_components/fields";
import { applyHandoff, createHandoffProcurementDraft } from "./actions";

type Obj={ [key:string]:Json|undefined };
function obj(v:Json|undefined):Obj{return v&&typeof v==="object"&&!Array.isArray(v)?v:{};}
function rows(v:Json|undefined):Obj[]{return Array.isArray(v)?v.map(obj):[];}
export default async function HandoffPage({params}:{params:{id:string}}){
 await guardCapability("viewCosts");
 const db=bdClient(createClient());
 const result=await db.from("bd_project_handoffs").select("*").eq("project_id",params.id).maybeSingle();
 if(result.error)return <Card><Empty>Handoff data unavailable. Check migration 0111 and access.</Empty></Card>;
 const h=result.data;if(!h)notFound();
 const p=obj(h.package),o=obj(p.opportunity),proposal=obj(p.approved_proposal),snap=obj(proposal.snapshot),rollup=obj(snap.rollup),bid=obj(p.awarded_bid);
 const records=rows(p.registers),tasks=rows(p.tasks),milestones=records.filter(r=>r.kind==="milestone"&&r.status!=="complete"&&r.due_date);
 const reviewer=(await readDbRole())==="phil";
 const imported=reviewer?await db.from("bd_handoff_procurement_drafts")
   .select("bidder_id,order_id").eq("project_id",params.id):null;
 const importedByBidder=new Map((imported?.data??[]).map(draft=>[draft.bidder_id,draft.order_id]));
 const bidders=rows(snap.bidders);
 const estimateLines=rows(snap.lines);
 const budget=h.proposal_draft_id?await db.rpc("bd_handoff_budget_rows",{p_rollup:rollup}):null;
 return <div className="space-y-6"><div><TextLink href={`/projects/${params.id}/costs`}>Project costs</TextLink><h1 className="mt-2 text-2xl font-semibold">Preconstruction handoff</h1><p className="text-sm text-muted-foreground">{String(o.name??"Project")} / award basis and supporting package frozen at transfer.</p><TextLink href={`/bd/opportunities/${h.opportunity_id}`}>Source opportunity</TextLink></div>
 <Card title="Award basis"><div className="grid gap-3 sm:grid-cols-3 text-sm"><div>Executed contract<br/><strong>{formatCurrency(Number(p.executed_contract_value??0))}</strong></div><div>Selected submitted bid<br/><strong>{bid.price!=null?formatCurrency(Number(bid.price)):"Not recorded"}</strong></div><div>Frozen buy-side cost incl. reserves<br/><strong>{rollup.sell!=null&&rollup.profit!=null?formatCurrency(Number(rollup.sell)-Number(rollup.profit)):"No approved cost snapshot"}</strong></div></div>{bid.proposal_url&&typeof bid.proposal_url==="string"&&/^https?:\/\//i.test(bid.proposal_url)&&<p className="mt-3"><a href={bid.proposal_url} className="underline text-sm" target="_blank" rel="noreferrer">Awarded proposal document</a></p>}{bid.exclusions&&<p className="mt-3 text-sm whitespace-pre-wrap">Exclusions: {String(bid.exclusions)}</p>}</Card>
 <Card title="Cost baseline review">{h.budget_applied_at?<Empty>Budget imported. Review actual cost codes on the Costs page.</Empty>:budget?.error?<Empty>Frozen budget unavailable.</Empty>:!budget?.data?.length?<Empty>No frozen buy-side cost basis. Build the cost budget from verified source records instead of treating sell-price lines as cost.</Empty>:<ActionForm action={applyHandoff.bind(null,params.id,"budget")} submitLabel="Import reviewed cost baseline"><p className="text-sm text-muted-foreground">Map each cost bucket to an actual chart-of-accounts code. No existing cost codes will be overwritten. Profit is excluded; reserve and overhead placement require review. No invoices, commitments or payment records are created.</p><div className="grid gap-3">{budget.data.map(r=><div key={r.key} className="grid items-end gap-2 border-b pb-3 sm:grid-cols-2"><div className="text-sm">{r.label} / {r.category}<br/><strong>{formatCurrency(Number(r.amount))}</strong></div><Field label="Approved cost code" htmlFor={`map_${r.key}`} required><Input id={`map_${r.key}`} name={`map_${r.key}`} required/></Field></div>)}</div><label className="flex items-start gap-2 text-sm"><input type="checkbox" name="confirm" required/> I reviewed the entire cost mapping and confirmed the project is ready for its starting cost baseline.</label></ActionForm>}</Card>
 <Card title="Schedule milestone review">{h.milestones_applied_at?<Empty>Selected milestones imported. Review and connect schedule logic before setting a contractual baseline.</Empty>:!milestones.length?<Empty>No outstanding planned milestones in this package.</Empty>:<ActionForm action={applyHandoff.bind(null,params.id,"milestones")} submitLabel="Import selected milestones"><p className="text-sm text-muted-foreground">Enter a unique top-level numeric WBS code to import a milestone; leave blank to omit it. These are planning dates, not contractual constraints. Existing schedules are protected.</p>{milestones.map(r=><div key={String(r.id)} className="grid gap-2 border-b pb-3 sm:grid-cols-2 text-sm"><div>{String(r.title)} / {String(r.due_date)}</div><Field label="WBS code" htmlFor={`map_${r.id}`}><Input id={`map_${r.id}`} name={`map_${r.id}`} inputMode="numeric" pattern="[0-9]+"/></Field></div>)}<label className="flex items-start gap-2 text-sm"><input type="checkbox" name="confirm" required/> I reviewed the selected planned dates and will validate schedule dependencies.</label></ActionForm>}</Card>
 <Card title="Supporting records and open work">{!records.length&&!tasks.length?<Empty>No supporting register entries or tasks were recorded.</Empty>:<div className="divide-y">{records.map(r=><div key={String(r.id)} className="py-2 text-sm"><strong>{String(r.kind)} / {String(r.title)}</strong><div className="text-muted-foreground">{String(r.status)} {String(r.due_date??"")}</div>{r.notes&&<p className="whitespace-pre-wrap">{String(r.notes)}</p>}{typeof r.source_url==="string"&&/^https?:\/\//i.test(r.source_url)&&<a href={r.source_url} target="_blank" rel="noreferrer" className="underline">Source</a>}</div>)}{tasks.map(t=><div key={String(t.id)} className="py-2 text-sm">{String(t.title)} / {String(t.status)} / {String(t.due_date)}</div>)}</div>}</Card>
 <Card title="Vendor / procurement basis">
  <p className="text-sm text-muted-foreground">Review the carried quote scope against its source before opening an unsigned draft in Procurement.</p>
  <div className="mt-3 divide-y">
   {bidders.map(b=>{
    const id=String(b.id),name=String(b.name),order=importedByBidder.get(id);
    const explicitlyCarried=b.carried===true||estimateLines.some(line=>line.carry_bidder_id===id);
    if(!explicitlyCarried||isReferenceBidder(name))return null;
    const source=typeof b.proposal_url==="string"&&/^https?:\/\//i.test(b.proposal_url)?b.proposal_url:"";
    return <details key={id} className="py-3 text-sm" open={!!order}>
     <summary className="cursor-pointer font-medium">{String(b.section)} / {name}</summary>
     {b.exclusions&&<p className="mt-2 text-muted-foreground">{String(b.exclusions)}</p>}
     {order?<TextLink href={`/projects/${params.id}/procurement/${order}`}>Open imported procurement draft</TextLink>
      :reviewer&&<ActionForm action={createHandoffProcurementDraft.bind(null,params.id,id)} submitLabel="Create procurement draft">
       <p className="text-xs text-muted-foreground">The draft uses the frozen included quote lines. Review excluded scope, plugs, materials, taxes and freight before commitment.</p>
       <Field label="Verified buy-side quote URL" htmlFor={`quote_${id}`} required>
        <Input id={`quote_${id}`} name="quote_source" type="url" defaultValue={source} maxLength={1000} required/>
       </Field>
       <Field label="Reviewed scope basis" htmlFor={`review_${id}`} required>
        <Input id={`review_${id}`} name="review_note" maxLength={2000} required/>
       </Field>
       <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="confirm" required/> I reviewed the vendor, quoted scope and quoted amounts.
       </label>
      </ActionForm>}
    </details>;
   })}
  </div>
  <TextLink href={`/projects/${params.id}/procurement`}>Open procurement</TextLink>
 </Card>
 </div>;
}

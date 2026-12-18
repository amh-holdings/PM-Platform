import { createClient } from "@/lib/supabase/server";
import { readDbRole } from "@/lib/roles-server";
import { takeoffClient } from "@/lib/takeoff-db";
import { CATALOG } from "@/lib/bid-sheet";
import { calculateAssembly, primaryUnit, outputUnit, type AssemblyKind } from "@/lib/bd-quantity-assemblies";
import { Input } from "@/components/ui/input";
import { ActionForm } from "../../../_components/action-form";
import { Card, Empty, Field, Select, TextArea } from "../../../_components/fields";
import { saveAssembly, recordCandidate } from "./assembly-actions";

export async function AssemblyLibrary({opportunityId}:{opportunityId:string}){
 if(await readDbRole()!=="phil")return null;
 const db=takeoffClient(createClient());
 const company=await db.rpc("opportunity_operating_company",{p_opportunity:opportunityId});
 if(company.error||!company.data)return <Card title="Reusable quantity assemblies"><Empty>Operating company unavailable.</Empty></Card>;
 const [defs,items,history]=await Promise.all([
  db.from("bd_quantity_assemblies").select("*").eq("operating_company",company.data).order("name").order("revision",{ascending:false}).limit(500),
  db.from("takeoff_items").select("id,label,quantity,unit,updated_at,is_pay_item").eq("opportunity_id",opportunityId).eq("is_pay_item",true).order("label"),
  db.from("bd_quantity_candidates").select("*").eq("opportunity_id",opportunityId).order("reviewed_at",{ascending:false}).limit(200),
 ]);
 if(defs.error||items.error||history.error)return <Card title="Reusable quantity assemblies"><Empty>Assembly library unavailable. Verify migration 0117 and source quantity access.</Empty></Card>;
 const rows=defs.data??[],source=items.data??[],candidates=history.data??[];
 return <div className="space-y-4">
 <Card title="Reusable quantity assemblies">
 <p className="text-sm text-muted-foreground">{company.data} / Save source-linked formula revisions and review dependent quantities from the current takeoff. Candidate records are separate from carried quantities; a new specification requires a new revision.</p>
 <details className="mt-4 rounded-lg border p-4"><summary className="cursor-pointer font-medium">Save a reviewed assembly revision</summary>
 <ActionForm action={saveAssembly.bind(null,opportunityId)} submitLabel="Save immutable revision" className="mt-4 space-y-3">
 <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
 <Field label="Assembly name" htmlFor="assembly-name" required><Input id="assembly-name" name="name" maxLength={150} required/></Field>
 <Field label="Revision number" htmlFor="assembly-revision" required><Input id="assembly-revision" name="revision" type="number" min="1" step="1" defaultValue="1" required/></Field>
 <Field label="Estimate line" htmlFor="assembly-code" required><Select id="assembly-code" name="code" options={CATALOG.map(c=>({value:c.code,label:c.code+" "+c.name}))} blank="Select scope" required/></Field>
 <Field label="Formula" htmlFor="assembly-kind" required><Select id="assembly-kind" name="kind" options={[{value:"linear_volume",label:"LF × width (ft) × depth (in) / 324 → CY"},{value:"linear_area",label:"LF × width (ft) → SF"},{value:"area_volume",label:"SF × depth (in) / 324 → CY"},{value:"count_volume",label:"EA × width × length × depth (in) / 324 → CY"}]} required/></Field>
 {([{key:"width",label:"Width (ft) - linear or count"},{key:"length",label:"Length (ft) - count only"},{key:"depth",label:"Depth (in) - volume only"}]).map(x=><Field key={x.key} label={x.label} htmlFor={"assembly-"+x.key}><Input id={"assembly-"+x.key} name={x.key} type="number" min="0.000001" step="0.000001"/></Field>)}
 <Field label="Waste / allowance (%)" htmlFor="assembly-waste" required><Input id="assembly-waste" name="waste" type="number" min="0" max="100" step="0.0001" defaultValue="0" required/></Field>
 <Field label="Specification source URL" htmlFor="assembly-source" required><Input id="assembly-source" name="source" type="url" required/></Field>
 </div><p className="text-xs text-muted-foreground">Leave dimensions not used by the selected formula blank. No assumed specification dimensions are supplied.</p>
 <Field label="Review and scope notes" htmlFor="assembly-notes" required><TextArea id="assembly-notes" name="notes"/></Field>
 <label className="flex items-start gap-2 text-xs"><input type="checkbox" name="confirm" required/> I verified the source, units, scope and allowance.</label>
 </ActionForm></details>
 {!rows.length?<Empty>No reviewed reusable assemblies yet.</Empty>:<div className="mt-4 space-y-3">{rows.map(a=>{
 const def={kind:a.kind as AssemblyKind,widthFt:a.width_ft==null?null:Number(a.width_ft),depthIn:a.depth_in==null?null:Number(a.depth_in),lengthFt:a.length_ft==null?null:Number(a.length_ft),wastePct:Number(a.waste_pct)};
 const matches=source.flatMap(i=>{const n=Number(i.quantity),calc=i.quantity==null?null:calculateAssembly(def,n,i.unit);return calc?[{item:i,calc,n}]:[];});
 const latest=!rows.some(b=>b.name.trim().toLowerCase()===a.name.trim().toLowerCase()&&b.revision>a.revision);
 return <details key={a.id} className="rounded-lg border p-3"><summary className="cursor-pointer font-medium">{a.name} / rev {a.revision} / {a.estimate_code} {latest?"":"(prior revision)"}</summary>
 <div className="mt-3 space-y-3 text-sm"><p>{primaryUnit(def.kind)} to {outputUnit(def.kind)} / {a.waste_pct}% allowance / <a href={a.specification_url} target="_blank" rel="noreferrer" className="underline">Specification</a></p><p className="text-muted-foreground">{a.notes}</p>
 {!matches.length?<Empty>No compatible current pay-item measurement. Review takeoff sources first.</Empty>:matches.map(({item,calc,n})=>{
 const previous=candidates.find(c=>c.takeoff_item_id===item.id&&c.assembly_id===a.id);
 return <div key={item.id} className="rounded-md border p-3"><p className="font-medium">{item.label}</p><p className="mt-1 text-xs text-muted-foreground">{n} {item.unit} → {calc.quantity} {calc.unit} including allowance {previous?" / previous reviewed: "+previous.candidate_quantity+" "+previous.candidate_unit:""}</p>
 {previous&&<p className="text-xs">Change vs previous review: {(calc.quantity-Number(previous.candidate_quantity)).toFixed(4)} {calc.unit}</p>}
 <details className="mt-2"><summary className="cursor-pointer text-xs font-medium">Record reviewed candidate</summary><ActionForm action={recordCandidate.bind(null,opportunityId,a.id,item.id,n,item.updated_at)} submitLabel="Record review only" className="mt-3 space-y-2"><Field label="Review note" htmlFor={a.id+item.id+"-note"} required><TextArea id={a.id+item.id+"-note"} name="note"/></Field><label className="flex gap-2 text-xs"><input type="checkbox" name="confirm" required/> Confirm the source and scope without changing the estimate.</label></ActionForm></details></div>;
 })}</div></details>;
 })}</div>}
 </Card>
 <Card title="Reviewed candidate history">{!candidates.length?<Empty>No reviewed candidate records.</Empty>:<div className="space-y-2">{candidates.map(c=><div key={c.id} className="rounded border p-3 text-sm"><p className="font-medium">{rows.find(a=>a.id===c.assembly_id)?.name??"Retained assembly"} / {c.candidate_quantity} {c.candidate_unit}</p><p className="text-xs text-muted-foreground">{c.primary_quantity} {c.primary_unit} / {c.reviewed_at.slice(0,10)} / {c.review_note}</p></div>)}</div>}</Card>
 </div>;
}

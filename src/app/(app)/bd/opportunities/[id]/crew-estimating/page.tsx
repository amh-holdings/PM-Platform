import Link from "next/link";
import {notFound} from "next/navigation";
import {bdClient} from "@/lib/bd-db";
import {bidSheetClient,loadBidSheet} from "@/lib/bid-sheet-db";
import {createClient} from "@/lib/supabase/server";
import {guardCapability} from "@/lib/roles-server";
import {CREW_CATEGORIES,crewCalendarForecast} from "@/lib/crew-estimating";
import {MoneyInput} from "@/components/ui/money-input";
import {formatCurrency} from "@/lib/format";
import {ActionForm} from "../../../_components/action-form";
import {Card,Empty} from "../../../_components/fields";
import {addCrew,saveCrewEstimate,reviewCrewEstimate,publishCrewEstimate,selectCrewCarry,recordCrewFieldActual} from "./actions";

import ResourceFields from "./resource-fields";

const control="mt-1 block w-full rounded-md border bg-background p-2 text-sm";
function Input({name,label,type="text",required=false,step,min,defaultValue}:{name:string;label:string;type?:string;required?:boolean;step?:string;min?:string;defaultValue?:string}){
 return <label className="block text-sm">{label}<input name={name} type={type} required={required} step={step} min={min} defaultValue={defaultValue} className={control}/></label>;
}
const currency=(cents:number|null)=>cents===null?"Unknown":formatCurrency(Number(cents)/100);

export default async function CrewEstimatingPage({params}:{params:{id:string}}){
 await guardCapability("transferBdToProject");
 const supabase=createClient(),db=bdClient(supabase);
 const [opp,eng,sheet,estimates]=await Promise.all([
  db.from("bd_opportunities").select("name,project_id").eq("id",params.id).maybeSingle(),
  db.from("service_engagements").select("operating_company").eq("opportunity_id",params.id).maybeSingle(),
  loadBidSheet(bidSheetClient(supabase),params.id),
  db.from("crew_estimate_versions").select("*").eq("opportunity_id",params.id).order("created_at",{ascending:false}),
 ]);
 if(!opp.data)notFound();
 const projectEngagement=!eng.data&&opp.data.project_id?await db.from("service_engagements").select("operating_company").eq("project_id",opp.data.project_id).maybeSingle():null;
 if(eng.error||projectEngagement?.error||estimates.error||sheet.error)return <Card><Empty>Crew estimate workspace unavailable.</Empty></Card>;
 const company=eng.data?.operating_company??projectEngagement?.data?.operating_company??"AHC";
 const [crews,reviews,publications,actuals]=await Promise.all([
  db.from("crew_assembly_versions").select("*").eq("operating_company",company).order("name"),
  estimates.data.length?db.from("crew_estimate_reviews").select("*").in("estimate_id",estimates.data.map(e=>e.id)):Promise.resolve(null),
  estimates.data.length?db.from("crew_estimate_publications").select("*").in("estimate_id",estimates.data.map(e=>e.id)):Promise.resolve(null),
  estimates.data.length?db.from("crew_field_actual_evidence").select("*").in("estimate_id",estimates.data.map(e=>e.id)):Promise.resolve(null),
 ]);
 if(crews.error||reviews?.error||publications?.error||actuals?.error)return <Card><Empty>Crew library unavailable.</Empty></Card>;
 const approved=crews.data.filter(c=>c.reviewed);
 return <main className="space-y-5">
  <Link href={"/bd/opportunities/"+params.id+"/bid-sheet"} className="text-sm underline">Back to estimate</Link>
  <h1 className="text-2xl font-semibold">Crew-driven estimating</h1><p className="text-sm text-muted-foreground">{opp.data.name} · {company} · Planning scenarios</p>
  <Card title="Cost and duration candidates">
   {!estimates.data.length?<Empty>No crew estimates. Create from a reviewed crew basis and an existing bid line.</Empty>:estimates.data.map(e=>{
    const review=reviews?.data?.find(r=>r.estimate_id===e.id);
    const line=sheet.lines.find(l=>l.id===e.line_id);
    const publication=publications?.data?.find(p=>p.estimate_id===e.id);
    const published=Boolean(publication);
    const carried=publication&&line?.carry_bidder_id===publication.bidder_id;
    const forecast=crewCalendarForecast(e);
    const fieldEvidence=(actuals?.data??[]).filter(actual=>actual.estimate_id===e.id);
    return <article key={e.id} className="space-y-3 rounded border p-3">
      <h2 className="font-semibold">{line?.code} {line?.name} · {e.revision} · {review?"Reviewed":"Candidate"}</h2>
      <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">{[
       ["Self-perform quantity",e.self_quantity],["Subcontract quantity",Number(e.total_quantity)-Number(e.self_quantity)],
       ["Crew-days",Number(e.crew_days).toFixed(2)],["Ideal workdays",e.workdays],
       ["Labor",currency(e.labor_cents)],["Equipment",currency(e.equipment_cents)],["Material",currency(e.material_cents)],
       ["Direct total",currency(e.direct_cents)],["Schedule-driven GC",currency(e.gc_cents)],
       ["Combined cost",currency(Number(e.direct_cents)+Number(e.gc_cents))],
      ].map(([label,amount])=><div key={label}><p className="text-muted-foreground">{label}</p><strong className="tabular-nums">{amount}</strong></div>)}</div>
      <p className="whitespace-pre-wrap text-sm">{e.basis}</p>
      <a className="text-sm underline" href={e.source_url}>Estimate evidence</a>
      {review?<a className="ml-4 text-sm underline" href={review.evidence_url}>Review evidence</a>:
       <ActionForm action={reviewCrewEstimate.bind(null,params.id,e.id)} submitLabel="Record candidate review">
         <Input name="evidence_url" label="Review evidence URL" type="url" required/>
       </ActionForm>}
      {review&&!published&&<ActionForm action={publishCrewEstimate.bind(null,params.id,e.id)} submitLabel="Publish direct cost candidate">
      <label className="flex gap-2 text-sm"><input name="confirm" type="checkbox" required/> Publish direct cost only. General conditions stay separate for schedule review.</label>
      </ActionForm>}
      {published&&<>{carried&&<p className="text-sm font-semibold text-primary">Current reviewed line carry</p>}<Link href={"/bd/opportunities/"+params.id+"/bid-sheet"} className="text-sm underline">Published to estimate leveling</Link>
      {!carried&&<ActionForm action={selectCrewCarry.bind(null,params.id,e.id)} submitLabel="Carry reviewed direct cost">
      <label className="flex gap-2 text-sm"><input type="checkbox" name="confirm" required/> Replace the retained line carry with this reviewed candidate.</label>
      </ActionForm>}</>}
      {forecast?<p className="text-sm font-medium">Calendar forecast: {forecast.start} to {forecast.finish} · {e.work_week}-day work week</p>:<p className="text-xs text-muted-foreground">Calendar forecast unavailable. Review schedule start and workday constraints.</p>}
      <p className="text-xs text-muted-foreground">Forecast excludes project dependency and mobilization constraints unless recorded in the basis.</p>
      {published&&<details className="rounded border p-3 text-sm"><summary className="cursor-pointer">Reviewed field production evidence</summary>
        {fieldEvidence.map(actual=><p key={actual.id}>{actual.event_on} · {actual.produced_quantity} units / {actual.crew_shifts} crew shifts · {actual.human_hours} human hours · {currency(actual.actual_direct_cents)} <a className="underline" href={actual.review_source}>Review</a></p>)}
        <ActionForm action={recordCrewFieldActual.bind(null,params.id,e.id)} submitLabel="Record reviewed field evidence">
          <div className="grid gap-2 sm:grid-cols-3">
            <Input name="event_on" label="Actual date" type="date" required/><Input name="produced_quantity" label="Produced quantity" type="number" min="0" step=".0001" required/>
            <Input name="crew_shifts" label="Actual crew shifts" type="number" min=".0001" step=".0001" required/><Input name="human_hours" label="Actual human hours" type="number" min="0" step=".0001" required/>
            <label className="block text-sm" htmlFor={`crew-actual-cost-${e.id}`}>Actual direct cost ($)<MoneyInput id={`crew-actual-cost-${e.id}`} name="actual_cost" required className="mt-1"/></label><Input name="source" label="Field evidence URL" type="url" required/>
            <Input name="reference" label="Unique source reference" required/><Input name="review_source" label="Field review URL" type="url" required/>
          </div><label>Actual conditions and scope<textarea name="conditions" className={control} required maxLength={2000}/></label>
        </ActionForm>
      </details>}
    </article>;
   })}
  </Card>
  <Card title="Build scenario">
   {!approved.length||!sheet.lines.length?<Empty>A priced reviewed crew version and existing estimate line are required.</Empty>:
   <ActionForm action={saveCrewEstimate.bind(null,params.id)} submitLabel="Calculate and save candidate">
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
     <label className="text-sm">Bid line<select name="line" className={control} required><option value="">Choose line</option>{sheet.lines.map(l=><option key={l.id} value={l.id}>{l.code} · {l.name} · {l.qty??"Unknown"} {l.uom}</option>)}</select></label>
     <label className="text-sm">Crew version<select name="crew" className={control} required><option value="">Choose crew</option>{approved.map(c=><option key={c.id} value={c.id}>{c.name} ({c.revision}) · {c.production_per_shift} {c.unit}/shift</option>)}</select></label>
     <Input name="revision" label="Scenario revision" required/>
     <Input name="total" label="Total quantity (crew unit)" type="number" step=".0001" min=".0001" required/>
     <Input name="self" label="Self-perform quantity" type="number" step=".0001" min=".0001" required/>
     <Input name="count" label="Parallel crews" type="number" min="1" defaultValue="1" required/>
     <Input name="factor" label="Productivity factor" type="number" step=".0001" min=".0001" defaultValue="1" required/>
     {[
      ["subcontract","Subcontract quote for remaining quantity"],["overtime","Additional labor cost per shift"],
      ["materials","Material cost per self-perform unit"],["mobilization","Mobilization"],["gc","GC per workday"],
     ].map(([name,label])=><Input key={name} name={name} label={label+" ($)"} type="number" min="0" step=".01"/>)}
     <Input name="subcontract_source" label="Subcontract quote source" type="url"/>
     <Input name="min_days" label="Minimum equipment days per active crew" type="number" min="0"/>
     <Input name="waste" label="Waste fraction (0.05 = 5%)" type="number" min="0" step=".0001"/>
     <Input name="source_url" label="Quantity and estimate evidence URL" type="url" required/>
     <Input name="schedule_start" label="Earliest forecast start" type="date"/>
     <label className="text-sm">Work week<select name="work_week" className={control}><option value="5">5 days</option><option value="6">6 days</option></select></label>
     <Input name="nonworking_dates" label="Non-working dates (YYYY-MM-DD, separated by commas)"/>
     <Input name="recovery_dates" label="Recovery work dates (YYYY-MM-DD, separated by commas)"/>
    </div>
    <label className="text-sm">Quantity, cost, productivity, exclusions and schedule assumptions<textarea name="basis" className={control} required maxLength={2000}/></label>
   </ActionForm>}
  </Card>
  <Card title="Company crew library">
   {crews.data.map(c=><div key={c.id} className="rounded border p-3 text-sm">
    <strong>{c.name} · {c.revision} · {c.reviewed?"Reviewed":"Draft"}</strong>
    <p>{c.region} / {c.wage_basis} · {c.production_per_shift??"Unknown"} {c.unit}/shift</p>
    <p>Labor {currency(c.labor_per_shift_cents)} / Equipment {currency(c.equipment_per_shift_cents)}</p>
    <p className="whitespace-pre-wrap">{c.composition}</p>
    {c.labor_roles.map(role=><p key={role.role+role.classification}>{role.workers} × {role.role} · {role.classification} · {currency(role.hourly_cents)}/hr</p>)}
    {c.equipment_items.map(item=><p key={item.name}>{item.units} × {item.name} · {currency(item.rate_cents)}/{item.basis}</p>)}
   </div>)}
   <ActionForm action={addCrew.bind(null,params.id)} submitLabel="Save crew version">
    <input name="company" value={company} type="hidden"/>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
     <Input label="Name" name="name" required/><Input label="Revision" name="revision" required/>
     <label className="text-sm">Work category<select name="category" className={control}>{CREW_CATEGORIES.map(c=><option key={c}>{c}</option>)}</select></label>
     <Input label="Quantity unit" name="unit" required/><Input label="Region" name="region" required/><Input label="Wage basis" name="wage_basis" required/>
     <Input label="Production per crew shift" name="productivity" type="number" step=".0001" min=".0001"/>
     <Input label="Shift hours" name="shift_hours" type="number" step=".01" min=".25"/>
     <Input label="Burdened crew labor per shift ($)" name="labor" type="number" step=".01" min="0"/>
     <Input label="Equipment per shift ($)" name="equipment" type="number" step=".01" min="0"/>
     <Input label="Source and review evidence" name="evidence_url" type="url"/>
    </div>
    <ResourceFields/>
    <label className="text-sm">Roles, counts, wage and equipment basis<textarea className={control} name="composition" required maxLength={2000}/></label>
    <label className="flex gap-2 text-sm"><input type="checkbox" name="reviewed"/> Reviewed, complete and eligible for planning calculations</label>
   </ActionForm>
  </Card>
 </main>;
}

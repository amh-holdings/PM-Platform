import {ApplicableRequirements} from "../requirements/applicable-requirements";
import {todayIso} from "@/lib/bd";
import {PROJECT_BASIS_TITLE,readProjectBasis} from "@/lib/rapid-project-basis";
import {SiteResearchCandidates} from "../requirements/site-research-candidates";
import {FeasibilityContext} from "../../../_components/feasibility-context";
import Link from "next/link";
import {notFound} from "next/navigation";
import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {permitRegisterSchedule,PERMIT_STATES} from "@/lib/service-permits";
import {UTILITY_REQUIREMENTS,UTILITY_EVENTS,utilityReadiness} from "@/lib/service-interconnection";
import {formatCurrency} from "@/lib/format";
import {ActionForm} from "../../../_components/action-form";
import {Card,Empty} from "../../../_components/fields";
import {registerUtilityCase,addUtilityRequirement,addUtilityEvent,applyUtilityForecast,recordUtilityApplicationRevision} from "./actions";

const control="mt-1 block w-full rounded-md border bg-background p-2 text-sm";
const human=(value:string)=>value.replaceAll("_"," ");
function Input({name,label,type="text",required=false,step,min,initial}:{name:string;label:string;type?:string;required?:boolean;step?:string;min?:string;initial?:string}){
 return <label className="block text-sm">{label}<input name={name} type={type} required={required} step={step} min={min} defaultValue={initial} className={control}/></label>;
}

export default async function InterconnectionPage({params}:{params:{id:string}}){
 const db=bdClient(createClient());
 const [engagement,permits]=await Promise.all([
  db.from("service_engagements").select("service_codes,operating_company,engagement_type").eq("id",params.id).maybeSingle(),
  db.from("service_permits").select("*").eq("engagement_id",params.id),
 ]);
 if(!engagement.data?.service_codes.includes("permitting"))notFound();
 if(permits.error)return <Card><Empty>Application register unavailable.</Empty></Card>;
 const permitIds=permits.data.map(p=>p.id);
 const [cases,dependencies]=await Promise.all([
  permitIds.length?db.from("service_interconnection_cases").select("*").in("permit_id",permitIds):Promise.resolve(null),
  permitIds.length?db.from("service_permit_dependencies").select("*").in("permit_id",permitIds):Promise.resolve(null),
 ]);
 if(cases?.error||dependencies?.error)return <Card><Empty>Utility case register unavailable.</Empty></Card>;
 const allCases=cases?.data??[],caseIds=allCases.map(c=>c.id);
 const [requirements,events,revisions,applications,templates,templateApplications,basisResult]=await Promise.all([
  caseIds.length?db.from("service_utility_requirements").select("*").in("case_id",caseIds):Promise.resolve(null),
  caseIds.length?db.from("service_utility_events").select("*").in("case_id",caseIds).order("event_on",{ascending:false}):Promise.resolve(null),
  caseIds.length?db.from("service_utility_application_revisions").select("*").in("case_id",caseIds).order("created_at",{ascending:false}).order("id",{ascending:false}):Promise.resolve(null),
  permitIds.length?db.from("service_permit_events").select("id,permit_id,reference,event_on").in("permit_id",permitIds).eq("kind","application"):Promise.resolve(null),
  db.from("service_requirement_templates").select("*").eq("operating_company",engagement.data.operating_company).eq("kind","utility").gte("expires_on",todayIso()),
  permitIds.length?db.from("service_requirement_template_applications").select("template_id,permit_id").in("permit_id",permitIds):null,
  engagement.data.engagement_type==="rapid_precon"?db.from("engineering_site_records").select("*").eq("engagement_id",params.id).eq("title",PROJECT_BASIS_TITLE).eq("kind","intake").eq("status","verified").order("created_at",{ascending:false}).limit(1).maybeSingle():null,
 ]);
 if(requirements?.error||events?.error||revisions?.error||applications?.error)return <Card><Empty>Utility evidence unavailable.</Empty></Card>;
 const basis=basisResult?.data?readProjectBasis(basisResult.data):null;
 const schedule=permitRegisterSchedule(permits.data,dependencies?.data??[]);
 const available=permits.data.filter(p=>p.status==="research"&&!allCases.some(c=>c.permit_id===p.id));
 return <main className="space-y-5">
  <Link href={"/bd/engagements/"+params.id} className="text-sm underline">Engagement dashboard</Link>
  <h1 className="text-2xl font-semibold">Interconnection management</h1>
  <div className="flex flex-wrap gap-3 text-sm"><Link href={"/bd/engagements/"+params.id+"/requirements"} className="underline">Jurisdiction and utility requirement templates</Link>
  <a href={"/bd/engagements/"+params.id+"/interconnection/client"} className="underline">Download client progress CSV</a></div>
  <p className="text-sm text-muted-foreground">Track utility studies, application evidence, queue milestones and authorization. Actual utility and partner work remains with the assigned party.</p>
    <FeasibilityContext engagementId={params.id}/><SiteResearchCandidates engagementId={params.id} kind="utility"/>
  <Card title="Utility application cases">
   {!allCases.length?<Empty>No linked utility applications.</Empty>:allCases.map(c=>{
    const permit=permits.data.find(p=>p.id===c.permit_id)!;
    const items=(requirements?.data??[]).filter(r=>r.case_id===c.id),history=(events?.data??[]).filter(e=>e.case_id===c.id);
    const historyRevisions=(revisions?.data??[]).filter(r=>r.case_id===c.id),current=historyRevisions[0],parameters=current??c;
    const ready=utilityReadiness(items,history,current?.id??null),forecast=schedule.find(s=>s.id===permit.id);
    const money=(kind:string)=>formatCurrency(history.filter(e=>e.kind===kind).reduce((sum,e)=>sum+Number(e.amount_cents??0),0)/100);
    return <article key={c.id} className="space-y-4 rounded-md border p-4">
     <h2 className="font-semibold">{c.utility} · {permit.identifier}</h2>
     <p className="text-sm">{c.territory} · {c.application_type} · {PERMIT_STATES[permit.status]}</p>
     <details className="rounded border p-3"><summary className="font-medium cursor-pointer">Application parameter revisions · {current?.revision??"Original basis"}</summary>
      {historyRevisions.map(revision=><p key={revision.id} className="text-sm py-2">{revision.revision} · {revision.poi} · {revision.mw_ac??"Unknown"} MWac / {revision.mw_dc??"Unknown"} MWdc · {revision.applicability_note} <a href={revision.source_url} className="underline">Evidence</a></p>)}
      {["research","ready","revision_required"].includes(permit.status)&&<ActionForm action={recordUtilityApplicationRevision.bind(null,params.id,c.id)} submitLabel="Retain application parameters">
       <p className="text-sm text-muted-foreground">Record the application revision in the permit register first. Required studies need confirmation against each new parameter revision.</p>
       <div className="grid gap-3 sm:grid-cols-2"><label>Application revision<select name="application" className={control} required><option value="">Choose recorded application</option>{(applications?.data??[]).filter(a=>a.permit_id===permit.id&&!historyRevisions.some(r=>r.permit_application_id===a.id)).map(a=><option key={a.id} value={a.id}>{a.reference} · {a.event_on}</option>)}</select></label><Input name="revision" label="Parameter revision" required/><Input name="poi" label="Point of interconnection or unknown" required/>{["mw_ac","mw_dc","export_mw","charging_mw"].map(name=><Input key={name} name={name} label={human(name)} type="number" step=".0001" min="0"/>)}<Input name="source" label="Revision evidence URL" type="url" required/></div><label>Applicability and changes<textarea name="note" className={control} required maxLength={2000}/></label>
      </ActionForm>}
     </details>
     <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
      {[["Point of interconnection",parameters.poi],["AC / DC MW",(parameters.mw_ac??"Unknown")+" / "+(parameters.mw_dc??"Unknown")],["Export / charge MW",(parameters.export_mw??"Unknown")+" / "+(parameters.charging_mw??"Unknown")],
        ["Permit-network forecast",forecast?.ownerFinish??"Unknown"],["Deposits",money("deposit")],["Study fees",money("study_fee")],["Upgrade costs",money("upgrade_cost")],
        ["Utility readiness",ready.authorized?"Authorization recorded":ready.open.length+" required items open; authorization pending"]].map(([label,value])=>
        <div key={label}><p className="text-muted-foreground">{label}</p><strong>{value}</strong></div>)}
     </div>
     <div className="flex flex-wrap gap-3 text-sm"><a className="underline" href={c.requirements_source}>Requirements source</a><span>Verified {c.verified_on}{c.recheck_on?" · Recheck "+c.recheck_on:""}</span><Link href={"/bd/engagements/"+params.id+"/permits"} className="underline">Application, checklist and dependency workflow</Link></div>
     <h3 className="font-semibold text-sm">Studies, agreements and conditions</h3>{permit.status==="research"&&<ApplicableRequirements engagementId={params.id} permitId={permit.id} authority={c.utility} kind="utility" templates={templates.data??[]} unavailable={!!(templates.error||templateApplications?.error)} applied={(templateApplications?.data??[]).filter(item=>item.permit_id===permit.id).map(item=>item.template_id)}/>}
     {items.map(r=><div key={r.id} className="rounded border p-2 text-sm">
      <strong>{r.title}</strong><p>{human(r.kind)} · {r.responsible_party} · {r.due_on??"Due unknown"} · {history.some(e=>e.kind==="requirement_resolved"&&e.requirement_id===r.id)?"Resolved":"Open"}</p><a className="underline" href={r.source_url}>Source</a>
     </div>)}
     <details className="rounded border p-3"><summary className="cursor-pointer text-sm font-medium">Add requirement</summary>
      <ActionForm action={addUtilityRequirement.bind(null,params.id,c.id)} submitLabel="Save utility requirement">
       <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Type<select name="kind" className={control}>{UTILITY_REQUIREMENTS.map(t=><option value={t} key={t}>{human(t)}</option>)}</select></label>
        <Input name="title" label="Requirement" required/><Input name="party" label="Responsible utility / partner / owner" required/><Input name="due" label="Due date" type="date"/>
        <Input name="source" label="Requirements source URL" type="url" required/>
       </div><label className="flex gap-2 text-sm"><input name="required" type="checkbox" defaultChecked/> Required for authorization</label>
      </ActionForm>
     </details>
     <h3 className="font-semibold text-sm">Actual events and forecasts</h3>
     {history.map(e=><div key={e.id} className="rounded border p-2 text-sm">
      <strong>{human(e.kind)} · {e.reference}</strong><p>{e.event_on}{e.forecast_on?" · Forecast "+e.forecast_on:""}{e.amount_cents===null?"":" · "+formatCurrency(Number(e.amount_cents)/100)}</p><p className="whitespace-pre-wrap">{e.note}</p><a href={e.source_url} className="underline">Evidence</a>
      {e.kind==="queue_milestone"&&e.forecast_on&&<ActionForm action={applyUtilityForecast.bind(null,params.id,c.id,e.id)} submitLabel="Apply forecast to dependency network">
       <label className="flex gap-2"><input type="checkbox" name="confirm" required/> Reviewed forecast as revised utility duration from application start.</label>
      </ActionForm>}
     </div>)}
     <details className="rounded border p-3"><summary className="cursor-pointer text-sm font-medium">Record utility event</summary>
      <ActionForm action={addUtilityEvent.bind(null,params.id,c.id)} submitLabel="Record event">
       <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Event type<select name="kind" className={control}>{UTILITY_EVENTS.map(t=><option key={t} value={t}>{human(t)}</option>)}</select></label>
        <label className="text-sm">Linked requirement<select name="requirement" className={control}><option value="">None</option>{items.map(r=><option key={r.id} value={r.id}>{r.title}</option>)}</select></label>
        <Input name="date" label="Actual event date" type="date" required/><Input name="forecast" label="Reported forecast date" type="date"/>
        <Input name="reference" label="Reference" required/><Input name="amount" label="Documented deposit / study fee / upgrade cost ($)" type="number" step=".01" min="0"/>
        <Input name="source" label="Event evidence URL" type="url" required/>
       </div><label className="text-sm">Notes and evidence details<textarea name="note" className={control} required maxLength={3000}/></label>
      </ActionForm>
     </details>
    </article>;
   })}
  </Card>
  <Card title="Register a utility application">
   <Link href={"/bd/engagements/"+params.id+"/permits"} className="text-sm underline">Create a research-stage application item in the permit register first</Link>
   {!available.length?<Empty>No unlinked research-stage application items.</Empty>:
    <ActionForm action={registerUtilityCase.bind(null,params.id)} submitLabel="Link utility application">
     <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <label className="text-sm">Application register<select name="permit" className={control} required><option value="">Choose item</option>{available.map(p=><option key={p.id} value={p.id}>{p.identifier} · {p.title}</option>)}</select></label>
      <Input name="utility" label="Utility" required/><Input name="territory" label="Territory" required/><Input name="application_type" label="Application type" required/>
      <Input name="poi" label="Point of interconnection or unknown" required/>
      {["mw_ac","mw_dc","export_mw","charging_mw"].map(name=><Input key={name} name={name} label={human(name)} type="number" step=".0001" min="0" initial={name==="mw_ac"?basis?.solar_ac_mw?.value:name==="mw_dc"?basis?.solar_dc_mw?.value:undefined}/>)}
      <Input name="requirements_source" label="Requirements source URL" type="url" required/><Input name="verified_on" label="Verified on" type="date" required/><Input name="recheck_on" label="Recheck date" type="date"/>
     </div>
    </ActionForm>}
  </Card>
 </main>;
}

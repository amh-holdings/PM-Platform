import {ApplicableRequirements} from "../requirements/applicable-requirements";
import type {RequirementTemplate} from "@/lib/service-interconnection";
import {todayIso} from "@/lib/bd";
import {PROJECT_BASIS_TITLE,readProjectBasis} from "@/lib/rapid-project-basis";
import {SiteResearchCandidates} from "../requirements/site-research-candidates";
import {FeasibilityContext} from "../../../_components/feasibility-context";
import Link from "next/link";
import { notFound } from "next/navigation";
import { bdClient } from "@/lib/bd-db";
import { formatCurrency } from "@/lib/format";
import { PERMIT_EVENTS, PERMIT_NEXT, PERMIT_STATES, permitRegisterSchedule, type PermitEvent, type ServicePermit, type PermitChecklist, type PermitDependency } from "@/lib/service-permits";
import { createClient } from "@/lib/supabase/server";
import { ActionForm } from "../../../_components/action-form";
import { Card, Empty } from "../../../_components/fields";
import { addServicePermit, updatePermitRegister } from "./actions";

const control="mt-1 block w-full rounded border bg-background p-2 text-sm";
const grid="grid gap-3 sm:grid-cols-2 lg:grid-cols-3";
const protocolKeys=["research","ahj_meeting","portal_audit","signatures","schedule_confirmed"] as const;
function Field({ label,name,type="text",required=false,initial }: {label:string;name:string;type?:string;required?:boolean;initial?:string}) {
  return <label className="block text-sm">{label}<input name={name} type={type} className={control} required={required} defaultValue={initial}/></label>;
}
function SourceFields(){
  return <><Field label="Actual date" name="event_on" type="date" required/><Field label="Source evidence URL" name="source_url" type="url" required/></>;
}
function PermitRecord({permit,all,links,checks,events,forecast,planEvidence,templates,applied,templatesUnavailable}:{
  permit:ServicePermit;all:ServicePermit[];links:PermitDependency[];checks:PermitChecklist[];
  events:PermitEvent[];planEvidence:string[];forecast:ReturnType<typeof permitRegisterSchedule>[number]|undefined;templates:RequirementTemplate[];applied:string[];templatesUnavailable:boolean;
}){
  const action=(operation:Parameters<typeof updatePermitRegister>[2])=>updatePermitRegister.bind(null,permit.engagement_id,permit.id,operation);
  const missing=protocolKeys.filter(kind=>!events.some(event=>event.kind===kind)&&!planEvidence.includes(kind));
  const fixed=checks.filter(item=>item.required);
  const predecessor=links.filter(link=>link.permit_id===permit.id);
  const choices=all.filter(row=>row.id!==permit.id&&!predecessor.some(link=>link.predecessor_id===row.id));
  const fees=events.reduce((sum,event)=>sum+Number(event.fee_cents??0),0);
  const comments=events.filter(row=>row.kind==="comment");
  return <Card title={permit.identifier+" / "+permit.title}>
    <div className="space-y-4 text-sm">
      <div className={grid}>
        <p><strong>{PERMIT_STATES[permit.status]}</strong><br/>{permit.jurisdiction}<br/>Submission lead {permit.submission_owner}</p>
        <p><a className="underline" href={permit.research_url}>Jurisdiction evidence</a><br/>Verified {permit.verified_on}<br/>Recorded fees {formatCurrency(fees/100)}</p>
        {forecast&&<p>Pricing finish {forecast.pricingFinish}<br/>Owner finish {forecast.ownerFinish}<br/>Float {forecast.floatDays} days / Owner impact {forecast.ownerImpact} days</p>}
      </div>
      <p className="whitespace-pre-wrap">{permit.requirements}</p>
      {!!missing.length&&<p className="text-destructive">Protocol evidence outstanding for {missing.map(kind=>PERMIT_EVENTS[kind as keyof typeof PERMIT_EVENTS]).join(", ")}.</p>}
      <div className="space-y-2 rounded border p-3">
        <h3 className="font-semibold">Submission checklist</h3>{permit.status==="research"&&<ApplicableRequirements engagementId={permit.engagement_id} permitId={permit.id} authority={permit.jurisdiction} kind="jurisdiction" templates={templates} applied={applied} unavailable={templatesUnavailable}/>}
        <p>{fixed.filter(item=>item.evidence_url).length} of {fixed.length} required items verified</p>
        {checks.map(item=><details key={item.id}>
          <summary className="cursor-pointer">{item.title} / {item.required?"Required":"Optional"} / {item.evidence_url?"Verified":"Pending"}</summary>
          {item.evidence_url?<a className="underline" href={item.evidence_url}>Evidence / {item.verified_on}</a>:
            <ActionForm action={action("verified")} submitLabel="Verify checklist item">
              <input type="hidden" name="item" value={item.id}/><div className={grid}><SourceFields/></div>
            </ActionForm>}
        </details>)}
        <details><summary className="cursor-pointer">Add checklist item</summary>
          <ActionForm action={action("checklist")} submitLabel="Save checklist item">
            <Field label="Checklist requirement" name="title" required/>
            <label className="flex gap-2"><input type="checkbox" name="required" defaultChecked/>Required for submission</label>
          </ActionForm>
        </details>
      </div>
      <details className="rounded border p-3"><summary className="cursor-pointer font-semibold">Dependencies</summary>
        <ul className="my-2 space-y-1">{predecessor.map(link=>{
          const prior=all.find(row=>row.id===link.predecessor_id);
          return prior?<li key={prior.id}>{prior.identifier} / {prior.title} / {PERMIT_STATES[prior.status]}</li>:null;
        })}</ul>
        {!!choices.length&&<ActionForm action={action("dependency")} submitLabel="Add permit predecessor">
          <label>Predecessor permit<select name="predecessor_id" className={control} required>
            <option value="">Choose permit</option>{choices.map(row=><option key={row.id} value={row.id}>{row.identifier} / {row.title}</option>)}
          </select></label>
        </ActionForm>}
      </details>
      <details className="rounded border p-3"><summary className="cursor-pointer font-semibold">Applications and agency record</summary>
        <ul className="my-2 divide-y">{events.map(event=><li key={event.id} className="py-2">
          <strong>{PERMIT_EVENTS[event.kind as keyof typeof PERMIT_EVENTS]??PERMIT_STATES[event.kind as keyof typeof PERMIT_STATES]} / {event.reference} / {event.event_on}</strong>
          <p className="whitespace-pre-wrap">{event.notes}</p>
          {event.fee_cents!==null&&<p>{formatCurrency(Number(event.fee_cents)/100)}</p>}
          <a className="underline" href={event.source_url}>Event evidence</a>
        </li>)}</ul>
        <ActionForm action={action("event")} submitLabel="Save permit event">
          <div className={grid}>
            <label>Event type<select className={control} name="kind" required><option value="">Choose event</option>
              {Object.entries(PERMIT_EVENTS).map(([kind,label])=><option key={kind} value={kind}>{label}</option>)}</select></label>
            <SourceFields/><Field label="Event reference or revision" name="reference" required/>
            <Field label="Actual fee ($), fee events only" name="fee"/>
            {comments.length>0&&<label>Responds to agency comment<select className={control} name="related_event_id">
              <option value="">Choose for response only</option>
              {comments.map(event=><option key={event.id} value={event.id}>{event.reference} / {event.event_on}</option>)}
            </select></label>}
          </div>
          <label>Event details<textarea name="notes" className={control} required maxLength={6000}/></label>
        </ActionForm>
      </details>
      {!!PERMIT_NEXT[permit.status].length&&<details className="rounded border p-3"><summary className="cursor-pointer font-semibold">Record permit status evidence</summary>
        <ActionForm action={action("transition")} submitLabel="Save lifecycle status">
          <div className={grid}>
            <label>Next status<select className={control} name="status" required>
              {PERMIT_NEXT[permit.status].map(status=><option key={status} value={status}>{PERMIT_STATES[status]}</option>)}</select></label>
            <SourceFields/><Field label="Status reference" name="reference" required/>
            {permit.status==="ready"&&<label>Submitted application revision<select className={control} name="application_id" required>
              <option value="">Choose application revision</option>
              {events.filter(event=>event.kind==="application").map(event=><option key={event.id} value={event.id}>{event.reference}</option>)}
            </select></label>}
          </div>
          <label>Status evidence note<textarea name="notes" className={control} required maxLength={6000}/></label>
          <label className="flex gap-2"><input name="confirm_status" type="checkbox" required/>I reviewed the actual lifecycle evidence.</label>
        </ActionForm>
      </details>}
    </div>
  </Card>;
}

export default async function ServicePermitPage({params}:{params:{id:string}}){
  const db=bdClient(createClient());
  const [engagement,permits]=await Promise.all([
    db.from("service_engagements").select("opportunity_id,project_id,service_codes,operating_company,engagement_type").eq("id",params.id).maybeSingle(),
    db.from("service_permits").select("*").eq("engagement_id",params.id).order("identifier"),
  ]);
  if(!engagement.data?.service_codes.includes("permitting"))notFound();
  if(permits.error)return <Card><Empty>Permit register unavailable.</Empty></Card>;
  const origin=engagement.data.opportunity_id ?? (engagement.data.project_id
    ? (await db.from("bd_opportunities").select("id").eq("project_id",engagement.data.project_id).limit(1).maybeSingle()).data?.id : null);
  const ids=permits.data.map(row=>row.id);
  const [links,checklist,events,plans,scopes,templates,applications,basisResult]=await Promise.all([
    ids.length?db.from("service_permit_dependencies").select("*").in("permit_id",ids):null,
    ids.length?db.from("service_permit_checklist").select("*").in("permit_id",ids):null,
    ids.length?db.from("service_permit_events").select("*").in("permit_id",ids).order("event_on",{ascending:false}):null,
    origin?db.from("bd_permit_plan_revisions").select("id,jurisdiction,reviewed_on,protocol").eq("opportunity_id",origin).order("reviewed_on",{ascending:false}):null,
    db.from("service_package_scopes").select("id,revision").eq("engagement_id",params.id),
    db.from("service_requirement_templates").select("*").eq("operating_company",engagement.data.operating_company).eq("kind","jurisdiction").gte("expires_on",todayIso()),
    ids.length?db.from("service_requirement_template_applications").select("template_id,permit_id").in("permit_id",ids):null,
    engagement.data.engagement_type==="rapid_precon"?db.from("engineering_site_records").select("*").eq("engagement_id",params.id).eq("title",PROJECT_BASIS_TITLE).eq("kind","intake").eq("status","verified").order("created_at",{ascending:false}).limit(1).maybeSingle():null,
  ]);
  if(links?.error||checklist?.error||events?.error||scopes.error)return <Card><Empty>Permit evidence unavailable.</Empty></Card>;
  const basis=basisResult?.data?readProjectBasis(basisResult.data):null;
  let network:ReturnType<typeof permitRegisterSchedule>=[];
  let scheduleError=false;
  try{network=permitRegisterSchedule(permits.data,links?.data??[]);}catch{scheduleError=true;}
  const plannedEvidence = new Map((plans?.data??[]).map(plan=>{
    const protocol=plan.protocol as { [key:string]:{evidence?:string;date?:string} };
    return [plan.id,protocolKeys.filter(kind=>{
      const item=protocol?.[kind==="research"?"requirements":kind];
      return !!item?.evidence&&!!item.date;
    })] as const;
  }));
  return <div className="space-y-5">
    <header><div className="flex flex-wrap gap-4 text-sm"><Link className="underline" href={"/bd/engagements/"+params.id}>Engagement dashboard</Link>
      {origin&&<Link className="underline" href={"/bd/opportunities/"+origin+"/schedule"}>Reviewed pre-bid permit schedule</Link>}</div>
      <h1 className="mt-2 text-2xl font-semibold">Permit register</h1>
      <p className="text-sm text-muted-foreground">Track research, checklist evidence, agency decisions and schedule impact.</p>
    </header>
    <FeasibilityContext engagementId={params.id}/><SiteResearchCandidates engagementId={params.id} kind="jurisdiction"/>
    {scheduleError&&<p role="alert" className="text-sm text-destructive">Permit schedule calculations are unavailable. Review dependencies and dates.</p>}
    <Card title="Project permit readiness"><div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{[["Registered",permits.data.length],["Research",permits.data.filter(p=>p.status==="research").length],["Agency review",permits.data.filter(p=>p.status==="agency_review"||p.status==="revision_required").length],["Approved / closed",permits.data.filter(p=>p.status==="approved"||p.status==="closed").length]].map(([label,value])=><div className="rounded-lg border p-3" key={label}><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-xl font-semibold">{value}</p></div>)}</div>{!permits.data.length&&<p className="mt-3 text-sm text-muted-foreground">Verify the project jurisdiction and current authority-specific requirements before adding an application.</p>}<Link href={`/bd/engagements/${params.id}/requirements`} className="mt-3 block text-sm underline">Review applicable authority templates</Link></Card>
    {permits.data.map(permit=><PermitRecord key={permit.id} permit={permit} all={permits.data}
      links={(links?.data??[]).filter(row=>row.permit_id===permit.id)}
      checks={(checklist?.data??[]).filter(row=>row.permit_id===permit.id)}
      events={(events?.data??[]).filter(row=>row.permit_id===permit.id)}
      templates={templates.data??[]} templatesUnavailable={!!(templates.error||applications?.error)} applied={(applications?.data??[]).filter(item=>item.permit_id===permit.id).map(item=>item.template_id)} forecast={network.find(row=>row.id===permit.id)} planEvidence={plannedEvidence.get(permit.plan_revision_id??"")??[]}/>)}
    <Card title="Add permit">
      <ActionForm action={addServicePermit.bind(null,params.id)} submitLabel="Save researched permit">
        <div className={grid}>
          <Field label="Permit identifier" name="identifier" required/><Field label="Permit name" name="title" required/>
          <Field label="Jurisdiction" name="jurisdiction" initial={basis?.jurisdiction?.value} required/><Field label="Verified jurisdiction source URL" name="research_url" type="url" required/>
          <Field label="Research verification date" name="verified_on" type="date" required/><Field label="Submission owner" name="submission_owner" required/>
          <Field label="Planning start date" name="start_on" type="date" required/><Field label="Required owner date" name="target_on" type="date"/>
          <Field label="Pricing review days" name="review_days" type="number" required/><Field label="Revision turnaround days" name="turnaround_days" type="number" initial="0"/>
          <Field label="Additional owner review cycles" name="owner_extra_cycles" type="number" initial="0"/>
          {!!scopes.data.length&&<label>Contracted permitting scope<select name="scope_id" className={control}><option value="">General or standalone engagement</option>{scopes.data.map(scope=><option key={scope.id} value={scope.id}>{scope.revision}</option>)}</select></label>}
          {!!plans?.data?.length&&<label>Reviewed permit plan<select name="plan_revision_id" className={control}><option value="">Choose when applicable</option>
            {plans.data.map(plan=><option key={plan.id} value={plan.id}>{plan.jurisdiction} / {plan.reviewed_on}</option>)}</select></label>}
        </div>
        <label>Requirements<textarea name="requirements" className={control} required maxLength={6000}/></label>
      </ActionForm>
    </Card>
  </div>;
}

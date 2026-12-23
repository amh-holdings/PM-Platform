import {PROJECT_BASIS_TITLE,readProjectBasis} from "@/lib/rapid-project-basis";
import {proposedDrawings} from "@/lib/rapid-proposed-drawings";
import {FeasibilityContext} from "../../../_components/feasibility-context";
import Link from "next/link";
import { notFound } from "next/navigation";
import { bdClient } from "@/lib/bd-db";
import { ASSIGNMENT_ROLES, DELIVERY_STAGES, DISCIPLINES, ENGINEERING_REVIEWS, SITE_KINDS, type DeliverableRevision, type EngineeringAssignment, type EngineeringReview,type EngineeringWorkBasis } from "@/lib/engagement-engineering";
import { formatCurrency } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { ActionForm } from "../../../_components/action-form";
import { Card, Empty } from "../../../_components/fields";
import { addEngineeringRecord, advanceEngineeringRevision, recordEngineeringReview,saveEngineeringWorkBasis } from "./actions";

const control="mt-1 block w-full rounded-md border bg-background p-2 text-sm";
const grid="grid gap-3 sm:grid-cols-2 lg:grid-cols-3";

function Field({ name, label, type="text", required=false, value, step }: {
  name:string;label:string;type?:string;required?:boolean;value?:string;step?:string;
}) {
  return <label className="block text-sm">{label}<input name={name} type={type} step={step} className={control} required={required} defaultValue={value}/></label>;
}
function Select({ name,label,options,initial }: {name:string;label:string;options:[string,string][];initial?:string}) {
  return <label className="block text-sm">{label}<select className={control} name={name} required defaultValue={initial}>
    <option value="">Choose</option>{options.map(([id,text])=><option key={id} value={id}>{text}</option>)}
  </select></label>;
}

function RevisionCard({ item, reviews, team, basis, drawings }: {item:DeliverableRevision;reviews:EngineeringReview[];team:EngineeringAssignment[];basis:EngineeringWorkBasis[];drawings:DeliverableRevision[]}) {
  const applicable: (keyof typeof ENGINEERING_REVIEWS)[] = item.status==="draft" && item.stage!=="production" ? ["criteria"]
    : item.status==="working" && item.stage==="sixty" ? ["eor_sixty"]
    : item.status==="review" ? ["constructability","qa"] : [];
  const pending = applicable.filter(kind=>!reviews.some(review=>review.kind===kind));
  const next = item.status==="draft" ? "working" : item.status==="working" ? "review" : item.status==="review" ? "issued" : null;
  const roleByReview = {criteria:"eor",eor_sixty:"eor",constructability:"field",qa:"qa"} as const;
  return <details className="rounded-md border p-3 text-sm">
    <summary className="cursor-pointer font-semibold">{item.document_code} / {item.title} / {item.revision} / {item.status}</summary>
    <div className="mt-3 space-y-3">
      <p>{DELIVERY_STAGES[item.stage]} / {item.discipline}{item.due_on?" / Due "+item.due_on:""}</p>
      <p><a className="underline" href={item.source_url}>Drawing or document revision</a></p>
      <details className="rounded border p-3"><summary className="cursor-pointer font-medium">Reviewed engineering resource and partner basis</summary>
        {basis.map(row=><p key={row.id} className="py-2 text-sm">Revision {row.revision} · {team.find(person=>person.id===row.assignment_id)?.person??"Assigned party"} · {row.planning_hours??"Unknown"} hours / {row.workdays} workdays · Partner quote {row.partner_quote_cents===null?"Unknown":formatCurrency(Number(row.partner_quote_cents)/100)} · <a className="underline" href={row.review_url}>Review</a></p>)}
        {item.status!=="superseded"&&<ActionForm action={saveEngineeringWorkBasis.bind(null,item.engagement_id,item.id)} submitLabel="Retain reviewed engineering basis"><div className={grid}><Field name="revision" label="Basis revision" type="number" required/><Select name="assignment" label="Assigned discipline lead or partner" options={team.filter(person=>person.discipline===item.discipline&&["lead","partner","eor"].includes(person.reviewer_role)).map(person=>[person.id,person.person])}/><Field name="hours" label="Estimated human hours" type="number" step=".01"/><Field name="workdays" label="Reviewed working-day duration" type="number" required/><Field name="earliest" label="Earliest work date" type="date"/><Field name="quote" label="Verified partner quote ($), if available" type="number" step=".01"/><Field name="quote_source" label="Partner quote evidence URL" type="url"/><Field name="review_url" label="Resource review evidence URL" type="url" required/></div><fieldset><legend className="text-sm font-medium">Drawing prerequisites</legend>{drawings.filter(d=>d.id!==item.id&&d.status!=="superseded").map(d=><label key={d.id} className="block"><input name="predecessor" type="checkbox" value={d.id}/> {d.document_code} · {d.revision}</label>)}</fieldset><label>Planning assumptions<textarea name="assumptions" className={control} required maxLength={2000}/></label></ActionForm>}
      </details>
      {item.issue_evidence&&<p><a className="underline" href={item.issue_evidence}>Issue evidence {item.issued_on}</a></p>}
      {reviews.map(review=><p key={review.id} className="rounded border p-2">
        {ENGINEERING_REVIEWS[review.kind]} / {team.find(person=>person.id===review.reviewer_id)?.person??"Assigned reviewer"} / {review.reviewed_on} / <a href={review.evidence_url} className="underline">Evidence</a>
      </p>)}
      {pending.map(kind=>{
        const reviewers=team.filter(person=>person.reviewer_role===roleByReview[kind]);
        return <ActionForm key={kind} action={recordEngineeringReview.bind(null,item.engagement_id,item.id)} submitLabel={"Record "+ENGINEERING_REVIEWS[kind]}>
          <input type="hidden" name="kind" value={kind}/>
          <div className={grid}>
            <Select label="Assigned reviewer" name="reviewer_id" options={reviewers.map(person=>[person.id,person.person+" / "+person.discipline])}/>
            <Field label="Review date" name="reviewed_on" type="date" required/>
            <Field label="Review evidence URL" name="evidence_url" type="url" required/>
          </div>
          <label className="block">Review decision<textarea className={control} name="note" required maxLength={3000}/></label>
        </ActionForm>;
      })}
      {next&&<ActionForm key={next+":"+pending.length} action={advanceEngineeringRevision.bind(null,item.engagement_id,item.id,next)}
        submitLabel={next==="working"?"Start deliverable work":next==="review"?"Open issue review":"Record actual issuance"}>
        {next==="issued"&&<div className="space-y-2">
          <div className={grid}><Field label="Issue date" name="issued_on" type="date" required/>
            <Field label="Issue evidence URL" name="issue_evidence" type="url" required/></div>
          <label className="flex gap-2"><input name="confirm_issue" type="checkbox" required/>The revision was issued under the recorded authority.</label>
        </div>}
      </ActionForm>}
    </div>
  </details>;
}

export default async function EngineeringPage({params,searchParams}:{params:{id:string};searchParams?:{candidate?:string}}) {
  const db=bdClient(createClient());
  const [engagement,site,assignments,deliverables,scopes]=await Promise.all([
    db.from("service_engagements").select("service_codes,operating_company,engagement_type").eq("id",params.id).maybeSingle(),
    db.from("engineering_site_records").select("*").eq("engagement_id",params.id).order("created_at",{ascending:false}),
    db.from("engineering_assignments").select("*").eq("engagement_id",params.id).order("discipline"),
    db.from("engineering_deliverable_revisions").select("*").eq("engagement_id",params.id).order("created_at",{ascending:false}),
    db.from("service_package_scopes").select("id,revision").eq("engagement_id",params.id),
  ]);
  if(!engagement.data||!engagement.data.service_codes.some(code=>["engineering","feasibility","production"].includes(code)))notFound();
  if(site.error||assignments.error||deliverables.error||scopes.error)return <Card><Empty>Engineering workspace records are unavailable.</Empty></Card>;
  const reviews=deliverables.data.length?await db.from("engineering_review_evidence").select("*")
    .in("revision_id",deliverables.data.map(item=>item.id)):null;
  const basis=deliverables.data.length?await db.from("engineering_work_basis").select("*").in("deliverable_id",deliverables.data.map(item=>item.id)).order("revision",{ascending:false}):null;
  if(basis?.error)return <Card><Empty>Engineering resource basis unavailable.</Empty></Card>;
  const hasDelivery=engagement.data.service_codes.some(code=>["engineering","production"].includes(code));
  const basisRecord=site.data.find(row=>row.title===PROJECT_BASIS_TITLE&&row.status==="verified");
  const reviewedBasis=basisRecord?readProjectBasis(basisRecord):null;
  const proposed=reviewedBasis?proposedDrawings(reviewedBasis):[];
  const selectedCandidate=proposed.find(item=>item.code===searchParams?.candidate);
  const disciplines=DISCIPLINES.map(name=>[name,name] as [string,string]);
  return <div className="space-y-5">
    <header><Link href={"/bd/engagements/"+params.id} className="text-sm underline">Engagement dashboard</Link>
      <h1 className="mt-2 text-2xl font-semibold">Feasibility and engineering</h1>
      <p className="text-sm text-muted-foreground">Source records, assigned review authority and controlled drawing revisions.</p>
    </header>
    <FeasibilityContext engagementId={params.id}/>
    <Card title="Site intake and feasibility register">
      <div className="space-y-2">{site.data.map(row=><details key={row.id} className="rounded border p-3 text-sm">
        <summary className="cursor-pointer font-semibold">{SITE_KINDS[row.kind]} / {row.title} / {row.revision} / {row.status}</summary>
        <p className="mt-2 whitespace-pre-wrap">{row.notes}</p>
        <p className="mt-1 text-muted-foreground">{row.responsible_party??"Unassigned"}{row.due_on?" / Due "+row.due_on:""}{row.reviewed_on?" / Reviewed "+row.reviewed_on:""}</p>
        {row.budget_cents!==null&&<p>Preliminary owner construction budget {formatCurrency(Number(row.budget_cents)/100)}</p>}
        <a className="underline" href={row.source_url}>Supporting source</a>
      </details>)}</div>
      <details className="mt-4 text-sm"><summary className="cursor-pointer font-semibold">Add sourced site record</summary>
        <ActionForm action={addEngineeringRecord.bind(null,params.id,"site")} submitLabel="Save site record revision">
          <div className={grid}>
            <Select name="kind" label="Record type" options={Object.entries(SITE_KINDS)}/>
            <Field name="title" label="Title" required/><Field name="revision" label="Revision" required value="1"/>
            <Select name="status" label="Status" options={[["open","Open"],["verified","Verified"],["resolved","Resolved"],["superseded","Superseded"]]}/>
            <Field name="responsible_party" label="Responsible party"/>
            <Field name="jurisdiction" label="Site licensing jurisdiction"/>
            <Field name="source_url" label="Source URL" type="url" required/>
            <Field name="reviewed_on" label="Reviewed date" type="date"/>
            <Field name="due_on" label="Due date" type="date"/>
            <Field name="budget" label="Preliminary owner budget ($)"/>
          </div>
          <label className="block">Requirements and findings<textarea name="notes" className={control} required maxLength={6000}/></label>
        </ActionForm>
      </details>
    </Card>
    {hasDelivery&&engagement.data.engagement_type==="rapid_precon"&&<Card title="Proposed drawing register">{proposed.length?<><p className="mb-3 text-sm text-muted-foreground">Planning candidates derived from reviewed project basis {basisRecord?.revision}. Confirm deliverables, drawing numbering, stage, owner and dates against the RFP and selected services before registering revisions.</p><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="border-b text-xs text-muted-foreground"><tr>{["Proposed number","Deliverable","Discipline","Stage","Dependency","Action"].map(label=><th key={label} className="p-2">{label}</th>)}</tr></thead><tbody>{proposed.map(item=><tr className="border-b" key={item.code}><td className="p-2 font-medium">{item.code}</td><td className="p-2">{item.title}</td><td className="p-2 capitalize">{item.discipline}</td><td className="p-2">Concept / review</td><td className="p-2">{item.dependency}</td><td className="p-2">{deliverables.data.some(row=>row.document_code===item.code&&row.status!=="superseded")?<span className="text-xs text-muted-foreground">Registered</span>:<Link className="font-medium underline" href={`/bd/engagements/${params.id}/engineering?candidate=${item.code}#register-drawing`}>Prepare {item.code}</Link>}</td></tr>)}</tbody></table></div></>:<Empty>Confirm the technology and selected service requirements in the RFP basis to prepare project-specific drawing candidates.</Empty>}<Link href={`/bd/engagements/${params.id}/intake`} className="mt-3 block text-sm underline">Review project basis and source references</Link></Card>}
    {hasDelivery&&<Card title="Drawing production readiness"><div className="mb-4 grid gap-3 grid-cols-2 sm:grid-cols-4">{[["Registered",deliverables.data.filter(item=>item.status!=="superseded").length],["Working",deliverables.data.filter(item=>item.status==="working").length],["In review",deliverables.data.filter(item=>item.status==="review").length],["Issued",deliverables.data.filter(item=>item.status==="issued").length]].map(([label,value])=><div key={label} className="rounded-lg border p-3"><div className="text-xs text-muted-foreground">{label}</div><div className="mt-1 text-xl font-semibold">{value}</div></div>)}</div>{!deliverables.data.length?<Empty>No deliverables registered. Review the RFP and selected scope, assign engineering roles, and register planned revisions with supporting evidence.</Empty>:<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="border-b text-xs text-muted-foreground"><tr>{["Discipline","Number / title","Stage","Revision","Status","Due","Source"].map(label=><th key={label} className="p-2">{label}</th>)}</tr></thead><tbody>{deliverables.data.filter(item=>item.status!=="superseded").sort((a,b)=>a.discipline.localeCompare(b.discipline)||a.document_code.localeCompare(b.document_code)).map(item=><tr className="border-b" key={item.id}><td className="p-2 capitalize">{item.discipline}</td><td className="p-2 font-medium">{item.document_code} · {item.title}</td><td className="p-2">{DELIVERY_STAGES[item.stage]}</td><td className="p-2">{item.revision}</td><td className="p-2 capitalize">{item.status}</td><td className="p-2">{item.due_on??"Pending"}</td><td className="p-2"><a className="underline" href={item.source_url}>Evidence</a></td></tr>)}</tbody></table></div>}</Card>}
    {hasDelivery&&<>
      <Card title="Engineering assignments and licenses">
        <ul className="divide-y">{assignments.data.map(row=><li key={row.id} className="space-y-1 py-2 text-sm">
          <strong>{row.person} / {ASSIGNMENT_ROLES[row.reviewer_role]} / {row.discipline}</strong>
          {row.partner_org&&<p>Partner {row.partner_org}</p>}
          <p>{row.license_source?<a className="underline" href={row.license_source}>{row.license_jurisdiction} license {row.license_reference} / Verified {row.license_verified_on} / Expires {row.license_expires_on}</a>:"License evidence unavailable"}</p>
          <a className="underline" href={row.assignment_url}>Assignment source</a>
        </li>)}</ul>
        <details className="mt-4 text-sm"><summary className="cursor-pointer font-semibold">Add discipline or review assignment</summary>
          <ActionForm action={addEngineeringRecord.bind(null,params.id,"assignment")} submitLabel="Save engineering assignment">
            <div className={grid}>
              <Select name="discipline" label="Discipline" options={disciplines}/>
              <Select name="reviewer_role" label="Assigned role" options={Object.entries(ASSIGNMENT_ROLES)}/>
              <Field name="person" label="Assignee" required/><Field name="partner_org" label="Engineering partner organization"/>
              <Field name="source_url" label="Assignment source URL" type="url" required/>
            </div>
            <fieldset className="rounded border p-2"><legend>Verified professional license</legend><div className={grid}>
              <Field name="license_jurisdiction" label="License jurisdiction"/><Field name="license_reference" label="License reference"/>
              <Field name="license_verified_on" label="Verified date" type="date"/><Field name="license_expires_on" label="Expiration date" type="date"/>
              <Field name="license_source" label="Licensing authority source URL" type="url"/>
            </div></fieldset>
          </ActionForm>
        </details>
      </Card>
      <Card title="Deliverable revisions and issue gates">
        {reviews?.error?<Empty>Review evidence unavailable.</Empty>:<div className="space-y-2">{deliverables.data.map(item=>
          <RevisionCard key={item.id} item={item} reviews={(reviews?.data??[]).filter(row=>row.revision_id===item.id)} team={assignments.data} basis={(basis?.data??[]).filter(row=>row.deliverable_id===item.id)} drawings={deliverables.data}/>)}</div>}
        <details key={selectedCandidate?.code??"manual"} id="register-drawing" open={Boolean(selectedCandidate)} className="mt-4 text-sm"><summary className="cursor-pointer font-semibold">Register a deliverable revision</summary>{selectedCandidate&&<p className="mt-2 text-muted-foreground">Proposed {selectedCandidate.code} from the reviewed RFP basis. Confirm its deliverable details, assigned author, stage and due date. Registration creates a draft revision and does not issue a drawing.</p>}
          <ActionForm action={addEngineeringRecord.bind(null,params.id,"deliverable")} submitLabel="Register drawing or document revision">
            {!!scopes.data.length&&<label className="text-sm">Reviewed package scope<select className={control} name="scope_id"><option value="">Engagement-wide scope</option>{scopes.data.map(scope=><option key={scope.id} value={scope.id}>{scope.revision}</option>)}</select></label>}
            <div className={grid}>
              <Field name="document_code" label="Document code" required value={selectedCandidate?.code}/><Field name="title" label="Deliverable title" required value={selectedCandidate?.title}/>
              <Field name="revision" label="Revision" required/><Select name="discipline" label="Discipline" options={disciplines} initial={selectedCandidate?.discipline}/>
              <Select name="stage" label="Deliverable stage" options={Object.entries(DELIVERY_STAGES)} initial={selectedCandidate?(engagement.data.service_codes.includes("engineering")?"concept":"production"):undefined}/>
              <Select name="author_id" label="Assigned author" options={assignments.data.filter(row=>["lead","partner","eor"].includes(row.reviewer_role)&&(!selectedCandidate||row.discipline===selectedCandidate.discipline)).map(row=>[row.id,row.person+" / "+row.discipline])}/>
              <Field name="source_url" label="Revision source URL" type="url" required value={selectedCandidate?basisRecord?.source_url:undefined}/><Field name="due_on" label="Delivery due date" type="date"/>
            </div>
          </ActionForm>
        </details>
      </Card>
    </>}
  </div>;
}

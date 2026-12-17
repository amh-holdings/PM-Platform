import Link from "next/link";
import { notFound } from "next/navigation";
import { bdClient } from "@/lib/bd-db";
import { formatCurrency } from "@/lib/format";
import { OVERSIGHT_KINDS, OVERSIGHT_ROLES, RESPONSIBILITIES, type OversightRecord } from "@/lib/owner-representation";
import { createClient } from "@/lib/supabase/server";
import { ActionForm } from "../../../_components/action-form";
import { Card, Empty } from "../../../_components/fields";
import { addOversightAssignment, addOversightRecord, prepareOversightReport, reviewOversightRecord } from "./actions";

const control="mt-1 block w-full rounded border bg-background p-2 text-sm";
const grid="grid gap-3 sm:grid-cols-2 lg:grid-cols-3";
function Field({name,label,type="text",required=false}:{name:string;label:string;type?:string;required?:boolean}){
  return <label className="block text-sm">{label}<input className={control} name={name} type={type} required={required}/></label>;
}
function Select({name,label,options,optional=false}:{name:string;label:string;options:[string,string][];optional?:boolean}){
  return <label className="block text-sm">{label}<select className={control} name={name} required={!optional}>
    <option value="">{optional?"None":"Choose"}</option>
    {options.map(([key,text])=><option key={key} value={key}>{text}</option>)}
  </select></label>;
}
function OversightItem({row,assignee}:{row:OversightRecord;assignee:string|undefined}){
  return <details className="rounded border p-3 text-sm">
    <summary className="cursor-pointer font-semibold">{row.title} / {OVERSIGHT_KINDS[row.kind]} / {row.status}</summary>
    <div className="mt-3 space-y-2">
      <p>{RESPONSIBILITIES[row.responsibility]} responsibility / {row.observed_on}{row.due_on?" / Due "+row.due_on:""}</p>
      <p>{row.kind==="owner_decision"?"Recorded owner action":"Advisory record"} / {assignee??"Assignment unavailable"}</p>
      {row.progress_pct!==null&&<p>Observed progress {row.progress_pct}%</p>}
      {row.budget_cents!==null&&<p>{row.kind==="owner_budget"?"Owner budget":"Advisory estimate"} {formatCurrency(Number(row.budget_cents)/100)}</p>}
      {row.baseline_on&&<p>Owner baseline {row.baseline_on} / Forecast {row.forecast_on}</p>}
      <p className="whitespace-pre-wrap">{row.internal_note}</p>
      {row.owner_summary&&<p className="rounded bg-muted p-2">Owner-facing wording<br/>{row.owner_summary}</p>}
      <a href={row.source_url} className="underline">Source evidence</a>
      {row.review_source&&<p><a href={row.review_source} className="underline">Reviewed evidence</a></p>}
      {row.status==="draft"&&<ActionForm action={reviewOversightRecord.bind(null,row.engagement_id,row.id)} submitLabel="Record oversight review">
        <Field name="review_source" type="url" label="Independent review or owner decision evidence URL" required/>
        <label className="flex gap-2"><input type="checkbox" name="confirm" required/>I confirmed the source, responsibilities, and any owner-facing wording.</label>
      </ActionForm>}
    </div>
  </details>;
}
export default async function OversightPage({params}:{params:{id:string}}){
  const client=createClient(),db=bdClient(client);
  const [engagement,assignments,records,reports]=await Promise.all([
    db.from("service_engagements").select("id,opportunity_id,project_id,service_codes").eq("id",params.id).maybeSingle(),
    db.from("owner_rep_assignments").select("*").eq("engagement_id",params.id).order("starts_on",{ascending:false}),
    db.from("owner_rep_records").select("*").eq("engagement_id",params.id).order("observed_on",{ascending:false}).order("created_at",{ascending:false}),
    db.from("owner_rep_reports").select("id,title,period_start,period_end,reviewed_at").eq("engagement_id",params.id).order("reviewed_at",{ascending:false}),
  ]);
  if(!engagement.data?.service_codes.includes("oversight"))notFound();
  if(assignments.error||records.error||reports.error)return <Card><Empty>Oversight records unavailable.</Empty></Card>;
  const origin=engagement.data.opportunity_id?await db.from("bd_opportunities").select("project_id").eq("id",engagement.data.opportunity_id).maybeSingle():null;
  const project=engagement.data.project_id??origin?.data?.project_id;
  const [schedule,rfis,submittals,changes]=project?await Promise.all([
    client.from("schedule_tasks").select("id,task_name,wbs_code").eq("project_id",project).order("sort_order").limit(150),
    client.from("rfis").select("id,subject").eq("project_id",project).order("created_at",{ascending:false}).limit(100),
    db.from("project_submittals").select("id,subject,submittal_no").eq("project_id",project).order("submitted_on",{ascending:false}).limit(100),
    client.from("change_orders").select("id,co_number,description").eq("project_id",project).order("created_at",{ascending:false}).limit(100),
  ]):[null,null,null,null];
  const sourceOptions:[string,string][]=[
    ...(schedule?.data??[]).map(row=>["schedule/"+row.id,"Schedule / "+row.wbs_code+" "+row.task_name] as [string,string]),
    ...(rfis?.data??[]).map(row=>["rfi/"+row.id,"RFI / "+(row.subject??"Untitled")] as [string,string]),
    ...(submittals?.data??[]).map(row=>["submittal/"+row.id,"Submittal / "+row.submittal_no+" "+(row.subject??"")] as [string,string]),
    ...(changes?.data??[]).map(row=>["change_order/"+row.id,"Change / "+row.co_number+" "+(row.description??"")] as [string,string]),
  ];
  const reviewed=records.data.filter(row=>row.status==="reviewed");
  const progress=reviewed.find(row=>row.kind==="progress"),budget=reviewed.find(row=>row.kind==="owner_budget");
  const schedulePosition=reviewed.find(row=>row.kind==="schedule");
  const decision=reviewed.find(row=>row.kind==="owner_decision");
  const base="/bd/engagements/"+params.id+"/oversight";
  return <div className="space-y-5">
    <header><Link href={"/bd/engagements/"+params.id} className="text-sm underline">Engagement dashboard</Link>
      <h1 className="mt-2 text-2xl font-semibold">Owner&apos;s representation</h1>
      <p className="text-sm text-muted-foreground">Independent observations, advisory recommendations, and documented owner decisions.</p>
      {project&&<div className="mt-2 flex flex-wrap gap-3 text-sm">{[["Field reports","field-reports"],["Construction schedule","schedule"],["RFI register","rfis"],
        ["Procurement","procurement"],["Change orders","change-orders"]].map(([label,slug])=>
        <Link key={slug} href={"/projects/"+project+"/"+slug} className="underline">{label}</Link>)}</div>}
    </header>
    <Card title="Owner oversight">
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {[["Reviewed progress",progress?progress.progress_pct+"%":"Unreported"],
          ["Owner budget",budget?formatCurrency(Number(budget.budget_cents)/100):"Unreported"],
          ["Owner schedule forecast",schedulePosition?.forecast_on??"Unreported"],
          ["Latest owner decision",decision?.observed_on??"Unreported"]].map(([key,total])=>
          <div key={key}><dt className="text-xs text-muted-foreground">{key}</dt><dd className="font-semibold">{total}</dd></div>)}
      </dl>
    </Card>
    <Card title="Representation assignments">
      <ul className="divide-y text-sm">{assignments.data.map(row=><li key={row.id} className="py-2">
        <strong>{row.name} / {OVERSIGHT_ROLES[row.role]}</strong><p className="whitespace-pre-wrap">{row.authority_scope}</p>
        <a href={row.source_url} className="underline">Source authority / {row.starts_on}{row.ends_on?" to "+row.ends_on:""}</a>
      </li>)}</ul>
      <details className="mt-3 text-sm"><summary className="cursor-pointer font-semibold">Add assignment</summary>
        <ActionForm action={addOversightAssignment.bind(null,params.id)} submitLabel="Save representation assignment">
          <div className={grid}>
            <Field name="name" label="Assigned person" required/><Select name="role" label="Assignment role" options={Object.entries(OVERSIGHT_ROLES)}/>
            <Field name="source_url" label="Authority source URL" type="url" required/>
            <Field name="starts_on" label="Assignment start" type="date" required/><Field name="ends_on" label="Assignment end" type="date"/>
          </div>
          <label className="block">Scope of authority<textarea className={control} name="authority_scope" required maxLength={3000}/></label>
        </ActionForm>
      </details>
    </Card>
    <Card title="Observations and owner decisions">
      {!records.data.length?<Empty>No observations or recommendations recorded.</Empty>:<div className="space-y-2">
        {records.data.map(row=><OversightItem key={row.id} row={row} assignee={assignments.data.find(a=>a.id===row.assignment_id)?.name}/>)}
      </div>}
      {!!assignments.data.length&&<details className="mt-3 text-sm"><summary className="cursor-pointer font-semibold">Add sourced oversight record</summary>
        <ActionForm action={addOversightRecord.bind(null,params.id)} submitLabel="Save oversight record">
          <div className={grid}>
            <Field name="title" label="Title" required/><Select name="kind" label="Activity" options={Object.entries(OVERSIGHT_KINDS)}/>
            <Select name="responsibility" label="Delivery responsibility" options={Object.entries(RESPONSIBILITIES)}/>
            <Select name="assignment_id" label="Responsible assignment" options={assignments.data.map(row=>[row.id,row.name+" / "+OVERSIGHT_ROLES[row.role]])}/>
            <Field name="observed_on" label="Actual date" type="date" required/><Field name="due_on" label="Follow-up date" type="date"/>
            <Field name="source_url" label="Source evidence URL" type="url" required/><Select optional name="related" label="Linked project source" options={sourceOptions}/>
            <Field name="progress_pct" label="Observed percent (progress only)"/>
            <Field name="budget" label="Owner budget or advisory change amount ($)"/>
            <Field name="baseline_on" label="Owner baseline date" type="date"/><Field name="forecast_on" label="Forecast date" type="date"/>
          </div>
          <label className="block">Internal evidence and recommendation<textarea className={control} name="internal_note" required maxLength={6000}/></label>
          <label className="block">Owner-facing summary<textarea className={control} name="owner_summary" maxLength={3000}/></label>
        </ActionForm>
      </details>}
    </Card>
    <Card title="Independent owner reports">
      <ul className="space-y-2 text-sm">{reports.data.map(row=><li key={row.id}><Link className="underline" href={base+"/report/"+row.id}>
        {row.title} / {row.period_start} to {row.period_end}
      </Link></li>)}</ul>
      <details className="mt-3 text-sm"><summary className="cursor-pointer font-semibold">Freeze reviewed owner report</summary>
        <ActionForm action={prepareOversightReport.bind(null,params.id)} submitLabel="Save reviewed owner report">
          <div className={grid}>
            <Field name="title" label="Report title" required/><Field name="period_start" label="Reporting period start" type="date" required/>
            <Field name="period_end" label="Reporting period end" type="date" required/>
          </div>
          <label className="block">Internal review note<textarea className={control} name="review_note" required maxLength={2000}/></label>
          <label className="flex gap-2"><input name="confirm" type="checkbox" required/>I reviewed the included owner-facing wording and authority boundaries.</label>
        </ActionForm>
      </details>
    </Card>
  </div>;
}

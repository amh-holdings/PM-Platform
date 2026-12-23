import {SourceLibrary} from "../takeoff/source-library";
import {TakeoffUploader} from "../takeoff/takeoff-uploader";
import {MarketEscalation} from "./market-escalation";
import {bidSheetClient} from "@/lib/bid-sheet-db";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { bdClient,loadBdOwners,type BdPreconRecord,type BdOwner } from "@/lib/bd-db";
import { REGISTER_KINDS,isRegisterKind,riskScore,CONTINGENCY_BANDS,isActiveRecord,type RegisterKind } from "@/lib/preconstruction";
import { todayIso } from "@/lib/bd";
import { formatCurrency,formatDate } from "@/lib/format";
import { Input } from "@/components/ui/input";
import { ActionForm } from "../../../_components/action-form";
import { Card,Empty,Field,Select,TextArea,TextLink } from "../../../_components/fields";
import { saveRegisterRecord } from "../../../register-actions";

function RecordFields({kind,row,owners}:{kind:RegisterKind;row?:BdPreconRecord;owners:BdOwner[]}){
  const id=(key:string)=>(row?.id??"new")+"_"+key;
  return <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
    <Field label={kind==="rfi"?"Question":kind==="risk"?"Risk":kind==="milestone"?"Milestone":"Title"} htmlFor={id("title")} required><Input id={id("title")} name="title" required defaultValue={row?.title??""}/></Field>
    <Field label="Status" htmlFor={id("status")}><Select id={id("status")} name="status" defaultValue={row?.status} options={REGISTER_KINDS[kind].statuses.map(value=>({value,label:value.replaceAll("_"," ")}))}/></Field>
    <Field label="Owner" htmlFor={id("owner_id")}><Select id={id("owner_id")} name="owner_id" blank="Unassigned" defaultValue={row?.owner_id} options={owners.map(o=>({value:o.id,label:o.name}))}/></Field>
    <Field label={kind==="milestone"?"Planned date":"Due date"} htmlFor={id("due_date")} required={kind==="milestone"}><Input id={id("due_date")} name="due_date" type="date" required={kind==="milestone"} defaultValue={row?.due_date??""}/></Field>
    <Field label="Actual / received date" htmlFor={id("actual_date")}><Input id={id("actual_date")} name="actual_date" type="date" max={todayIso()} defaultValue={row?.actual_date??""}/></Field>
    <Field label="Reference / number" htmlFor={id("reference")}><Input id={id("reference")} name="reference" defaultValue={row?.reference??""}/></Field>
    {kind==="document"&&<Field label="Revision" htmlFor={id("revision")}><Input id={id("revision")} name="revision" defaultValue={row?.revision??""}/></Field>}
    <Field label="Source document / email link" htmlFor={id("source_url")} className="sm:col-span-2"><Input id={id("source_url")} name="source_url" type="url" defaultValue={row?.source_url??""}/></Field>
    {kind==="risk"&&<><Field label="Likelihood (1–5)" htmlFor={id("likelihood")} required><Input id={id("likelihood")} name="likelihood" type="number" min="1" max="5" step="1" required defaultValue={row?.likelihood??""}/></Field><Field label="Impact (1–5)" htmlFor={id("impact")} required><Input id={id("impact")} name="impact" type="number" min="1" max="5" step="1" required defaultValue={row?.impact??""}/></Field><Field label="Proposed allowance ($)" htmlFor={id("allowance")}><Input id={id("allowance")} name="allowance" type="number" min="0" step="0.01" defaultValue={row?.allowance??""}/></Field></>}
    <Field label={kind==="risk"?"Evidence / mitigation":"Notes / basis"} htmlFor={id("notes")} className="sm:col-span-2"><TextArea id={id("notes")} name="notes" defaultValue={row?.notes}/></Field>
    {kind==="rfi"&&<Field label="Answer / addendum" htmlFor={id("response")} className="sm:col-span-2"><TextArea id={id("response")} name="response" defaultValue={row?.response}/></Field>}
  </div>;
}
export default async function RegistersPage({params,searchParams}:{params:{id:string};searchParams:{kind?:string}}){
  const supabase=createClient(),db=bdClient(supabase);
  const {data:opp}=await db.from("bd_opportunities").select("id,name").eq("id",params.id).maybeSingle();
  if(!opp)notFound();
  const kind=isRegisterKind(searchParams.kind??"")?searchParams.kind as RegisterKind:"document";
  const [result,owners]=await Promise.all([db.from("bd_precon_records").select("*").eq("opportunity_id",opp.id).order("created_at",{ascending:false}),loadBdOwners(supabase)]);
  const records=result.data??[],rows=records.filter(r=>r.kind===kind);
  const sheet=kind==="risk"?await bidSheetClient(supabase).from("bid_sheets").select("id,risk_escalation,escalation_pct").eq("opportunity_id",opp.id).maybeSingle():null;
  const risks=records.filter(r=>r.kind==="risk"&&r.status!=="closed");
  return <div className="space-y-6"><header><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Preconstruction controls</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">{["document","rfi"].includes(kind)?"Documents & RFIs":kind==="milestone"?"Milestones":"Risk & Scope"}</h1><p className="mt-1 text-sm text-muted-foreground">Manage source records and decisions without changing the commercial stage or approved pricing.</p></header>
    <section className="grid grid-cols-2 gap-4 rounded-2xl border border-border bg-card p-4 text-foreground sm:grid-cols-3">{[{label:"Records",n:rows.length},{label:"Active / incomplete",n:rows.filter(r=>isActiveRecord(r.kind,r.status)).length},{label:"Other recorded states",n:rows.filter(r=>!isActiveRecord(r.kind,r.status)).length}].map(x=><div key={x.label}><p className="text-xs uppercase tracking-wider text-muted-foreground">{x.label}</p><p className="mt-1 text-3xl font-semibold tabular-nums">{result.error?"-":x.n}</p></div>)}</section>
    <nav className="flex flex-wrap gap-2" aria-label="Preconstruction registers">{Object.entries(REGISTER_KINDS).filter(([key])=>["document","rfi"].includes(kind)?["document","rfi"].includes(key):kind==="milestone"?key==="milestone":["risk","assumption","exclusion"].includes(key)).map(([key,cfg])=><a key={key} href={`?kind=${key}`} aria-current={key===kind?"page":undefined} className={`rounded-md border px-3 py-2 text-sm ${key===kind?"bg-foreground text-background":""}`}>{cfg.label}{key==="document"?"":` (${records.filter(r=>r.kind===key&&isActiveRecord(r.kind,r.status)).length})`}</a>)}</nav>
    {result.error?<Card><Empty>Registers unavailable. Check migration 0110 and access.</Empty></Card>:<>
    {kind==="risk"&&<MarketEscalation oppId={opp.id} sheet={sheet?.data?{id:sheet.data.id,current:Number(sheet.data.risk_escalation),flat:Number(sheet.data.escalation_pct)}:null}/>}
    {kind==="risk"&&<Card title="Risk and contingency review" action={<TextLink href={`/bd/opportunities/${opp.id}/bid-sheet`}>Review estimate contingency</TextLink>}><div className="grid gap-3 sm:grid-cols-3"><div><p className="text-xs text-muted-foreground">Open / accepted risks</p><p className="text-xl font-semibold">{risks.length}</p></div><div><p className="text-xs text-muted-foreground">Recorded manual score total</p><p className="text-xl font-semibold">{risks.reduce((sum,r)=>sum+(riskScore(r.likelihood,r.impact)??0),0)}</p></div><div><p className="text-xs text-muted-foreground">Proposed allowances (not applied)</p><p className="text-xl font-semibold">{formatCurrency(risks.reduce((sum,r)=>sum+Number(r.allowance??0),0))}</p></div></div><p className="mt-3 text-sm text-muted-foreground">Runbook bands: {CONTINGENCY_BANDS.map(b=>`${b.label} ${b.percent}%`).join(", ")}. The manual register score is not the full template score. Review the governing risk template, avoid duplicate allowances and approve the contingency in the estimate. No automatic rate changes.</p></Card>}
    {kind==="rfi"&&<div className="rounded-xl border bg-card p-4"><h2 className="font-semibold">Commercial disposition</h2><p className="mt-1 text-sm text-muted-foreground">Unanswered RFIs block proposal approval and submission unless a single linked disposition is frozen in the proposal. Copy the RFI reference below into a verified assumption or exclusion (include its exact title in the client clarifications or exclusions), or an accepted risk with a positive allowance carried in the estimate Allowances field. Do not double count.</p><div className="mt-3 flex flex-wrap gap-3"><TextLink href={"/bd/opportunities/"+opp.id+"/registers?kind=risk"}>Review risk</TextLink><TextLink href={"/bd/opportunities/"+opp.id+"/registers?kind=assumption"}>Record assumption</TextLink><TextLink href={"/bd/opportunities/"+opp.id+"/registers?kind=exclusion"}>Record exclusion</TextLink><TextLink href={"/bd/opportunities/"+opp.id+"/proposals"}>Review proposal</TextLink></div></div>}
    {kind==="document"&&<><SourceLibrary opportunityId={opp.id}/><details className="rounded-xl border bg-card p-4"><summary className="cursor-pointer font-semibold">Upload bid drawings & quantity files</summary><div className="mt-3"><TakeoffUploader opportunityId={opp.id}/></div></details><p className="text-sm text-muted-foreground">Document review files every upload and marks older versions superseded. Nothing is registered by hand.</p></>}
    {kind==="milestone"&&<p className="text-sm text-muted-foreground">Planned and actual key dates belong to this opportunity. Estimate phase durations remain in the bid sheet; reconcile them before approval.</p>}
    {kind!=="document"&&<>
    <Card title={`${REGISTER_KINDS[kind].label} (${rows.length})`}>{!rows.length?<Empty>No records yet.</Empty>:<div className="space-y-2">{rows.map(r=><details key={r.id} className="rounded-xl border bg-muted/20 p-4"><summary className="cursor-pointer text-sm"><span className="font-medium">{r.reference?r.reference+" - ":""}{r.title}</span><span className="ml-2 text-muted-foreground">{r.status.replaceAll("_"," ")}{r.revision?` / Rev ${r.revision}`:""}{r.due_date?` / ${formatDate(r.due_date)}`:""}{kind==="risk"?` / Score ${riskScore(r.likelihood,r.impact)??"-"}`:""}</span></summary>{kind==="rfi"&&<p className="mt-2 select-all text-xs text-muted-foreground">Disposition reference: RFI:{r.id}</p>}<div className="mt-3 space-y-3">{r.source_url&&<a href={r.source_url} target="_blank" rel="noreferrer" className="text-sm underline">Open source</a>}<ActionForm action={saveRegisterRecord.bind(null,opp.id,kind,r.id)} submitLabel="Save record"><RecordFields kind={kind} row={r} owners={owners}/></ActionForm></div></details>)}</div>}</Card>
    <details className="rounded-xl border bg-card p-5" open={!rows.length}><summary className="cursor-pointer text-base font-semibold">Add {kind}</summary><div className="mt-4"><ActionForm action={saveRegisterRecord.bind(null,opp.id,kind,null)} submitLabel="Add record"><RecordFields kind={kind} owners={owners}/></ActionForm></div></details>
    </>}
    </>}
  </div>;
}

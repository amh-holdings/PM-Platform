import {FeasibilityContext} from "../../../_components/feasibility-context";
import Link from "next/link";
import { notFound } from "next/navigation";
import { bdClient } from "@/lib/bd-db";
import { formatCurrency } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { COST_KINDS, FEE_MODES, FEE_PURPOSES, serviceProfitability, type FeeRevision, type ServiceFeeEvent } from "@/lib/service-fees";
import { ActionForm } from "../../../_components/action-form";
import { Card, Empty, Field } from "../../../_components/fields";
import { addCommentRound, addFeeRevision, addServiceCost, changeFeeStatus } from "../../fee-actions";

const control = "block w-full rounded-md border bg-background p-2 text-sm";
const dollars = (cents: number | null) => cents === null ? "Unverified" : formatCurrency(Number(cents) / 100);

function FeeReview({ row, events, isAmh, scopeLabel }: { row: FeeRevision; events: ServiceFeeEvent[]; isAmh: boolean; scopeLabel?:string }) {
  const open = row.purpose !== "free_screen" && (row.status === "draft" || row.status === "approved");
  return <details className="rounded-md border p-3 text-sm">
    <summary className="cursor-pointer font-semibold">{row.revision}{scopeLabel?" / "+scopeLabel:""} / {FEE_PURPOSES[row.purpose]} / {row.status} / {dollars(row.fee_cents)}</summary>
    <div className="mt-3 space-y-3">
      <p>{FEE_MODES[row.mode]} / {row.term_months} {row.term_months === 1 ? "period" : "months"} / Budget {dollars(row.budget_cents===null?null:Number(row.budget_cents)+Number(row.overhead_cents??0))} · Overhead {dollars(row.overhead_cents??null)}</p>
      <p>Jurisdiction adjustment {dollars(row.jurisdiction_cents)} / Complexity adjustment {dollars(row.complexity_cents)}</p>
      <p className="whitespace-pre-wrap">{row.basis}</p>
      <a href={row.evidence_url} className="underline">Pricing evidence</a>
      {open && <ActionForm action={changeFeeStatus.bind(null,row.engagement_id,row.id,row.status==="draft"?"approve":"activate")}
        submitLabel={row.status==="draft"?"Approve fee internally":"Record signed fee and deposit"}>
        <label>Review note<textarea name="note" className={control} required maxLength={3000} /></label>
        {row.status==="approved" && <div className="grid gap-2 sm:grid-cols-3">
          <label>Signed proposal URL<input name="signed_proposal_url" type="url" className={control} required /></label>
          <label>Deposit evidence URL<input name="deposit_url" type="url" className={control} required /></label>
          {isAmh && <label>Amanda approval evidence URL<input name="amanda_approval_url" type="url" className={control} required={row.purpose==="base"||row.purpose==="additional_scope"} /></label>}
          {row.purpose==="additional_comments"&&<label>Existing signed comment pricing terms URL
            <input name="existing_terms_url" type="url" className={control}/>
          </label>}
        </div>}
      </ActionForm>}
      {open && <details><summary className="cursor-pointer">Supersede revision</summary>
        <ActionForm action={changeFeeStatus.bind(null,row.engagement_id,row.id,"supersede")} submitLabel="Supersede fee revision">
          <label>Review note<textarea name="note" className={control} required maxLength={3000} /></label>
        </ActionForm>
      </details>}
      {events.map(event=><div key={event.id} className="rounded border p-2">
        <p>{event.event} / {event.created_at.slice(0,10)} / {event.note}</p>
        <div className="flex flex-wrap gap-2">
          {event.signed_proposal_url&&<a href={event.signed_proposal_url} className="underline">Signed proposal</a>}
          {event.deposit_url&&<a href={event.deposit_url} className="underline">Deposit</a>}
          {event.amanda_approval_url&&<a href={event.amanda_approval_url} className="underline">Amanda approval</a>}
          {event.existing_terms_url&&<a href={event.existing_terms_url} className="underline">Existing signed comment terms</a>}
        </div>
      </div>)}
    </div>
  </details>;
}

export default async function FeePage({ params }: { params: { id: string } }) {
  const db = bdClient(createClient());
  const e = await db.from("service_engagements").select("*").eq("id",params.id).maybeSingle();
  if (!e.data || e.error) notFound();
  const engagement = e.data;
  const [catalog, revisions, costs, rounds, scopes, allocations] = await Promise.all([
    db.from("service_catalog_versions").select("id,name,revision,planning_hours").eq("operating_company",engagement.operating_company)
      .in("service_code",engagement.service_codes).order("name").limit(250),
    db.from("service_fee_revisions").select("*").eq("engagement_id",params.id).order("created_at",{ascending:false}),
    db.from("service_actual_costs").select("*").eq("engagement_id",params.id).order("posted_on",{ascending:false}),
    db.from("service_comment_rounds").select("*").eq("engagement_id",params.id).order("round_number"),
    db.from("service_package_scopes").select("id,revision").eq("engagement_id",params.id).order("created_at",{ascending:false}),
    db.from("service_retainer_usage").select("id").eq("engagement_id",params.id).limit(1),
  ]);
  if (catalog.error || revisions.error || costs.error || rounds.error || scopes.error || allocations.error) return <Card><Empty>Fee records are unavailable.</Empty></Card>;
  const events = revisions.data.length ? await db.from("service_fee_events").select("*")
    .in("revision_id",revisions.data.map(row=>row.id)).order("created_at",{ascending:false}) : null;
  const totals = serviceProfitability(revisions.data,costs.data);
  const active = revisions.data.some(row=>row.status==="active" && ["base","amendment"].includes(row.purpose));
  const canLogCost=active||revisions.data.some(row=>row.purpose==="free_screen"&&row.status==="draft")||allocations.data.length>0;
  const activeScopes=Array.from(new Set(revisions.data.filter(row=>row.status==="active"&&["base","amendment"].includes(row.purpose)).map(row=>row.scope_id)));
  const scopeNames=new Map(scopes.data.map(scope=>[scope.id,scope.revision]));
  const moneyFields = [
    ["base_fee","Fixed fee or monthly retainer ($)"],["jurisdiction","Jurisdiction adjustment ($)"],
    ["complexity","Complexity adjustment ($)"],["labor_rate","Internal labor rate ($/hour)"],
    ["partner","Partner and subcontractor budget ($)"],["other_cost","Other delivery budget ($)"],["overhead","Overhead budget assumption ($)"],
  ];
  return <div className="space-y-5">
    <header><div className="flex gap-4 text-sm"><Link href={"/bd/engagements/"+params.id} className="underline">Engagement dashboard</Link>
      <Link href="/bd/engagements/catalog" className="underline">Service catalog</Link></div>
      <h1 className="mt-2 text-2xl font-semibold">Professional service fees</h1>
    </header>
    <FeasibilityContext engagementId={params.id}/>
    <Card title="Fees, delivery cost and profitability">
      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        {[["Active fees",totals.fee],["Delivery budget",totals.budget],["Actual costs",totals.actual],
          ["Budget remaining",totals.budgetRemaining],["Fee less recorded actuals",totals.actualProfit]].map(([label,value])=>
          <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-semibold tabular-nums">{dollars(value as number)}</dd></div>)}
      </dl>
      {!canLogCost&&<p className="mt-3 text-sm text-muted-foreground">Delivery logging opens after the commercial evidence is recorded.</p>}
    </Card>
    <Card title="Current professional service pricing basis">
      {revisions.data.filter(row=>row.status!=="superseded"&&row.purpose!=="free_screen").length ? revisions.data.filter(row=>row.status!=="superseded"&&row.purpose!=="free_screen").map(row=>{
        const labor=row.hours===null||row.labor_rate_cents===null?null:Math.round(Number(row.hours)*Number(row.labor_rate_cents));
        const cost=row.budget_cents===null||row.overhead_cents===null?null:Number(row.budget_cents)+Number(row.overhead_cents);
        const profit=cost===null?null:Number(row.fee_cents)-cost;
        return <div key={row.id} className="rounded-lg border p-4"><div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold">{row.revision} · {FEE_PURPOSES[row.purpose]}</h3><span className="rounded bg-muted px-2 py-1 text-xs capitalize">{row.status}</span></div><dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[
          ["Estimated hours",row.hours==null?"Unverified":String(row.hours)], ["Internal labor",dollars(labor)], ["Partner / subcontractor",dollars(row.partner_cents)], ["Overhead",dollars(row.overhead_cents)], ["Client fee",dollars(row.fee_cents)], ["Delivery cost",dollars(cost)], ["Gross profit",dollars(profit)], ["Profit margin",profit===null||!row.fee_cents?"Unverified":(profit/Number(row.fee_cents)*100).toFixed(1)+"%"],
        ].map(([label,value])=><div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 font-semibold tabular-nums">{value}</dd></div>)}</dl><details className="mt-3 text-sm"><summary className="cursor-pointer font-medium">Pricing basis and evidence</summary><p className="mt-2 whitespace-pre-wrap">{row.basis}</p><a className="underline" href={row.evidence_url}>Source evidence</a></details></div>;
      }):<Empty>Prepare a reviewed fee revision to establish a delivery cost and margin.</Empty>}
    </Card>
    <Card title="Fee revisions">
      {revisions.data.length ? <div className="space-y-3">{revisions.data.map(row=><FeeReview key={row.id} row={row}
        scopeLabel={row.scope_id?scopeNames.get(row.scope_id):undefined} events={(events?.data??[]).filter(event=>event.revision_id===row.id)} isAmh={engagement.operating_company==="AMH"}/>)}</div>
        : <Empty>No fee revisions.</Empty>}
    </Card>
    <Card title="Prepare fee revision">
      {!catalog.data.length ? <Empty>Register a reviewed catalog version for this operating company and service.</Empty> :
        <ActionForm action={addFeeRevision.bind(null,params.id)} submitLabel="Save draft fee">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Catalog version" htmlFor="catalog_version_id" required><select name="catalog_version_id" id="catalog_version_id" className={control} required>
              <option value="">Choose reviewed scope</option>
              {catalog.data.map(item=><option key={item.id} value={item.id}>{item.name} / {item.revision}{item.planning_hours!==null?" / "+item.planning_hours+" planning hours":""}</option>)}
            </select></Field>
            {scopes.data.length>0&&<Field label="Reviewed package scope" htmlFor="fee_scope"><select id="fee_scope" name="scope_id" className={control}><option value="">Engagement / portfolio-wide terms</option>{scopes.data.map(scope=><option key={scope.id} value={scope.id}>{scope.revision}</option>)}</select></Field>}
            <Field label="Fee revision" htmlFor="revision" required><input name="revision" id="revision" className={control} required maxLength={50}/></Field>
            <Field label="Purpose" htmlFor="purpose" required><select name="purpose" id="purpose" className={control}>
              {Object.entries(FEE_PURPOSES).map(([key,value])=><option key={key} value={key}>{value}</option>)}
            </select></Field>
            <Field label="Fee mode" htmlFor="mode" required><select name="mode" id="mode" className={control}>
              {Object.entries(FEE_MODES).map(([key,value])=><option key={key} value={key}>{value}</option>)}
            </select></Field>
            <Field label="Retainer term (months)" htmlFor="term_months"><input name="term_months" id="term_months" type="number" min="1" max="60" defaultValue="1" className={control}/></Field>
            <Field label="Estimated internal hours" htmlFor="hours"><input name="hours" id="hours" type="number" step=".01" min="0" className={control}/></Field>
            {moneyFields.map(([key,label])=><Field key={key} label={label} htmlFor={key} required={key==="base_fee"}>
              <input name={key} id={key} inputMode="decimal" className={control} required={key==="base_fee"}/>
            </Field>)}
            <Field label="Pricing evidence URL" htmlFor="evidence_url" required><input name="evidence_url" id="evidence_url" type="url" className={control} required /></Field>
          </div>
          <label>Fee basis and adjustment rationale<textarea name="basis" className={control} required maxLength={3000} /></label>
          <p className="text-xs text-muted-foreground">Leave unverified cost inputs blank. Enter zero only for a verified zero cost.</p>
        </ActionForm>}
    </Card>
    <Card title="Actual delivery costs">
      {!!costs.data.length && <ul className="mb-3 divide-y text-sm">
        {costs.data.map(row=><li key={row.id} className="flex flex-wrap justify-between gap-2 py-2">
          <a className="underline" href={row.source_url}>{row.posted_on} / {COST_KINDS[row.kind]} / {row.description}</a><strong>{dollars(row.cents)}</strong>
        </li>)}
      </ul>}
      {canLogCost && <ActionForm action={addServiceCost.bind(null,params.id)} submitLabel="Record actual cost">
        <div className="grid gap-3 sm:grid-cols-3">
          {scopes.data.length>0&&<label>Scope<select name="scope_id" className={control}><option value="">Engagement / retainer</option>{scopes.data.map(scope=><option key={scope.id} value={scope.id}>{scope.revision}</option>)}</select></label>}
          <label>Cost category<select name="kind" className={control}>{Object.entries(COST_KINDS).map(([key,value])=><option key={key} value={key}>{value}</option>)}</select></label>
          <label>Posted date<input name="posted_on" type="date" className={control} required/></label>
          <label>Cost ($)<input name="amount" inputMode="decimal" className={control} required/></label>
          <label>Description<input name="description" className={control} required maxLength={1000}/></label>
          <label>Cost source URL<input name="source_url" type="url" className={control} required/></label>
          <label>Source row or reference<input name="source_ref" className={control} required maxLength={150}/></label>
        </div>
      </ActionForm>}
    </Card>
    <Card title="Comment response rounds">
      <p className="text-sm text-muted-foreground">One response round is included. Each additional round requires a separate active fee revision.</p>
      {!!rounds.data.length&&<ul className="my-2 space-y-1 text-sm">{rounds.data.map(round=><li key={round.id}>
        <a className="underline" href={round.source_url}>Round {round.round_number} / {round.fee_revision_id?"Additional fee":"Included"}</a>
      </li>)}</ul>}
      {activeScopes.map(scope=>{
        const scopeRounds=rounds.data.filter(row=>row.scope_id===scope),nextRound=scopeRounds.length+1;
        const unusedRoundFees=revisions.data.filter(row=>row.status==="active"&&row.purpose==="additional_comments"&&row.scope_id===scope&&!rounds.data.some(round=>round.fee_revision_id===row.id));
        if(nextRound>1&&!unusedRoundFees.length)return null;
        return <ActionForm key={scope??"legacy"} action={addCommentRound.bind(null,params.id,nextRound)} submitLabel="Record comment round">
          <input name="scope_id" type="hidden" value={scope??""}/>
          {scope&&<p>{scopeNames.get(scope)} · Round {nextRound}</p>}
          <label>Review-round evidence URL<input type="url" name="source_url" className={control} required/></label>
          {nextRound>1&&<label>Active additional round fee<select name="fee_revision_id" className={control} required>
            <option value="">Choose additional fee</option>{unusedRoundFees.map(row=><option key={row.id} value={row.id}>{row.revision} / {dollars(row.fee_cents)}</option>)}
          </select></label>}
        </ActionForm>;
      })}
    </Card>
  </div>;
}

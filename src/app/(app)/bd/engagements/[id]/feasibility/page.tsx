import Link from "next/link";
import {notFound} from "next/navigation";
import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {ActionForm} from "../../../_components/action-form";
import {Card,Empty,Field} from "../../../_components/fields";
import {recordFeasibility} from "./actions";

const control="block w-full rounded-md border bg-background p-2 text-sm";
const technologyLabels={ground_mount:"Ground mount PV",rooftop:"Rooftop PV",bess_screening:"BESS screening",other:"Other"};

export default async function FeasibilityPage({params}:{params:{id:string}}){
  const db=bdClient(createClient());
  const [engagement,records,reviews]=await Promise.all([
    db.from("service_engagements").select("service_codes").eq("id",params.id).maybeSingle(),
    db.from("engineering_site_records").select("*").eq("engagement_id",params.id).in("status",["open","verified","resolved"]),
    db.from("feasibility_review_versions").select("*").eq("engagement_id",params.id).order("reviewed_at",{ascending:false}),
  ]);
  if(!engagement.data?.service_codes.includes("feasibility"))notFound();
  if(records.error||reviews.error)return <Card><Empty>Feasibility records are unavailable.</Empty></Card>;
  return <main className="space-y-5">
    <Link href={"/bd/engagements/"+params.id} className="text-sm underline">Engagement dashboard</Link>
    <h1 className="text-2xl font-semibold">Site feasibility review</h1>
    <p className="text-sm text-muted-foreground">Manual planning assessment. Verify source records before review. Utility capacity, permits and surveys require authoritative confirmation.</p>
    <Card title="Reviewed assessments">
      {!reviews.data.length?<Empty>No completed feasibility review.</Empty>:reviews.data.map(review=><article key={review.id} className="space-y-2 rounded-md border p-3 text-sm">
        <h2 className="font-semibold">{review.address} · {review.revision}</h2>
        <p>{technologyLabels[review.technology]} · {review.size_basis} · {review.decision}</p>
        <p className="whitespace-pre-wrap">{review.rationale}</p>
        <p>Utility capacity: {review.utility_capacity}</p>
        <p className="whitespace-pre-wrap">{review.layout_note}</p>
        <p className="whitespace-pre-wrap">{review.planning_note}</p>
        <ul className="list-inside list-disc">{review.source_snapshot.map(source=><li key={source.id}><a className="underline" href={source.source_url}>{source.title}</a> · {source.status} · {source.reviewed_on??"Not reviewed"}</li>)}</ul>
        <a className="underline" href={review.review_url}>Recorded review evidence</a><a className="ml-4 underline" href={"/bd/engagements/"+params.id+"/feasibility/"+review.id+"/pdf"}>Download internal review PDF</a>
      </article>)}
    </Card>
    <Card title="Freeze reviewed planning assessment">
      <Link className="text-sm underline" href={"/bd/engagements/"+params.id+"/engineering"}>Manage site evidence and manual source records</Link>
      {!records.data.some(r=>r.kind==="intake"&&["verified","resolved"].includes(r.status))?<Empty>A verified intake record is required before review.</Empty>:
      <ActionForm action={recordFeasibility.bind(null,params.id)} submitLabel="Record reviewed revision">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Revision" htmlFor="revision" required><input id="revision" name="revision" required maxLength={50} className={control}/></Field>
          <Field label="Address" htmlFor="address" required><input id="address" name="address" required maxLength={250} className={control}/></Field>
          <Field label="Latitude" htmlFor="latitude"><input id="latitude" name="latitude" type="number" min="-90" max="90" step="0.000001" className={control}/></Field>
          <Field label="Longitude" htmlFor="longitude"><input id="longitude" name="longitude" type="number" min="-180" max="180" step="0.000001" className={control}/></Field>
          <Field label="Parcel IDs or unknown" htmlFor="parcel_ids"><input id="parcel_ids" name="parcel_ids" maxLength={300} className={control}/></Field>
          <Field label="Technology" htmlFor="technology" required><select id="technology" name="technology" className={control}>{Object.entries(technologyLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></Field>
          <Field label="Size and basis" htmlFor="size_basis" required><input id="size_basis" name="size_basis" required maxLength={150} className={control}/></Field>
          <Field label="Utility capacity" htmlFor="utility_capacity"><select id="utility_capacity" name="utility_capacity" className={control}><option value="unknown">Unknown</option><option value="documented">Documented by utility evidence</option></select></Field>
          <Field label="Planning decision" htmlFor="decision"><select id="decision" name="decision" className={control}><option value="hold">Hold / more evidence needed</option><option value="advance">Advance investigation</option><option value="decline">Decline</option></select></Field>
          <Field label="Review evidence URL" htmlFor="review_url" required><input id="review_url" name="review_url" type="url" className={control} required/></Field>
        </div>
        {[["rationale","Decision and material constraints"],["layout_note","Conceptual layout and capacity assumptions"],["planning_note","Cost range, schedule, permitting and risk assumptions"]].map(([key,label])=><Field key={key} label={label} htmlFor={key} required><textarea id={key} name={key} required maxLength={600} className={control}/></Field>)}
        <fieldset className="space-y-1"><legend className="text-sm font-semibold">Select up to eight existing site evidence records</legend>
          {records.data.map(record=><label className="block text-sm" key={record.id}><input type="checkbox" name="source" value={record.id}/> {record.title} · {record.revision} · {record.status}</label>)}
        </fieldset>
      </ActionForm>}
    </Card>
  </main>;
}

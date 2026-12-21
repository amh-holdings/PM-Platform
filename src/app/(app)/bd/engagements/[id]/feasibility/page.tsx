import Link from "next/link";
import {notFound} from "next/navigation";
import {takeoffClient} from "@/lib/takeoff-db";
import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {ActionForm} from "../../../_components/action-form";
import {Card,Empty,Field} from "../../../_components/fields";
import {recordFeasibility,retrieveSiteSources,uploadFeasibilityLayout,generateDrawingOverlay} from "./actions";
import {SCORECARD_FACTORS} from "@/lib/feasibility-review";

export const maxDuration=30;
const control="block w-full rounded-md border bg-background p-2 text-sm";
const technologyLabels={ground_mount:"Ground mount PV",rooftop:"Rooftop PV",bess_screening:"BESS screening",other:"Other"};

export default async function FeasibilityPage({params}:{params:{id:string}}){
  const client=createClient(),db=bdClient(client),takeoff=takeoffClient(client);
  const [engagement,records,reviews,layouts]=await Promise.all([
    db.from("service_engagements").select("service_codes,opportunity_id,project_id").eq("id",params.id).maybeSingle(),
    db.from("engineering_site_records").select("*").eq("engagement_id",params.id).in("status",["open","verified","resolved"]),
    db.from("feasibility_review_versions").select("*").eq("engagement_id",params.id).order("reviewed_at",{ascending:false}),
    db.from("feasibility_layout_evidence").select("*").eq("engagement_id",params.id).order("created_at",{ascending:false}),
  ]);
  if(!engagement.data?.service_codes.includes("feasibility"))notFound();
  if(records.error||reviews.error||layouts.error)return <Card><Empty>Feasibility records are unavailable.</Empty></Card>;
  let opportunity=engagement.data.opportunity_id;
  if(!opportunity&&engagement.data.project_id){const linked=await db.from("bd_opportunities").select("id").eq("project_id",engagement.data.project_id).maybeSingle();opportunity=linked.data?.id??null;}
  const geoSources=opportunity?await takeoff.from("takeoff_sources").select("id,file_name").eq("opportunity_id",opportunity).in("kind",["kml","kmz","geojson","shapefile"]).not("source_crs_label","is",null):null;
  const sourceIds=geoSources?.data?.map(source=>source.id)??[];
  const geoLayers=sourceIds.length?await takeoff.from("takeoff_layers").select("id,name,geometry_type,source_id").in("source_id",sourceIds):null;
  const layerOptions=geoLayers?.data??[];
  const latest=reviews.data[0];
  const latestLayout=layouts.data.find(layout=>layout.id===latest?.layout_evidence_id);
  const image=latestLayout?await client.storage.from("rapid-feasibility-layouts").createSignedUrl(latestLayout.storage_path,900):null;
  const intake=records.data.filter(record=>record.kind==="intake"&&["verified","resolved"].includes(record.status)).sort((a,b)=>b.created_at.localeCompare(a.created_at))[0];
  const opp=opportunity?await db.from("bd_opportunities").select("size_mw_dc,size_mwh").eq("id",opportunity).maybeSingle():null;
  const capacity=[opp?.data?.size_mw_dc!=null?opp.data.size_mw_dc+" MWdc":null,opp?.data?.size_mwh!=null?opp.data.size_mwh+" MWh":null].filter(Boolean).join(" / ");
  return <main className="space-y-5">
    <Link href={"/bd/engagements/"+params.id} className="text-sm underline">Engagement dashboard</Link>
    <h1 className="text-2xl font-semibold">Site feasibility review</h1>
    <p className="text-sm text-muted-foreground">Manual planning assessment. Verify source records before review. Utility capacity, permits and surveys require authoritative confirmation.</p>
    <section className="rounded-xl border bg-card overflow-hidden"><div className="flex flex-wrap justify-between gap-3 p-4"><div><p className="text-xs uppercase tracking-wider text-muted-foreground">Current assessment</p><h2 className="text-2xl font-semibold capitalize">{latest?.decision??"Review pending"}</h2><p className="mt-1 text-sm">{latest?.rationale??"Confirm site information and collect public evidence to prepare the assessment."}</p></div>{latest&&<a href={"/bd/engagements/"+params.id+"/feasibility/"+latest.id+"/pdf"} className="self-start rounded-md bg-foreground px-4 py-2 text-sm text-background">Download current report</a>}</div><div className="grid gap-4 border-t p-4 lg:grid-cols-2"><div>{image?.data?.signedUrl?<><img src={image.data.signedUrl} alt={latestLayout?.title??"Reviewed aerial and concept layout"} className="w-full rounded-lg border object-contain"/><p className="mt-1 text-xs text-muted-foreground">{latestLayout?.title} · {latestLayout?.source_date} · {latestLayout?.mapped_acres!=null?Number(latestLayout.mapped_acres).toFixed(2)+" mapped acres":"Area unverified"}</p></>:<div className="grid min-h-48 place-items-center rounded-lg border border-dashed bg-muted/20 text-sm text-muted-foreground">Reviewed aerial and concept layout pending</div>}</div><div className="grid grid-cols-2 gap-2">{Object.entries(SCORECARD_FACTORS).map(([factor,label])=>{const item=latest?.scorecard.find(s=>s.factor===factor);return <div key={factor} className="rounded-lg border p-3"><div className="flex items-center gap-2"><span className={"h-3 w-3 rounded-full "+(item?.rating==="green"?"bg-emerald-500":item?.rating==="red"?"bg-red-500":item?.rating==="yellow"?"bg-amber-500":"bg-slate-400")}/><p className="text-xs font-semibold">{label}</p></div><p className="mt-2 text-xs text-muted-foreground">{item?.reason??"Evidence pending"}</p></div>})}</div></div></section>
    {intake&&<details className="rounded-xl border bg-card p-4"><summary className="cursor-pointer font-semibold">Reviewed site intake · {intake.revision}</summary><p className="mt-2 whitespace-pre-wrap text-sm">{intake.notes}</p><a className="text-sm underline" href={intake.source_url}>Original source</a></details>}
    <Card title="Public source screening">
      <p className="text-sm text-muted-foreground">Search the nearby public mapping envelope. Imported results remain open until manually reviewed; parcel boundaries and utility capacity require separate authoritative evidence.</p>
      <ActionForm action={retrieveSiteSources.bind(null,params.id)} submitLabel="Retrieve public source observations">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Latitude" htmlFor="research_latitude" required><input id="research_latitude" name="research_latitude" type="number" step=".000001" min="-90" max="90" defaultValue={latest?.latitude??undefined} className={control} required/></Field>
          <Field label="Longitude" htmlFor="research_longitude" required><input id="research_longitude" name="research_longitude" type="number" step=".000001" min="-180" max="180" defaultValue={latest?.longitude??undefined} className={control} required/></Field>
          <Field label="Cook County parcel IDs (optional)" htmlFor="research_parcels"><input id="research_parcels" name="research_parcels" className={control}/></Field>
          <label className="flex gap-2 text-sm"><input name="cook_county" type="checkbox"/> Search Cook County parcel records</label>
        </div>
      </ActionForm>
      <Link className="text-sm underline" href={"/bd/engagements/"+params.id+"/engineering"}>Review observations and add manual evidence</Link>
      <div className="space-y-1 text-sm">{records.data.filter(record=>record.kind==="constraint"&&record.status==="open").map(record=><details key={record.id} className="rounded border p-2">
        <summary>{record.title} · {record.revision}</summary><p className="whitespace-pre-wrap">{record.notes}</p><a className="underline" href={record.source_url}>Public source</a>
      </details>)}</div>
    </Card>
    <Card title="Aerial and layout evidence">
      <p className="text-sm text-muted-foreground">Upload a reviewed, annotated aerial or concept layout with the source and date. Files stay in the restricted feasibility bucket.</p>
      {layouts.data.map(layout=><p key={layout.id} className="text-sm"><a className="underline" href={layout.source_url}>{layout.title}</a> · {layout.source_date}{layout.boundary_layer_id&&<> · {Number(layout.mapped_acres).toFixed(2)} mapped acres · {Number(layout.mapped_perimeter_ft).toFixed(0)} LF rings · aerial {layout.aerial_status?.replaceAll("_"," ")}</>}</p>)}
      <details className="rounded border p-3"><summary className="cursor-pointer font-semibold">Generate from linked takeoff drawings</summary>
        {opportunity&&<Link href={`/bd/opportunities/${opportunity}/takeoff`} className="text-sm underline">Upload and measure georeferenced drawings in takeoff</Link>}
        {layerOptions.length?<ActionForm action={generateDrawingOverlay.bind(null,params.id)} submitLabel="Generate planning overlay">
          <Field label="Boundary polygon layer" htmlFor="boundary" required><select id="boundary" name="boundary" className={control} required><option value="">Choose measured boundary</option>{layerOptions.filter(layer=>["Polygon","MultiPolygon"].includes(layer.geometry_type??"")).map(layer=><option value={layer.id} key={layer.id}>{layer.name} · {geoSources?.data?.find(source=>source.id===layer.source_id)?.file_name}</option>)}</select></Field>
          <fieldset className="space-y-1"><legend className="font-medium text-sm">Optional layout layers (choose distinct layers)</legend>{layerOptions.map(layer=><label key={layer.id} className="block text-sm"><input type="checkbox" name="overlay" value={layer.id}/> {layer.name}</label>)}</fieldset>
          <div className="grid gap-2 sm:grid-cols-2"><Field label="Layout title" htmlFor="overlay_title" required><input id="overlay_title" name="title" className={control} required maxLength={150}/></Field><Field label="Drawing source URL" htmlFor="drawing_source" required><input id="drawing_source" name="drawing_source" type="url" className={control} required/></Field><Field label="Drawing source date" htmlFor="drawing_date" required><input id="drawing_date" name="drawing_date" type="date" className={control} required/></Field><label className="text-sm flex gap-2 items-center"><input name="aerial" type="checkbox"/> Retrieve USGS aerial backdrop</label></div>
          <p className="text-sm text-muted-foreground">Uses the retained measured geometry. An unavailable aerial yields a labeled geometry-only image; the report still requires review.</p>
        </ActionForm>:<Empty>No WGS84 drawing layers in the linked takeoff register.</Empty>}
      </details>
      <ActionForm action={uploadFeasibilityLayout.bind(null,params.id)} submitLabel="Upload layout evidence">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Image (PNG or JPEG)" htmlFor="image" required><input id="image" name="image" type="file" accept="image/png,image/jpeg" required className={control}/></Field>
          <Field label="Layout title" htmlFor="layout_title" required><input id="layout_title" name="layout_title" required maxLength={150} className={control}/></Field>
          <Field label="Source URL" htmlFor="layout_source" required><input id="layout_source" name="layout_source" type="url" required className={control}/></Field>
          <Field label="Source date" htmlFor="layout_date" required><input id="layout_date" name="layout_date" type="date" required className={control}/></Field>
        </div>
      </ActionForm>
    </Card>
    <Card title="Reviewed assessments">
      {!reviews.data.length?<Empty>No completed feasibility review.</Empty>:reviews.data.map(review=><article key={review.id} className="space-y-2 rounded-md border p-3 text-sm">
        <h2 className="font-semibold">{review.address} · {review.revision}</h2>
        <p>{technologyLabels[review.technology]} · {review.size_basis} · {review.decision}</p>
        <p className="whitespace-pre-wrap">{review.rationale}</p>
        {!!review.scorecard.length&&<div className="grid gap-2 sm:grid-cols-2">{review.scorecard.map(item=><p key={item.factor}><strong>{SCORECARD_FACTORS[item.factor]} · {item.rating}</strong><br/>{item.reason}</p>)}</div>}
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
          <Field label="Prepared for" htmlFor="recipient"><input id="recipient" name="recipient" maxLength={150} className={control}/></Field>
          <Field label="Public data as of" htmlFor="data_as_of"><input id="data_as_of" name="data_as_of" type="date" className={control}/></Field>
          <Field label="Layout evidence" htmlFor="layout"><select id="layout" name="layout" className={control}><option value="">Layout missing</option>{layouts.data.map(layout=><option key={layout.id} value={layout.id}>{layout.title}</option>)}</select></Field>
          <Field label="Revision" htmlFor="revision" required><input id="revision" name="revision" required maxLength={50} className={control}/></Field>
          <Field label="Address" htmlFor="address" required><input id="address" name="address" required maxLength={250} className={control}/></Field>
          <Field label="Latitude" htmlFor="latitude"><input id="latitude" name="latitude" type="number" min="-90" max="90" step="0.000001" className={control}/></Field>
          <Field label="Longitude" htmlFor="longitude"><input id="longitude" name="longitude" type="number" min="-180" max="180" step="0.000001" className={control}/></Field>
          <Field label="Parcel IDs or unknown" htmlFor="parcel_ids"><input id="parcel_ids" name="parcel_ids" maxLength={300} className={control}/></Field>
          <Field label="Technology" htmlFor="technology" required><select id="technology" name="technology" className={control}>{Object.entries(technologyLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></Field>
          <Field label="Size and basis" htmlFor="size_basis" required><input id="size_basis" name="size_basis" required maxLength={150} defaultValue={latest?.size_basis??(capacity?capacity+" (opportunity basis; verify)":"")} className={control}/></Field>
          <Field label="Utility capacity" htmlFor="utility_capacity"><select id="utility_capacity" name="utility_capacity" className={control}><option value="unknown">Unknown</option><option value="documented">Documented by utility evidence</option></select></Field>
          <Field label="Planning decision" htmlFor="decision"><select id="decision" name="decision" className={control}><option value="hold">Hold / more evidence needed</option><option value="advance">Advance investigation</option><option value="decline">Decline</option></select></Field>
          <Field label="Review evidence URL" htmlFor="review_url" required><input id="review_url" name="review_url" type="url" className={control} required/></Field>
        </div>
        {[["rationale","Decision and material constraints"],["layout_note","Conceptual layout and capacity assumptions"],["planning_note","Cost range, schedule, permitting and risk assumptions"],["next_steps","Next steps and outstanding evidence"]].map(([key,label])=><Field key={key} label={label} htmlFor={key} required><textarea id={key} name={key} required maxLength={600} className={control}/></Field>)}
        <fieldset className="space-y-2"><legend className="text-sm font-semibold">Decision scorecard</legend>
          {Object.entries(SCORECARD_FACTORS).map(([key,label])=><div key={key} className="grid gap-2 rounded border p-2 sm:grid-cols-[1fr_2fr]">
            <label className="text-sm">{label}<select name={"rating_"+key} className={control}><option value="unknown">Unknown</option><option value="green">Green</option><option value="yellow">Yellow</option><option value="red">Red</option></select></label>
            <label className="text-sm">Basis / reason<input name={"reason_"+key} className={control} maxLength={150} required/></label>
          </div>)}
        </fieldset>
        <fieldset className="space-y-1"><legend className="text-sm font-semibold">Select up to eight existing site evidence records</legend>
          {records.data.map(record=><label className="block text-sm" key={record.id}><input type="checkbox" name="source" value={record.id}/> {record.title} · {record.revision} · {record.status}</label>)}
        </fieldset>
      </ActionForm>}
    </Card>
  </main>;
}

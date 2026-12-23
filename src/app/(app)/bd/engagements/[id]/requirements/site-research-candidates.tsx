import Link from "next/link";
import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {PROJECT_BASIS_TITLE,readProjectBasis} from "@/lib/rapid-project-basis";
import {Card,Empty} from "../../../_components/fields";
export async function SiteResearchCandidates({engagementId,kind}:{engagementId:string;kind:"jurisdiction"|"utility"}){
 const db=bdClient(createClient());
 const [engagement,records]=await Promise.all([
  db.from("service_engagements").select("engagement_type,service_codes").eq("id",engagementId).maybeSingle(),
  db.from("engineering_site_records").select("*").eq("engagement_id",engagementId).in("status",["open","verified","resolved"]).order("created_at",{ascending:false}),
 ]);
 if(engagement.data?.engagement_type!=="rapid_precon")return null;
 const current=records.data?.find(row=>row.title===PROJECT_BASIS_TITLE&&row.status==="verified"),basis=current?readProjectBasis(current):null;
 const point=basis?.latitude?.value&&basis.longitude?.value?` at ${Number(basis.latitude.value)}, ${Number(basis.longitude.value)}. `:null;
 const batch=point?(records.data??[]).filter(row=>row.kind==="constraint"&&row.notes.startsWith("Public screening retrieved ")&&row.notes.includes(point)):[];
 const latest=batch[0]?.revision;
 const candidates=batch.filter(row=>row.revision===latest&&(kind==="utility"?/utility assets/i.test(row.title):/mapped jurisdiction|flood hazard|wetlands/i.test(row.title)));
 return <Card title={kind==="utility"?"Utility infrastructure research leads":"Jurisdiction and site research leads"}>{records.error?<Empty>Retained site research unavailable.</Empty>:<>{kind==="jurisdiction"&&basis?.mapped_geography&&<p className="mb-3 text-sm"><strong>Mapped geography </strong>{basis.mapped_geography.value} · <span className="text-muted-foreground">Confirm the applicable authority for this application.</span></p>}{kind==="utility"&&basis?.utility&&<p className="mb-3 text-sm"><strong>Reviewed RFP utility information </strong>{basis.utility.value} · <span className="text-muted-foreground">Verify directly with the utility.</span></p>}{candidates.length?<div className="space-y-2">{candidates.map(row=><article className="rounded border p-3 text-sm" key={row.id}><div className="flex flex-wrap items-center justify-between gap-2"><strong>{row.title}</strong><span className="rounded bg-muted px-2 py-1 text-xs capitalize">{row.status}</span></div><p className="mt-2 break-words">{row.notes}</p><a className="mt-2 block underline" href={row.source_url}>Open source documentation</a></article>)}</div>:<Empty>No retained coordinate-matched observations. Confirm the site location and retrieve public source observations.</Empty>}{engagement.data.service_codes.includes("feasibility")&&<Link href={`/bd/engagements/${engagementId}/feasibility`} className="mt-3 block text-sm underline">Retrieve or review public site observations</Link>}<p className="mt-3 text-xs text-muted-foreground">These research observations require applicable authority confirmation. Fees, duration, hosting capacity and authorizations remain subject to source evidence.</p></>}</Card>;
}

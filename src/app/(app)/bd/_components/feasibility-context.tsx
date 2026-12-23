import {PROJECT_BASIS_TITLE,PROJECT_BASIS_FIELDS,BASIS_WORKSPACE_NAMES,projectBasisChanges,readProjectBasis,type BasisKey} from "@/lib/rapid-project-basis";
import Link from "next/link";
import {bdClient} from "@/lib/bd-db";
import {readDbRole} from "@/lib/roles-server";
import {createClient} from "@/lib/supabase/server";

/** Shows the same retained assessment in the downstream workspaces. */
export async function FeasibilityContext({engagementId,opportunityId}:{engagementId?:string;opportunityId?:string}){
 if(await readDbRole()!=="phil")return null;
 const db=bdClient(createClient());
 let id=engagementId;
 if(!id&&opportunityId){
  const opportunity=await db.from("bd_opportunities").select("project_id").eq("id",opportunityId).maybeSingle();
  if(opportunity.error||!opportunity.data)return null;
  const direct=await db.from("service_engagements").select("id,engagement_type").eq("opportunity_id",opportunityId).maybeSingle();
  if(direct.error)return null;
  const linked=!direct.data&&opportunity.data.project_id?await db.from("service_engagements").select("id,engagement_type").eq("project_id",opportunity.data.project_id).maybeSingle():null;
  if(linked?.error)return null;
  const engagement=direct.data??linked?.data;
  if(engagement?.engagement_type!=="rapid_precon")return null;
  id=engagement.id;
 }
 if(!id)return null;
 const engagement=await db.from("service_engagements").select("engagement_type,service_codes").eq("id",id).maybeSingle();
 if(engagement.data?.engagement_type!=="rapid_precon")return null;
 const basisResult=await db.from("engineering_site_records").select("*").eq("engagement_id",id).eq("kind","intake").eq("title",PROJECT_BASIS_TITLE).eq("status","verified").order("created_at",{ascending:false}).limit(2);
 const current=basisResult.data?.[0],previous=basisResult.data?.[1];
 const basis=current?readProjectBasis(current):null;
 const changes=basis&&previous?projectBasisChanges(readProjectBasis(previous),basis):[];
 const context=basis&&<details className="rounded-lg border bg-card p-4 text-sm"><summary className="cursor-pointer font-semibold">Reviewed RFP project basis · {current?.revision}</summary><dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{(["address","parcel_ids","mapped_geography","technology","solar_dc_mw","solar_ac_mw","storage_mwh","jurisdiction","utility","bid_deadline","equipment","services","engineering","drawings","milestones","owner_requirements","quantities","furnishing","commercial","missing"] as BasisKey[]).map(key=><div key={key}><dt className="text-xs text-muted-foreground">{PROJECT_BASIS_FIELDS[key]}</dt><dd className="mt-1 break-words font-medium">{basis[key]?.value??"Unknown"}</dd>{basis[key]&&<p className="text-xs text-muted-foreground">{basis[key]?.reference}</p>}</div>)}</dl>{changes.length>0&&<div className="mt-3 rounded border border-amber-300 p-3"><p className="font-medium">Review changes since intake revision {previous?.revision}</p><ul className="mt-2 space-y-1">{changes.map(change=><li key={change.key}><strong>{PROJECT_BASIS_FIELDS[change.key]}</strong> · {change.before?.value??"Unknown"} → {change.after?.value??"Unknown"}<p className="text-xs text-muted-foreground">Affected reviews: {change.workspaces.map(key=>BASIS_WORKSPACE_NAMES[key]).join(", ")}</p></li>)}</ul></div>}<Link href={`/bd/engagements/${id}/intake`} className="mt-3 block text-sm underline">Review current basis and sources</Link></details>;
 if(!engagement.data.service_codes.includes("feasibility"))return context;
 const {data:review,error}=await db.from("feasibility_review_versions").select("*").eq("engagement_id",id).order("reviewed_at",{ascending:false}).order("id",{ascending:false}).limit(1).maybeSingle();
 if(error)return <p role="alert" className="text-sm text-destructive">Retained feasibility assessment unavailable.</p>;
 if(!review)return <>{context}<div className="rounded border bg-card p-3 text-sm"><Link className="underline" href={`/bd/engagements/${id}/feasibility`}>Review site feasibility before carrying planning assumptions.</Link></div></>;
 return <>{context}{current&&!review.source_ids.includes(current.id)&&<p className="rounded border border-amber-300 p-3 text-sm">The retained feasibility assessment has not been reviewed against current intake revision {current.revision}. <Link href={`/bd/engagements/${id}/feasibility`} className="underline">Review the site basis</Link>.</p>}<details className="rounded border bg-card p-4 text-sm">
  <summary className="cursor-pointer font-semibold">Reviewed site assessment · {review.revision} · {review.decision}</summary>
  <dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
   {[["Address",review.address],["Coordinates",review.latitude===null||review.longitude===null?"Unknown":`${review.latitude}, ${review.longitude}`],
   ["Parcel identifiers",review.parcel_ids||"Unknown"],["Technology",review.technology.replaceAll("_"," ")],
   ["Planning size",review.size_basis],["Utility capacity",review.utility_capacity]].map(([label,value])=><div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="break-words">{value}</dd></div>)}
  </dl>
  <p className="mt-3 whitespace-pre-wrap">{review.rationale}</p>
  <p className="mt-2 whitespace-pre-wrap">{review.planning_note}</p>
  <p className="mt-2 text-muted-foreground">Planning basis only. Verify drawing quantities, commercial prices, permit and utility evidence through the applicable review workflows.</p>
  <div className="mt-3 flex flex-wrap gap-3"><Link className="underline" href={`/bd/engagements/${id}/feasibility`}>Open retained assessment and sources</Link><Link className="underline" href={`/bd/engagements/${id}/feasibility/${review.id}/pdf`}>Open reviewed PDF</Link></div>
 </details></>;
}

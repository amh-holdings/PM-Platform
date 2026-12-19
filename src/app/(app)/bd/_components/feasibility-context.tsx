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
 if(engagement.data?.engagement_type!=="rapid_precon"||!engagement.data.service_codes.includes("feasibility"))return null;
 const {data:review,error}=await db.from("feasibility_review_versions").select("*").eq("engagement_id",id).order("reviewed_at",{ascending:false}).order("id",{ascending:false}).limit(1).maybeSingle();
 if(error)return <p role="alert" className="text-sm text-destructive">Retained feasibility assessment unavailable.</p>;
 if(!review)return <div className="rounded border bg-card p-3 text-sm"><Link className="underline" href={`/bd/engagements/${id}/feasibility`}>Review site feasibility before carrying planning assumptions.</Link></div>;
 return <details className="rounded border bg-card p-4 text-sm">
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
 </details>;
}

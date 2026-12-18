import {bdClient} from "./bd-db";
import {withRateSiteReviews} from "./bd-benchmarks";
export async function loadSiteRates(db:ReturnType<typeof bdClient>,opportunityId:string,state:string,from:string,to:string){
 const [history,opportunity,reviews]=await Promise.all([
  db.rpc("reference_rates_for_opportunity",{p_opportunity:opportunityId,p_state:state,p_from:from,p_to:to}),
  db.from("bd_opportunities").select("project_id").eq("id",opportunityId).maybeSingle(),
  db.from("bd_rate_site_applicability").select("*").eq("opportunity_id",opportunityId).order("created_at",{ascending:false})]);
 const direct=await db.from("service_engagements").select("engagement_type").eq("opportunity_id",opportunityId).maybeSingle();
 const project=!direct.data&&opportunity.data?.project_id?await db.from("service_engagements").select("engagement_type").eq("project_id",opportunity.data.project_id).maybeSingle():null;
 const required=(direct.data??project?.data)?.engagement_type==="rapid_precon";
 const error=history.error??opportunity.error??reviews.error??direct.error??project?.error??null;
 // A later review supersedes prior scope/range evidence for the same rate and line.
 const latest=new Map<string,NonNullable<typeof reviews.data>[number]>();
 for(const review of reviews.data??[]){const key=review.rate_id+":"+review.line_id;if(!latest.has(key))latest.set(key,review);}
 return {data:error?[]:withRateSiteReviews(history.data??[],required,Array.from(latest.values())),error,required};
}

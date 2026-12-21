import {notFound} from "next/navigation";
import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {STAGE_LABEL,type BdStage} from "@/lib/bd";
import {RapidNavigation} from "./rapid-navigation";

export default async function EngagementLayout({children,params}:{children:React.ReactNode;params:{id:string}}){
  const client=createClient(),db=bdClient(client);
  const {data:engagement}=await db.from("service_engagements").select("*").eq("id",params.id).maybeSingle();
  if(!engagement)notFound();
  if(engagement.engagement_type!=="rapid_precon")return <>{children}</>;
  const [opportunity,project]=await Promise.all([
    engagement.opportunity_id?db.from("bd_opportunities").select("id,name,stage,county,state").eq("id",engagement.opportunity_id).maybeSingle():null,
    engagement.project_id?client.from("projects").select("id,name").eq("id",engagement.project_id).maybeSingle():null
  ]);
  const opp=opportunity?.data;
  const stage=opp?.stage==="lead"?"RFP intake":opp?STAGE_LABEL[opp.stage as BdStage]??opp.stage:project?.data?"Project delivery":"Intake";
  return <RapidNavigation id={engagement.id} name={opp?.name??project?.data?.name??"Rapid Preconstruction"} location={[opp?.county,opp?.state].filter(Boolean).join(", ")} stage={stage} services={engagement.service_codes} opportunity={opp?.id??null}>{children}</RapidNavigation>;
}

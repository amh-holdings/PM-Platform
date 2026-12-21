import {notFound} from "next/navigation";
import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";

export async function rapidEngagement(id:string){
  const client=createClient(),db=bdClient(client);
  const {data:engagement}=await db.from("service_engagements").select("*").eq("id",id).maybeSingle();
  if(!engagement)notFound();
  let opportunity=engagement.opportunity_id;
  if(!opportunity&&engagement.project_id){
    const linked=await db.from("bd_opportunities").select("id").eq("project_id",engagement.project_id).maybeSingle();
    opportunity=linked.data?.id??null;
  }
  return {engagement,opportunity,db};
}

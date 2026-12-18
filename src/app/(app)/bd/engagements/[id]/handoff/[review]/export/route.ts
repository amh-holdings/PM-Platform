import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {readDbRole} from "@/lib/roles-server";

export async function GET(_request:Request,{params}:{params:{id:string;review:string}}){
 if(await readDbRole()!=="phil")return new Response("Not authorized.",{status:403});
 const {data,error}=await bdClient(createClient()).from("preaward_handoff_versions").select("revision,recipient,client_summary,snapshot,created_at")
  .eq("engagement_id",params.id).eq("id",params.review).maybeSingle();
 if(error||!data)return new Response("Handoff unavailable.",{status:404});
 return new Response(JSON.stringify(data,null,2),{headers:{"Content-Type":"application/json","Content-Disposition":"attachment; filename=preaward-handoff.json","Cache-Control":"private, no-store"}});
}

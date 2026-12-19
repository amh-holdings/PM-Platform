import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {readDbRole} from "@/lib/roles-server";
export async function GET(_request:Request,{params}:{params:{id:string;review:string}}){
 if(await readDbRole()!=="phil")return new Response("Not authorized",{status:403});
 const db=bdClient(createClient()),result=await db.from("precon_developer_bid_reviews").select("revision,comparison_basis,rationale,scope_gaps,snapshot").eq("engagement_id",params.id).eq("id",params.review).maybeSingle();
 if(result.error||!result.data)return new Response("Comparison unavailable",{status:404});
 const {revision,comparison_basis,rationale,scope_gaps,snapshot}=result.data;
 const eligibility=await Promise.all(snapshot.map(row=>db.rpc("precon_quote_eligible",{p_quote:row.quote_id,p_engagement:params.id})));
 return new Response(JSON.stringify({revision,comparison_basis,rationale,scope_gaps,status:eligibility.every(r=>r.data)?"reviewed advisory":"review required — quote revision or eligibility changed",bids:snapshot.map(({firm,package:scope,confirmed_on,amount_cents,recommended})=>({firm,scope,confirmed_on,amount_cents,recommended}))},null,2),{headers:{"Content-Type":"application/json","Content-Disposition":"attachment; filename=developer-comparison.json","Cache-Control":"private, no-store"}});
}

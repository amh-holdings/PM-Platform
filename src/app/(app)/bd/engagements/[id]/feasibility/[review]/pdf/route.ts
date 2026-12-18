import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {readDbRole} from "@/lib/roles-server";
import {feasibilityPdf} from "@/lib/feasibility-pdf";

export async function GET(_request:Request,{params}:{params:{id:string;review:string}}){
  if(await readDbRole()!=="phil")return new Response("Not authorized.",{status:403});
  const {data,error}=await bdClient(createClient()).from("feasibility_review_versions").select("*")
    .eq("id",params.review).eq("engagement_id",params.id).maybeSingle();
  if(error||!data)return new Response("Review unavailable.",{status:404});
  try{
    const pdf=await feasibilityPdf(data);
    return new Response(new Uint8Array(pdf),{headers:{"Content-Type":"application/pdf","Content-Disposition":"attachment; filename=feasibility-review.pdf","Cache-Control":"private, no-store"}});
  }catch{
    return new Response("The review cannot fit the interim report format or contains unsupported characters. Review source titles and text.",{status:422});
  }
}

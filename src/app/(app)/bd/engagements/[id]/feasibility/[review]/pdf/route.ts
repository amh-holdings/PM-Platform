import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {readDbRole} from "@/lib/roles-server";
import {feasibilityPdf} from "@/lib/feasibility-pdf";

export async function GET(_request:Request,{params}:{params:{id:string;review:string}}){
  if(await readDbRole()!=="phil")return new Response("Not authorized.",{status:403});
  const client=createClient(),db=bdClient(client);
  const {data,error}=await db.from("feasibility_review_versions").select("*")
    .eq("id",params.review).eq("engagement_id",params.id).maybeSingle();
  if(error||!data)return new Response("Review unavailable.",{status:404});
  try{
    const engagement=await db.from("service_engagements").select("operating_company").eq("id",params.id).maybeSingle();
    const logoPath=join(process.cwd(),"public","brand");
    const assets=engagement.data?.operating_company==="AMH"?{
      logoWhite:new Uint8Array(await readFile(join(logoPath,"amh-logo-white.png"))),
      logoBlack:new Uint8Array(await readFile(join(logoPath,"amh-logo-black.png"))),
    }:{};
    if(data.layout_evidence_id){
      const evidence=await db.from("feasibility_layout_evidence").select("*").eq("id",data.layout_evidence_id).eq("engagement_id",params.id).maybeSingle();
      if(!evidence.data)return new Response("Layout evidence unavailable.",{status:404});
      const layout=await client.storage.from("rapid-feasibility-layouts").download(evidence.data.storage_path);
      if(layout.error||!layout.data)return new Response("Reviewed layout image unavailable.",{status:404});
      const pdf=await feasibilityPdf(data,{...assets,layoutEvidence:evidence.data,layout:new Uint8Array(await layout.data.arrayBuffer())});
      return new Response(new Uint8Array(pdf),{headers:{"Content-Type":"application/pdf","Content-Disposition":"attachment; filename=feasibility-review.pdf","Cache-Control":"private, no-store"}});
    }
    const pdf=await feasibilityPdf(data,assets);
    return new Response(new Uint8Array(pdf),{headers:{"Content-Type":"application/pdf","Content-Disposition":"attachment; filename=feasibility-review.pdf","Cache-Control":"private, no-store"}});
  }catch{
    return new Response("The review cannot fit the interim report format or contains unsupported characters. Review source titles and text.",{status:422});
  }
}

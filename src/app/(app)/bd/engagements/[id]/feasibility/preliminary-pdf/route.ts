import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {readDbRole} from "@/lib/roles-server";
import {PROJECT_BASIS_TITLE,readProjectBasis} from "@/lib/rapid-project-basis";
import {prepareRapidFeasibility} from "@/lib/rapid-feasibility-draft";
import {feasibilityPdf} from "@/lib/feasibility-pdf";

export async function GET(_request:Request,{params}:{params:{id:string}}){
  if(await readDbRole()!=="phil")return new Response("Not authorized.",{status:403});
  const db=bdClient(createClient());
  const [engagement,records]=await Promise.all([
    db.from("service_engagements").select("engagement_type,operating_company,service_codes").eq("id",params.id).maybeSingle(),
    db.from("engineering_site_records").select("*").eq("engagement_id",params.id).in("status",["open","verified","resolved"]).order("created_at",{ascending:false}),
  ]);
  if(engagement.error||records.error||engagement.data?.engagement_type!=="rapid_precon"||!engagement.data.service_codes.includes("feasibility"))return new Response("Feasibility unavailable.",{status:404});
  const basisRecord=records.data.find(row=>row.title===PROJECT_BASIS_TITLE&&row.status==="verified");
  const draft=basisRecord?prepareRapidFeasibility(basisRecord,records.data,new Date().toISOString()):null;
  if(!draft)return new Response("Review and retain the project RFP basis first.",{status:422});
  try{
    const brand=join(process.cwd(),"public","brand");
    const assets=engagement.data.operating_company==="AMH"?{logoWhite:new Uint8Array(await readFile(join(brand,"amh-logo-white.png"))),logoBlack:new Uint8Array(await readFile(join(brand,"amh-logo-black.png")))}:{};
    const basis=readProjectBasis(basisRecord!);
    const technologyLabel=basis?.technology?.value?.slice(0,120) || (draft.technology==="other" ? "Configuration pending review" : undefined);
    const pdf=await feasibilityPdf(draft,{...assets,draft:true,technologyLabel});
    return new Response(new Uint8Array(pdf),{headers:{"Content-Type":"application/pdf","Content-Disposition":"attachment; filename=preliminary-feasibility-draft.pdf","Cache-Control":"private, no-store"}});
  }catch{
    return new Response("Draft text or source references exceed the report format. Review the intake before exporting.",{status:422});
  }
}

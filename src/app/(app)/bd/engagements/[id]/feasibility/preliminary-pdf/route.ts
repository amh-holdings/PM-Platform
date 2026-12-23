import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {readDbRole} from "@/lib/roles-server";
import {PROJECT_BASIS_TITLE,readProjectBasis} from "@/lib/rapid-project-basis";
import {prepareRapidFeasibility} from "@/lib/rapid-feasibility-draft";
import {renderSitePoint} from "@/lib/feasibility-layout";
import {feasibilityPdf} from "@/lib/feasibility-pdf";

export const maxDuration=30;

export async function GET(_request:Request,{params}:{params:{id:string}}){
  if(await readDbRole()!=="phil")return new Response("Not authorized.",{status:403});
  const client=createClient(),db=bdClient(client);
  const [engagement,records,reviews]=await Promise.all([
    db.from("service_engagements").select("engagement_type,operating_company,service_codes").eq("id",params.id).maybeSingle(),
    db.from("engineering_site_records").select("*").eq("engagement_id",params.id).in("status",["open","verified","resolved"]).order("created_at",{ascending:false}),
    db.from("feasibility_review_versions").select("source_ids,layout_evidence_id").eq("engagement_id",params.id).order("reviewed_at",{ascending:false}).limit(1).maybeSingle(),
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
    const currentReview=reviews.data;
    const approvedLayout=currentReview?.layout_evidence_id&&currentReview.source_ids.includes(basisRecord!.id)?await db.from("feasibility_layout_evidence").select("*").eq("id",currentReview.layout_evidence_id).eq("engagement_id",params.id).maybeSingle():null;
    const layout=approvedLayout?.data;
    const image=layout?.storage_path.startsWith(params.id+"/")?await client.storage.from("rapid-feasibility-layouts").download(layout.storage_path):null;
    const retained=image?.data?{layout:new Uint8Array(await image.data.arrayBuffer()),layoutEvidence:layout!}:{};
    const context=!image?.data&&draft.latitude!==null&&draft.longitude!==null?await renderSitePoint(draft.latitude,draft.longitude):null;
    const aerial=context?{layout:new Uint8Array(context.png),contextEvidence:{label:"USGS aerial context | Retrieved "+draft.reviewed_at.slice(0,10)+" | Capture date unverified",sourceUrl:context.url}}:{};
    const pdf=await feasibilityPdf(draft,{...assets,...retained,...aerial,draft:true,technologyLabel});
    return new Response(new Uint8Array(pdf),{headers:{"Content-Type":"application/pdf","Content-Disposition":"attachment; filename=preliminary-feasibility-draft.pdf","Cache-Control":"private, no-store"}});
  }catch{
    return new Response("Draft text or source references exceed the report format. Review the intake before exporting.",{status:422});
  }
}

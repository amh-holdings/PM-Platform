import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { bdClient } from "@/lib/bd-db";
import { createClient } from "@/lib/supabase/server";
import { readDbRole } from "@/lib/roles-server";
import { loadEngagementOpportunity } from "@/lib/rapid-engagement-opportunity";
import { FEE_MODES, FEE_PURPOSES } from "@/lib/service-fees";

export async function GET(_request: Request, {params}: {params:{id:string;revision:string}}) {
  if (await readDbRole() !== "phil") return new Response("Not authorized.", {status:403});
  const client = createClient(), db = bdClient(client);
  const [engagement, fee] = await Promise.all([
    db.from("service_engagements").select("*").eq("id",params.id).maybeSingle(),
    db.from("service_fee_revisions").select("*").eq("engagement_id",params.id).eq("id",params.revision).in("status",["approved","active"]).neq("purpose","free_screen").maybeSingle(),
  ]);
  if (engagement.error || fee.error || engagement.data?.engagement_type !== "rapid_precon" || !fee.data) return new Response("Approved fee revision unavailable.", {status:404});
  const [catalog, opportunity, project, schedule, sources, scope] = await Promise.all([
    db.from("service_catalog_versions").select("name,revision,scope,inclusions,exclusions,deliverables").eq("id",fee.data.catalog_version_id).eq("operating_company",engagement.data.operating_company).maybeSingle(),
    loadEngagementOpportunity(db,engagement.data),
    engagement.data.project_id ? client.from("projects").select("name").eq("id",engagement.data.project_id).maybeSingle() : null,
    db.from("precon_schedule_versions").select("revision,forecast,source_snapshot").eq("engagement_id",params.id).order("created_at",{ascending:false}).limit(1).maybeSingle(),
    db.rpc("precon_schedule_sources",{p_engagement:params.id}),
    fee.data.scope_id ? db.from("service_package_scopes").select("revision,delivery_start").eq("engagement_id",params.id).eq("id",fee.data.scope_id).maybeSingle() : null,
  ]);
  if (catalog.error || !catalog.data) return new Response("Referenced catalog unavailable.", {status:422});
  const name = opportunity?.data?.name ?? project?.data?.name ?? engagement.data.id;
  const document = await PDFDocument.create();
  const regular = await document.embedFont(StandardFonts.Helvetica), bold = await document.embedFont(StandardFonts.HelveticaBold);
  const navy = rgb(.12,.17,.27), gold = rgb(.79,.59,.17);
  const currency = new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"});
  let page = document.addPage([612,792]), y = 0;
  function header() {
    page.drawRectangle({x:0,y:748,width:612,height:44,color:navy});
    page.drawRectangle({x:0,y:745,width:612,height:3,color:gold});
    page.drawText(`${engagement.data!.operating_company}  |  Professional services proposal`,{x:48,y:765,font:bold,size:12,color:rgb(1,1,1)});
    page.drawText("Draft package for review before issue",{x:48,y:29,font:regular,size:9,color:navy});
    y=714;
  }
  function ensure() { if(y<65){page=document.addPage([612,792]);header();} }
  function text(value:string,size=11,heading=false) {
    const font=heading?bold:regular;
    for (const paragraph of value.split(/\r?\n/)) {
      let line="";
      const drawLine=()=>{ensure();page.drawText(line,{x:48,y,font,size,color:navy});y-=size+5;line="";};
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        const candidate=line?`${line} ${word}`:word;
        if(font.widthOfTextAtSize(candidate,size)<=516){line=candidate;continue;}
        if(line)drawLine();
        // Fit unusually long identifiers while retaining their original characters.
        for(const character of word){
          if(font.widthOfTextAtSize(line+character,size)>516)drawLine();
          line+=character;
        }
      }
      drawLine();
    }
    y-=8;
  }
  function section(label:string,value:string) {text(label,13,true);text(value);}
  try {
    header();text(name,22,true);
    text(`${FEE_PURPOSES[fee.data.purpose]} / Fee revision ${fee.data.revision}`);
    section("Proposed fee",`${currency.format(Number(fee.data.fee_cents)/100)} total | ${FEE_MODES[fee.data.mode]}${fee.data.mode==="retainer"?` | ${fee.data.term_months} months`:""}`);
    section("Service",`${catalog.data.name} / Catalog revision ${catalog.data.revision}`);
    section("Scope",catalog.data.scope);section("Included services",catalog.data.inclusions);
    section("Deliverables",catalog.data.deliverables);section("Exclusions",catalog.data.exclusions);
    const scheduleCurrent=schedule.data&&!schedule.error&&!sources.error&&schedule.data.source_snapshot.every(saved=>sources.data.some(current=>current.key===saved.key&&current.fingerprint===saved.fingerprint));
    const dates=scheduleCurrent?schedule.data!.forecast.filter(task=>task.phase==="precon"):[];
    const planningWindow=dates.length?`Reviewed project preconstruction planning window: ${dates.map(task=>task.start).sort()[0]} to ${dates.map(task=>task.finish).sort().at(-1)} (schedule revision ${schedule.data!.revision}).`:"A current reviewed project preconstruction forecast is pending.";
    section("Schedule and commercial terms",[scope?.data?.delivery_start?`Proposed scope delivery start: ${scope.data.delivery_start} (scope revision ${scope.data.revision}).`:null,planningWindow,"Confirm service-specific dates, dependencies and agreement terms before issuance."].filter(Boolean).join("\n"));
    const bytes=await document.save();
    return new Response(new Uint8Array(bytes),{headers:{"Content-Type":"application/pdf","Content-Disposition":"attachment; filename=professional-services-proposal-draft.pdf","Cache-Control":"private, no-store"}});
  } catch {
    return new Response("The approved catalog contains text unsupported by the PDF font. Review the source before export.",{status:422});
  }
}

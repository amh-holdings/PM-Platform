import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {readDbRole} from "@/lib/roles-server";

export async function GET(request:Request,{params}:{params:{id:string;review:string}}){
 if(await readDbRole()!=="phil")return new Response("Not authorized.",{status:403});
 const {data,error}=await bdClient(createClient()).from("preaward_handoff_versions").select("revision,recipient,client_summary,snapshot,created_at")
  .eq("engagement_id",params.id).eq("id",params.review).maybeSingle();
 if(error||!data)return new Response("Handoff unavailable.",{status:404});
 if(new URL(request.url).searchParams.get("format")==="csv"){
  const snapshot=data.snapshot;
  const rows:unknown[][]=[
   ["Handoff revision",data.revision],["Recipient",data.recipient],["Readiness",snapshot.readiness],
   ["Perspective",snapshot.perspective],["Owner construction budget (cents)",snapshot.owner_budget_cents],
   ["Summary",data.client_summary],["Open milestones",snapshot.pending_milestones],["Open drawings",snapshot.pending_drawings],
   ["Feasibility revision",snapshot.feasibility_revision],["Feasibility decision",snapshot.feasibility_decision],["Feasibility reviewed",snapshot.feasibility_ready],
   ["Open permits",snapshot.pending_permits],["Open utility cases",snapshot.pending_utility],["Open risks",snapshot.open_risks],
   ["SOV item","Period","Owner amount (cents)"],...snapshot.owner_sov.map(row=>[row.label,row.period_month,row.owner_cents]),
   ["Scope work","Status","Due"],...(snapshot.scope_status??[]).map(row=>[row.label,row.status,row.due_on]),
   ...(snapshot.package_work??[]).map(row=>[row.label,row.status,row.due_on]),
   ["Drawing code","Title","Revision","Stage","Status"],...(snapshot.drawings??[]).map(row=>[row.code,row.title,row.revision,row.stage,row.status]),
   ["Permit","Title","Status","Target"],...(snapshot.permits??[]).map(row=>[row.identifier,row.title,row.status,row.target_on]),
   ["Procurement package","Title","Status","Needed","Lead workdays"],...(snapshot.procurement??[]).map(row=>[row.package,row.title,row.status,row.needed_on,row.lead_workdays]),
   ["Developer comparison",snapshot.developer_bid_review?.revision],["Comparison basis",snapshot.developer_bid_review?.comparison_basis],["Advisory rationale",snapshot.developer_bid_review?.rationale],["Scope gaps",snapshot.developer_bid_review?.scope_gaps],
   ["EPC bidder","Scope package","Confirmed price cents","Advisory recommendation"],...(snapshot.developer_bid_review?.bids??[]).map(row=>[row.firm,row.package,row.amount_cents,row.recommended]),
   ["Schedule revision",snapshot.schedule_revision],["Schedule activity","Phase","Start","Finish","Critical"],...(snapshot.schedule??[]).map(row=>[row.label,row.phase,row.start,row.finish,row.critical]),
   ["Utility","Application","Status","Required items open"],...(snapshot.utility??[]).map(row=>[row.utility,row.application,row.status,row.pending_required]),
  ];
  const cell=(value:unknown)=>{const raw=String(value??"Unknown"),safe=/^[\t\r\n ]*[=+@-]|^[\t\r\n]/.test(raw)?"'"+raw:raw;return '"'+safe.replaceAll('"','""')+'"';};
  return new Response(rows.map(row=>row.map(cell).join(",")).join("\r\n")+"\r\n",{headers:{"Content-Type":"text/csv; charset=utf-8","Content-Disposition":"attachment; filename=preaward-handoff.csv","Cache-Control":"private, no-store"}});
 }
 return new Response(JSON.stringify(data,null,2),{headers:{"Content-Type":"application/json","Content-Disposition":"attachment; filename=preaward-handoff.json","Cache-Control":"private, no-store"}});
}

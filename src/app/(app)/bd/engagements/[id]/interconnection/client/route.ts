import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {readDbRole} from "@/lib/roles-server";
import {utilityReadiness} from "@/lib/service-interconnection";
import {permitRegisterSchedule} from "@/lib/service-permits";

const cell=(value:unknown)=>{
 const raw=String(value??"Unknown"),clean=/^[\t\r\n ]*[=+@-]|^[\t\r\n]/.test(raw)?"'"+raw:raw;
 return '"'+clean.replaceAll('"','""')+'"';
};
export async function GET(_request:Request,{params}:{params:{id:string}}){
 if(await readDbRole()!=="phil")return new Response("Not authorized.",{status:403});
 const db=bdClient(createClient());
 const engagement=await db.from("service_engagements").select("service_codes").eq("id",params.id).maybeSingle();
 if(!engagement.data?.service_codes.includes("permitting"))return new Response("Utility workspace unavailable.",{status:404});
 const permits=await db.from("service_permits").select("*").eq("engagement_id",params.id);
 if(permits.error)return new Response("Permit records unavailable.",{status:503});
 const permitIds=permits.data.map(p=>p.id);
 const header=["Utility","Application","Application status","Point of interconnection","Forecast review finish","Required items open","Utility authorization recorded","Study/deposit events recorded"];
 if(!permitIds.length)return csv([header]);
 const [cases,links]=await Promise.all([
  db.from("service_interconnection_cases").select("*").in("permit_id",permitIds),
  db.from("service_permit_dependencies").select("*").in("permit_id",permitIds),
 ]);
 if(cases.error||links.error)return new Response("Utility cases unavailable.",{status:503});
 const ids=cases.data.map(c=>c.id);
 if(!ids.length)return csv([header]);
 const [requirements,events,revisions]=await Promise.all([
  db.from("service_utility_requirements").select("*").in("case_id",ids),
  db.from("service_utility_events").select("*").in("case_id",ids),
  db.from("service_utility_application_revisions").select("*").in("case_id",ids).order("created_at",{ascending:false}).order("id",{ascending:false}),
 ]);
 if(requirements.error||events.error||revisions.error)return new Response("Utility evidence unavailable.",{status:503});
 const schedule=permitRegisterSchedule(permits.data,links.data);
 return csv([header,...cases.data.map(c=>{
  const p=permits.data.find(permit=>permit.id===c.permit_id)!;
  const history=events.data.filter(e=>e.case_id===c.id);
  const current=revisions.data.find(revision=>revision.case_id===c.id);
  const ready=utilityReadiness(requirements.data.filter(r=>r.case_id===c.id),history,current?.id??null);
  const forecast=schedule.find(s=>s.id===p.id);
  return [c.utility,p.identifier,p.status,current?.poi??c.poi,forecast?.ownerFinish??"Unknown",ready.open.length,ready.authorized?"Yes":"No",
    history.filter(e=>["deposit","study_fee"].includes(e.kind)).length];
 })]);
}
function csv(rows:unknown[][]){
 return new Response(rows.map(row=>row.map(cell).join(",")).join("\r\n")+"\r\n",{headers:{"Content-Type":"text/csv; charset=utf-8","Content-Disposition":"attachment; filename=interconnection-progress.csv","Cache-Control":"private, no-store"}});
}

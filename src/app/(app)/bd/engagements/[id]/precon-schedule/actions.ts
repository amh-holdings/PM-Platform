"use server";
import {resolveEngagementOpportunity} from "@/lib/engagement-links";
import {revalidatePath} from "next/cache";
import {bdClient} from "@/lib/bd-db";
import {bidSheetClient} from "@/lib/bid-sheet-db";
import {readDbRole} from "@/lib/roles-server";
import {createClient} from "@/lib/supabase/server";
import {calculatePreconSchedule,type ScheduleTask} from "@/lib/precon-schedule";
import type {BdFormState} from "../../../form-state";
const val=(form:FormData,key:string)=>String(form.get(key)??"").trim();
const split=(value:string)=>value.split(/[,\s]+/).filter(Boolean);
export async function savePreconSchedule(id:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 const db=bdClient(createClient());
 const engagement=await db.from("service_engagements").select("id").eq("id",id).maybeSingle();if(!engagement.data)return {error:"Engagement unavailable."};
 const sources=await db.rpc("precon_schedule_sources",{p_engagement:id});if(sources.error)return {error:sources.error.message};
 const fields=["code","label","phase","source_key","source_url","duration","predecessors","estimate_code","crew_limit"];
 const values=Object.fromEntries(fields.map(key=>[key,form.getAll(key).map(String)]));
 const tasks:ScheduleTask[]=values.code.map((code,index)=>{
  const source=sources.data.find(s=>s.key===values.source_key[index]);
  return {code,label:values.label[index].trim()||source?.label||"",phase:values.phase[index] as ScheduleTask["phase"],source_key:values.source_key[index]||null,source_url:source?.source_url||values.source_url[index].trim(),duration:values.duration[index]===""?-1:Number(values.duration[index]),predecessors:values.predecessors[index],estimate_code:values.estimate_code[index].trim(),crew_limit:values.crew_limit[index]?Number(values.crew_limit[index]):null};
 });
 const start=val(form,"start_on"),week=Number(val(form,"work_week")) as 5|6,nonworking=split(val(form,"nonworking_dates")),recovery=split(val(form,"recovery_dates"));
 try{
  if(nonworking.concat(recovery).some(d=>!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(Date.parse(d))))throw Error("Enter valid calendar exception dates.");
  const result=calculatePreconSchedule(tasks,sources.data,start,week,nonworking,recovery);
  const saved=await db.from("precon_schedule_versions").insert({engagement_id:id,revision:val(form,"revision"),start_on:start,work_week:week,nonworking_dates:nonworking,recovery_dates:recovery,review_url:val(form,"review_url"),...result});
  if(saved.error)return {error:saved.error.message};
  revalidatePath(`/bd/engagements/${id}/precon-schedule`);revalidatePath(`/bd/engagements/${id}/handoff`);return {saved:Date.now()};
 }catch(error){return {error:error instanceof Error?error.message:"Invalid schedule."};}
}
export async function applyScheduleGc(id:string,scheduleId:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil"||form.get("confirm")!=="on")return {error:"Confirm reviewed GC application."};
 const client=createClient(),db=bdClient(client);
 const [schedule,engagement,sources]=await Promise.all([
  db.from("precon_schedule_versions").select("*").eq("id",scheduleId).eq("engagement_id",id).maybeSingle(),
  db.from("service_engagements").select("opportunity_id,project_id").eq("id",id).maybeSingle(),db.rpc("precon_schedule_sources",{p_engagement:id})]);
 if(!schedule.data||!engagement.data||sources.error)return {error:"Reviewed schedule unavailable."};
 const version=schedule.data;
 if(version.source_snapshot.some(s=>!sources.data.some(current=>current.key===s.key&&current.fingerprint===s.fingerprint)))return {error:"A retained source changed. Review and freeze a new schedule revision."};
 const linked=await resolveEngagementOpportunity(db,engagement.data);
 const opportunity=linked.data?.id??null;
 if(!opportunity)return {error:"No linked estimate."};
 const bid=bidSheetClient(client),sheet=await bid.from("bid_sheets").select("id,updated_at,notes").eq("opportunity_id",opportunity).maybeSingle();
 if(!sheet.data)return {error:"Start the estimate first."};
 const note=`Reviewed precon schedule ${version.revision} (${version.id}); ${version.review_url}`;
 if(sheet.data.notes?.includes(note))return {saved:Date.now()};
 const result=await bid.from("bid_sheets").update({precon_weeks:version.weeks.precon,construction_weeks:version.weeks.construction,closeout_weeks:version.weeks.closeout,notes:[sheet.data.notes,note].filter(Boolean).join("\n")}).eq("id",sheet.data.id).eq("opportunity_id",opportunity).eq("updated_at",sheet.data.updated_at).select("id").single();
 if(result.error||!result.data)return {error:"Estimate changed; reload and review before applying."};
 revalidatePath(`/bd/opportunities/${opportunity}/bid-sheet`);revalidatePath(`/bd/engagements/${id}/precon-schedule`);return {saved:Date.now()};
}

export async function publishProjectSchedule(id:string,scheduleId:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil"||form.get("confirm")!=="on")return {error:"Confirm publishing the reviewed planning forecast to the empty linked project."};
 const db=bdClient(createClient());
 const result=await db.rpc("publish_rapid_project_schedule",{p_engagement:id,p_schedule:scheduleId,p_link_sov:form.get("link_sov")==="on"});
 if(result.error)return {error:result.error.message};
 const engagement=await db.from("service_engagements").select("project_id,opportunity_id").eq("id",id).maybeSingle();
 if(engagement.data){const linked=await resolveEngagementOpportunity(db,engagement.data);const projectId=engagement.data.project_id??linked.data?.project_id;if(projectId)revalidatePath(`/projects/${projectId}`,"layout");}
 revalidatePath(`/bd/engagements/${id}/precon-schedule`);revalidatePath(`/bd/engagements/${id}`);
 return {saved:Date.now()};
}

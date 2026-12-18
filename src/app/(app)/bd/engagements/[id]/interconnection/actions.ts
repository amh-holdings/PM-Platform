"use server";

import {revalidatePath} from "next/cache";
import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {readDbRole} from "@/lib/roles-server";
import {feeInputCents} from "@/lib/service-fees";
import {UTILITY_REQUIREMENTS,UTILITY_EVENTS,type UtilityRequirement,type UtilityEvent} from "@/lib/service-interconnection";
import type {BdFormState} from "../../../form-state";

const val=(form:FormData,key:string)=>String(form.get(key)??"").trim();
const num=(form:FormData,key:string)=>val(form,key)?Number(val(form,key)):null;
const refresh=(id:string)=>{revalidatePath("/bd/engagements/"+id+"/interconnection");return {saved:Date.now()};};

export async function registerUtilityCase(id:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 const db=bdClient(createClient());
 const permit=val(form,"permit");
 const found=await db.from("service_permits").select("id").eq("id",permit).eq("engagement_id",id).maybeSingle();
 if(!found.data)return {error:"Choose an application register from this engagement."};
 const {error}=await db.from("service_interconnection_cases").insert({
  permit_id:permit,utility:val(form,"utility"),territory:val(form,"territory"),application_type:val(form,"application_type"),
  poi:val(form,"poi"),mw_ac:num(form,"mw_ac"),mw_dc:num(form,"mw_dc"),export_mw:num(form,"export_mw"),charging_mw:num(form,"charging_mw"),
  requirements_source:val(form,"requirements_source"),verified_on:val(form,"verified_on"),recheck_on:val(form,"recheck_on")||null,
 });
 return error?{error:error.message}:refresh(id);
}

async function utilityCaseBelongs(id:string,caseId:string){
 const db=bdClient(createClient());
 const result=await db.from("service_interconnection_cases").select("permit_id").eq("id",caseId).maybeSingle();
 if(!result.data)return false;
 const permit=await db.from("service_permits").select("id").eq("id",result.data.permit_id).eq("engagement_id",id).maybeSingle();
 return Boolean(permit.data);
}

export async function addUtilityRequirement(id:string,caseId:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil"||!(await utilityCaseBelongs(id,caseId)))return {error:"Not authorized for this case."};
 const kind=val(form,"kind") as UtilityRequirement["kind"];
 if(!UTILITY_REQUIREMENTS.includes(kind))return {error:"Choose a requirement type."};
 const {error}=await bdClient(createClient()).from("service_utility_requirements").insert({
  case_id:caseId,kind,title:val(form,"title"),responsible_party:val(form,"party"),due_on:val(form,"due")||null,
  source_url:val(form,"source"),required_for_authorization:form.get("required")==="on",
 });
 return error?{error:error.message}:refresh(id);
}
export async function addUtilityEvent(id:string,caseId:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil"||!(await utilityCaseBelongs(id,caseId)))return {error:"Not authorized for this case."};
 const kind=val(form,"kind") as UtilityEvent["kind"];
 if(!UTILITY_EVENTS.includes(kind))return {error:"Choose an event type."};
 try{
 const {error}=await bdClient(createClient()).from("service_utility_events").insert({
  case_id:caseId,kind,requirement_id:val(form,"requirement")||null,event_on:val(form,"date"),forecast_on:val(form,"forecast")||null,
  reference:val(form,"reference"),note:val(form,"note"),source_url:val(form,"source"),amount_cents:feeInputCents(val(form,"amount")),
 });
 return error?{error:error.message}:refresh(id);
 }catch(error){return {error:error instanceof Error?error.message:"Invalid utility amount."};}
}

export async function applyUtilityForecast(id:string,caseId:string,eventId:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil"||!(await utilityCaseBelongs(id,caseId))||form.get("confirm")!=="on")return {error:"Confirm the current sourced forecast."};
 const db=bdClient(createClient());
 const found=await db.from("service_utility_events").select("id").eq("id",eventId).eq("case_id",caseId).maybeSingle();
 if(!found.data)return {error:"Forecast event unavailable."};
 const {error}=await db.rpc("apply_utility_forecast",{p_event:eventId});
 if(error)return {error:error.message};
 revalidatePath("/bd/engagements/"+id+"/permits");
 return refresh(id);
}

export async function recordUtilityApplicationRevision(id:string,caseId:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil"||!(await utilityCaseBelongs(id,caseId)))return {error:"Not authorized for this case."};
 const {error}=await bdClient(createClient()).from("service_utility_application_revisions").insert({case_id:caseId,permit_application_id:val(form,"application"),revision:val(form,"revision"),poi:val(form,"poi"),mw_ac:num(form,"mw_ac"),mw_dc:num(form,"mw_dc"),export_mw:num(form,"export_mw"),charging_mw:num(form,"charging_mw"),applicability_note:val(form,"note"),source_url:val(form,"source")});
 if(error)return {error:error.message};revalidatePath(`/bd/engagements/${id}/precon-schedule`);return refresh(id);
}

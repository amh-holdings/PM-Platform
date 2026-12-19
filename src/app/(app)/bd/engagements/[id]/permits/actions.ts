"use server";

import { revalidatePath } from "next/cache";
import { bdClient } from "@/lib/bd-db";
import { todayIso } from "@/lib/bd";
import { isIsoDate } from "@/lib/preconstruction";
import { readDbRole } from "@/lib/roles-server";
import { PERMIT_EVENTS, PERMIT_STATES } from "@/lib/service-permits";
import { feeInputCents } from "@/lib/service-fees";
import { createClient } from "@/lib/supabase/server";
import type { BdFormState } from "../../../form-state";

const text=(form:FormData,key:string)=>String(form.get(key)??"").trim();
const url=(value:string)=>value.length<=1000&&/^https?:\/\/\S+$/i.test(value);
const has=(obj:object,key:string)=>Object.prototype.hasOwnProperty.call(obj,key);
const refresh=(id:string)=>{revalidatePath("/bd/engagements/"+id+"/permits");return {saved:Date.now()};};

export async function addServicePermit(id:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
  if(await readDbRole()!=="phil")return {error:"Not authorized."};
  const source=text(form,"research_url"),verified=text(form,"verified_on"),start=text(form,"start_on"),target=text(form,"target_on");
  const durations=["review_days","turnaround_days","owner_extra_cycles"].map(key=>Number(text(form,key)));
  if(!url(source)||!isIsoDate(verified)||verified>todayIso()||!isIsoDate(start)||(target&&!isIsoDate(target))
    ||!durations.every(Number.isInteger))return {error:"Enter verified research, dates and valid review durations."};
  const {error}=await bdClient(createClient()).from("service_permits").insert({
    engagement_id:id,scope_id:text(form,"scope_id")||null,identifier:text(form,"identifier"),title:text(form,"title"),jurisdiction:text(form,"jurisdiction"),
    plan_revision_id:text(form,"plan_revision_id")||null,
    research_url:source,verified_on:verified,requirements:text(form,"requirements"),
    submission_owner:text(form,"submission_owner"),start_on:start,target_on:target||null,
    review_days:durations[0],turnaround_days:durations[1],owner_extra_cycles:durations[2],
  });
  if(error)return {error:error.message};
  return refresh(id);
}

export async function updatePermitRegister(
  id:string,permit:string,action:"dependency"|"checklist"|"verified"|"event"|"transition",
  _previous:BdFormState,form:FormData,
):Promise<BdFormState>{
  if(await readDbRole()!=="phil")return {error:"Not authorized."};
  const db=bdClient(createClient());
  const task=await db.from("service_permits").select("id").eq("id",permit).eq("engagement_id",id).maybeSingle();
  if(!task.data)return {error:"Permit not found on this engagement."};
  if(action==="dependency"){
    const {error}=await db.from("service_permit_dependencies").insert({permit_id:permit,predecessor_id:text(form,"predecessor_id")});
    if(error)return {error:error.message};
  }else if(action==="checklist"){
    const {error}=await db.from("service_permit_checklist").insert({permit_id:permit,title:text(form,"title"),required:form.get("required")==="on"});
    if(error)return {error:error.message};
  }else{
    const source=text(form,"source_url"),day=text(form,"event_on");
    if(!url(source)||!isIsoDate(day)||day>todayIso())return {error:"Enter the actual date and supporting source."};
    if(action==="verified"){
      const {error}=await db.from("service_permit_checklist").update({evidence_url:source,verified_on:day})
        .eq("permit_id",permit).eq("id",text(form,"item")).select("id").single();
      if(error)return {error:error.message};
    }else if(action==="event"){
      const kind=text(form,"kind");
      if(!has(PERMIT_EVENTS,kind))return {error:"Choose a valid permit event."};
      let fee=null;
      try{if(kind==="fee")fee=feeInputCents(text(form,"fee"));}catch(error){return {error:error instanceof Error?error.message:"Invalid permit fee."};}
      const {error}=await db.from("service_permit_events").insert({
        permit_id:permit,kind:kind as keyof typeof PERMIT_EVENTS,event_on:day,source_url:source,
        fee_cents:fee,reference:text(form,"reference"),notes:text(form,"notes"),related_event_id:text(form,"related_event_id")||null,
      });
      if(error)return {error:error.message};
    }else{
      const status=text(form,"status");
      if(!has(PERMIT_STATES,status)||form.get("confirm_status")!=="on")return {error:"Confirm the actual permit event and desired status."};
      const {error}=await db.rpc("transition_service_permit",{
        p_permit:permit,p_status:status,p_on:day,p_ref:text(form,"reference"),p_note:text(form,"notes"),
        p_source:source,p_application:text(form,"application_id")||null,
      });
      if(error)return {error:error.message};
    }
  }
  return refresh(id);
}

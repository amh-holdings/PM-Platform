"use server";

import { revalidatePath } from "next/cache";
import { todayIso } from "@/lib/bd";
import { bdClient } from "@/lib/bd-db";
import { OVERSIGHT_KINDS, OVERSIGHT_ROLES, OVERSIGHT_SOURCES, RESPONSIBILITIES, type OversightAssignment, type OversightRecord } from "@/lib/owner-representation";
import { isIsoDate } from "@/lib/preconstruction";
import { readDbRole } from "@/lib/roles-server";
import { feeInputCents } from "@/lib/service-fees";
import { createClient } from "@/lib/supabase/server";
import type { BdFormState } from "../../../form-state";

const value=(form:FormData,key:string)=>String(form.get(key)??"").trim();
const opt=(form:FormData,key:string)=>value(form,key)||null;
const url=(value:string)=>value.length<=1000&&/^https?:\/\/\S+$/i.test(value);
const has=(obj:object,key:string)=>Object.prototype.hasOwnProperty.call(obj,key);
const refresh=(id:string)=>{revalidatePath("/bd/engagements/"+id+"/oversight");return {saved:Date.now()};};

export async function addOversightAssignment(id:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
  if(await readDbRole()!=="phil")return {error:"Not authorized."};
  const role=value(form,"role"),source=value(form,"source_url"),start=value(form,"starts_on"),end=opt(form,"ends_on");
  if(!has(OVERSIGHT_ROLES,role)||!url(source)||!isIsoDate(start)||(end&&!isIsoDate(end))){
    return {error:"Enter the assignment role, scope source and effective dates."};
  }
  const {error}=await bdClient(createClient()).from("owner_rep_assignments").insert({
    engagement_id:id,name:value(form,"name"),role:role as OversightAssignment["role"],authority_scope:value(form,"authority_scope"),
    source_url:source,starts_on:start,ends_on:end,
  });
  if(error)return {error:error.message};
  return refresh(id);
}

export async function addOversightRecord(id:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
  if(await readDbRole()!=="phil")return {error:"Not authorized."};
  const kind=value(form,"kind"),responsibility=value(form,"responsibility"),source=value(form,"source_url");
  const observed=value(form,"observed_on"),due=opt(form,"due_on"),baseline=opt(form,"baseline_on"),forecast=opt(form,"forecast_on");
  const progress=opt(form,"progress_pct"),related=opt(form,"related");
  const [relatedKind,relatedId]=related?.split("/")??[null,null];
  let cents:number|null;
  try{cents=feeInputCents(value(form,"budget"),kind==="change_recommendation");}
  catch(error){return {error:error instanceof Error?error.message:"Invalid advisory amount."};}
  if(!has(OVERSIGHT_KINDS,kind)||!has(RESPONSIBILITIES,responsibility)||!url(source)||
    !isIsoDate(observed)||observed>todayIso()||[due,baseline,forecast].some(date=>date&&!isIsoDate(date))||
    (relatedKind&&!has(OVERSIGHT_SOURCES,relatedKind))||
    (progress&&!/^\d{1,3}(\.\d{1,2})?$/.test(progress))){
    return {error:"Enter the actual activity, responsibility and evidence."};
  }
  const {error}=await bdClient(createClient()).from("owner_rep_records").insert({
    engagement_id:id,assignment_id:value(form,"assignment_id"),kind:kind as OversightRecord["kind"],
    responsibility:responsibility as OversightRecord["responsibility"],observed_on:observed,due_on:due,
    title:value(form,"title"),internal_note:value(form,"internal_note"),owner_summary:opt(form,"owner_summary"),source_url:source,
    related_kind:relatedKind as OversightRecord["related_kind"],related_id:relatedId,
    progress_pct:progress===null?null:Number(progress),budget_cents:cents,baseline_on:baseline,forecast_on:forecast,
  });
  if(error)return {error:error.message};
  return refresh(id);
}

export async function reviewOversightRecord(id:string,record:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
  if(await readDbRole()!=="phil")return {error:"Not authorized."};
  const source=value(form,"review_source");
  if(form.get("confirm")!=="on"||!url(source))return {error:"Confirm the evidence and authority boundary."};
  const db=bdClient(createClient());
  const {data}=await db.from("owner_rep_records").select("id").eq("id",record).eq("engagement_id",id).maybeSingle();
  if(!data)return {error:"Oversight record unavailable."};
  const {error}=await db.rpc("review_owner_oversight_record",{p_record:record,p_review_source:source});
  if(error)return {error:error.message};
  return refresh(id);
}

export async function prepareOversightReport(id:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
  if(await readDbRole()!=="phil")return {error:"Not authorized."};
  const start=value(form,"period_start"),end=value(form,"period_end");
  if(form.get("confirm")!=="on"||!isIsoDate(start)||!isIsoDate(end)||start>end||end>todayIso()){
    return {error:"Confirm the reporting period and reviewed owner-facing wording."};
  }
  const {error}=await bdClient(createClient()).rpc("freeze_owner_oversight_report",{
    p_engagement:id,p_title:value(form,"title"),p_start:start,p_end:end,p_note:value(form,"review_note"),
  });
  if(error)return {error:error.message};
  return refresh(id);
}

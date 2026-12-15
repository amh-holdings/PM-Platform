"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { bdClient } from "@/lib/bd-db";
import { can,toEffectiveRole } from "@/lib/roles";
import { readDbRole } from "@/lib/roles-server";
import { isIsoDate,isRegisterKind,REGISTER_KINDS,riskScore } from "@/lib/preconstruction";
import { todayIso } from "@/lib/bd";
import type { BdFormState } from "./form-state";

const val=(fd:FormData,key:string)=>String(fd.get(key)??"").trim();
export async function saveRegisterRecord(oppId:string,kind:string,recordId:string|null,_prev:BdFormState,fd:FormData):Promise<BdFormState>{
  if(!can(toEffectiveRole(await readDbRole()),"viewBD"))return {error:"Not authorized."};
  if(!isRegisterKind(kind))return {error:"Unknown register."};
  const title=val(fd,"title"),status=val(fd,"status"),owner=val(fd,"owner_id"),due=val(fd,"due_date"),actual=val(fd,"actual_date");
  const source=val(fd,"source_url"),notes=val(fd,"notes"),response=val(fd,"response"),reference=val(fd,"reference"),revision=val(fd,"revision");
  if(!title||!(REGISTER_KINDS[kind].statuses as readonly string[]).includes(status))return {error:"Enter a title and valid status."};
  if((due&&!isIsoDate(due))||(actual&&(!isIsoDate(actual)||actual>todayIso())))return {error:"Enter valid dates; actual dates cannot be in the future."};
  if(source&&!/^https?:\/\/[^\s]+$/i.test(source))return {error:"Use a valid source link."};
  const likelihood=kind==="risk"?Number(val(fd,"likelihood")):null,impact=kind==="risk"?Number(val(fd,"impact")):null;
  const allowanceText=val(fd,"allowance"),allowance=kind==="risk"&&allowanceText?Number(allowanceText):null;
  if(kind==="risk"&&(riskScore(likelihood,impact)==null||!notes))return {error:"Score likelihood and impact 1–5 and include evidence."};
  if(allowance!==null&&(!Number.isFinite(allowance)||allowance<0))return {error:"Enter a nonnegative allowance."};
  if(kind==="milestone"&&(!due||(status==="complete"&&!actual)))return {error:"Enter a planned date and actual date if complete."};
  if(kind==="rfi"&&["answered","closed"].includes(status)&&!response)return {error:"Record the answer before closing."};
  if(kind==="document"&&["received","verified"].includes(status)&&!source)return {error:"Link the received source document."};
  const db=bdClient(createClient());
  const fields={title,status,owner_id:owner||null,due_date:due||null,actual_date:actual||null,source_url:source||null,reference:reference||null,revision:revision||null,notes:notes||null,response:response||null,likelihood,impact,allowance};
  // A verified or superseded document stays as its own revision. New versions
  // are added as new rows rather than overwriting the verified source.
  if(recordId&&kind==="document"){
    const {data:old,error}=await db.from("bd_precon_records").select("status,revision,source_url").eq("id",recordId).eq("opportunity_id",oppId).eq("kind",kind).single();
    if(error||!old)return {error:"Document not found."};
    if(["verified","superseded"].includes(old.status)&&(old.revision!==fields.revision||old.source_url!==fields.source_url))return {error:"Add a new document revision; verified source records cannot be overwritten."};
  }
  const result=recordId?await db.from("bd_precon_records").update(fields).eq("id",recordId).eq("opportunity_id",oppId).eq("kind",kind).select("id").single():await db.from("bd_precon_records").insert({opportunity_id:oppId,kind,...fields}).select("id").single();
  if(result.error||!result.data)return {error:result.error?.message??"Record not found."};
  for(const p of ["/bd/dashboard",`/bd/opportunities/${oppId}`,`/bd/opportunities/${oppId}/registers`,`/bd/opportunities/${oppId}/proposals`])revalidatePath(p);
  return {saved:Date.now()};
}

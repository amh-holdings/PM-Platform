"use server";
import {revalidatePath} from "next/cache";
import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {readDbRole} from "@/lib/roles-server";
import {UTILITY_REQUIREMENTS,type RequirementTemplateItem} from "@/lib/service-interconnection";
import type {BdFormState} from "../../../form-state";

const val=(form:FormData,key:string)=>String(form.get(key)??"").trim();
const refresh=(id:string)=>{revalidatePath("/bd/engagements/"+id+"/requirements");revalidatePath("/bd/engagements/"+id+"/permits");revalidatePath("/bd/engagements/"+id+"/interconnection");return {saved:Date.now()};};
export async function addRequirementTemplate(id:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 const db=bdClient(createClient()),engagement=await db.from("service_engagements").select("operating_company,service_codes").eq("id",id).maybeSingle();
 if(!engagement.data?.service_codes.includes("permitting"))return {error:"Permitting scope unavailable."};
 const kind=val(form,"kind");
 if(!["jurisdiction","utility"].includes(kind))return {error:"Choose the authority type."};
 const titles=form.getAll("title").map(String),types=form.getAll("item_kind").map(String),required=form.getAll("required").map(String),parties=form.getAll("party").map(String);
 const items:RequirementTemplateItem[]=titles.map((title,i)=>({title,kind:types[i] as RequirementTemplateItem["kind"],required:required[i]==="yes",responsible_party:parties[i]||null}));
 if(items.some(item=>!["checklist",...UTILITY_REQUIREMENTS].includes(item.kind)))return {error:"Check requirement types."};
 const {error}=await db.from("service_requirement_templates").insert({
  operating_company:engagement.data.operating_company,kind:kind as "jurisdiction"|"utility",authority:val(form,"authority"),revision:val(form,"revision"),
  applicability:val(form,"applicability"),source_url:val(form,"source"),verified_on:val(form,"verified"),expires_on:val(form,"expires"),items,
 });
 return error?{error:error.message}:refresh(id);
}
export async function applyRequirementTemplate(id:string,template:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 const db=bdClient(createClient()),permit=val(form,"permit");
 const found=await db.from("service_permits").select("id").eq("id",permit).eq("engagement_id",id).maybeSingle();
 if(!found.data||form.get("confirm")!=="on")return {error:"Confirm applicability to the selected research application."};
 const {error}=await db.rpc("apply_requirement_template",{p_template:template,p_permit:permit});
 return error?{error:error.message}:refresh(id);
}

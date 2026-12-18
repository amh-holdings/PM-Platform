"use server";

import {revalidatePath} from "next/cache";
import {bdClient} from "@/lib/bd-db";
import {readDbRole} from "@/lib/roles-server";
import {createClient} from "@/lib/supabase/server";
import {feeInputCents} from "@/lib/service-fees";
import {CREW_CATEGORIES,type CrewAssembly} from "@/lib/crew-estimating";
import type {BdFormState} from "../../../form-state";

const value=(form:FormData,key:string)=>String(form.get(key)??"").trim();
const optionalNumber=(form:FormData,key:string)=>value(form,key)?Number(value(form,key)):null;
const cents=(form:FormData,key:string)=>feeInputCents(value(form,key));
const refresh=(id:string)=>{revalidatePath("/bd/opportunities/"+id+"/crew-estimating");return {saved:Date.now()};};

export async function addCrew(id:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 const company=value(form,"company"),category=value(form,"category");
 if(!["AMH","AHC"].includes(company)||!CREW_CATEGORIES.includes(category as CrewAssembly["category"]))return {error:"Choose an operating company and category."};
 try{
 const {error}=await bdClient(createClient()).from("crew_assembly_versions").insert({
  operating_company:company as CrewAssembly["operating_company"],category:category as CrewAssembly["category"],
  name:value(form,"name"),revision:value(form,"revision"),unit:value(form,"unit"),wage_basis:value(form,"wage_basis"),
  region:value(form,"region"),composition:value(form,"composition"),production_per_shift:optionalNumber(form,"productivity"),
  shift_hours:optionalNumber(form,"shift_hours"),labor_per_shift_cents:cents(form,"labor"),equipment_per_shift_cents:cents(form,"equipment"),
  reviewed:form.get("reviewed")==="on",evidence_url:value(form,"evidence_url")||null,
 });
 return error?{error:error.message}:refresh(id);
 }catch(error){return {error:error instanceof Error?error.message:"Invalid crew cost basis."};}
}

export async function saveCrewEstimate(id:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 try{
 const {error}=await bdClient(createClient()).from("crew_estimate_versions").insert({
  opportunity_id:id,line_id:value(form,"line"),crew_version_id:value(form,"crew"),revision:value(form,"revision"),
  total_quantity:Number(value(form,"total")),self_quantity:Number(value(form,"self")),crew_count:Number(value(form,"count")),
  productivity_factor:Number(value(form,"factor")),subcontract_cents:cents(form,"subcontract")??0,subcontract_source:value(form,"subcontract_source")||null,
  overtime_per_shift_cents:cents(form,"overtime")??0,minimum_equipment_days:Number(value(form,"min_days")||0),
  material_unit_cents:cents(form,"materials")??0,waste_factor:Number(value(form,"waste")||0),
  mobilization_cents:cents(form,"mobilization")??0,gc_per_workday_cents:cents(form,"gc")??0,
  basis:value(form,"basis"),source_url:value(form,"source_url"),
 });
 return error?{error:error.message}:refresh(id);
 }catch(error){return {error:error instanceof Error?error.message:"Invalid estimate assumptions."};}
}
export async function reviewCrewEstimate(id:string,estimate:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 const db=bdClient(createClient());
 const found=await db.from("crew_estimate_versions").select("id").eq("id",estimate).eq("opportunity_id",id).maybeSingle();
 if(!found.data)return {error:"Estimate candidate unavailable."};
 const {error}=await db.from("crew_estimate_reviews").insert({estimate_id:estimate,evidence_url:value(form,"evidence_url")});
 return error?{error:error.message}:refresh(id);
}

export async function publishCrewEstimate(id:string,estimate:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil"||form.get("confirm")!=="on")return {error:"Confirm the reviewed candidate."};
 const db=bdClient(createClient());
 const found=await db.from("crew_estimate_versions").select("id").eq("id",estimate).eq("opportunity_id",id).maybeSingle();
 if(!found.data)return {error:"Estimate candidate unavailable."};
 const {error}=await db.rpc("publish_crew_estimate",{p_estimate:estimate});
 if(error)return {error:error.message};
 revalidatePath("/bd/opportunities/"+id+"/bid-sheet");
 return refresh(id);
}

export async function selectCrewCarry(id:string,estimate:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil"||form.get("confirm")!=="on")return {error:"Confirm the reviewed direct-cost carry."};
 const db=bdClient(createClient());
 const found=await db.from("crew_estimate_versions").select("id").eq("id",estimate).eq("opportunity_id",id).maybeSingle();
 if(!found.data)return {error:"Estimate candidate unavailable."};
 const {error}=await db.rpc("select_reviewed_crew_carry",{p_estimate:estimate});
 if(error)return {error:error.message};
 revalidatePath("/bd/opportunities/"+id+"/bid-sheet");
 return refresh(id);
}

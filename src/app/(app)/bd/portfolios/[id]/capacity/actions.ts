"use server";
import {revalidatePath} from "next/cache";
import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {readDbRole} from "@/lib/roles-server";
import {feeInputCents} from "@/lib/service-fees";
import {ENTITLEMENT_UNITS,type RetainerEntitlement} from "@/lib/retainer-capacity";
import type {BdFormState} from "../../../form-state";

const val=(form:FormData,key:string)=>String(form.get(key)??"").trim();
const num=(form:FormData,key:string)=>val(form,key)?Number(val(form,key)):null;
const refresh=(id:string)=>{revalidatePath("/bd/portfolios/"+id+"/capacity");return {saved:Date.now()};};
export async function addEntitlement(id:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 const db=bdClient(createClient()),fee=val(form,"fee"),unit=val(form,"unit") as RetainerEntitlement["unit"];
 const found=await db.from("service_fee_revisions").select("id").eq("id",fee).eq("portfolio_id",id).maybeSingle();
 if(!found.data||!ENTITLEMENT_UNITS.includes(unit))return {error:"Choose a valid portfolio retainer and entitlement unit."};
 const {error}=await db.from("service_retainer_entitlements").insert({
  fee_revision_id:fee,unit,monthly_limit:Number(val(form,"limit")),starts_month:val(form,"start")+"-01",agreement_url:val(form,"agreement"),
 });
 return error?{error:error.message}:refresh(id);
}
async function hasEntitlement(portfolio:string,id:string){
 const db=bdClient(createClient());
 const entitlement=await db.from("service_retainer_entitlements").select("fee_revision_id").eq("id",id).maybeSingle();
 if(!entitlement.data)return false;
 const fee=await db.from("service_fee_revisions").select("id").eq("id",entitlement.data.fee_revision_id).eq("portfolio_id",portfolio).maybeSingle();
 return Boolean(fee.data);
}
export async function addAllocation(portfolio:string,entitlement:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil"||!(await hasEntitlement(portfolio,entitlement)))return {error:"Not authorized for this entitlement."};
 const {error}=await bdClient(createClient()).from("service_retainer_usage").insert({
  entitlement_id:entitlement,engagement_id:val(form,"engagement"),period_month:val(form,"period")+"-01",task:val(form,"task"),
  assigned_to:val(form,"assigned_to"),due_on:val(form,"due")||null,planned_units:num(form,"units"),
  traditional_hours:num(form,"traditional"),assisted_hours:num(form,"assisted"),source_url:val(form,"source"),source_ref:val(form,"reference"),
  overage_approval_url:val(form,"overage")||null,
 });
 return error?{error:error.message}:refresh(portfolio);
}
export async function recordUsage(portfolio:string,entitlement:string,planId:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil"||!(await hasEntitlement(portfolio,entitlement)))return {error:"Not authorized for this entitlement."};
 const db=bdClient(createClient());
 const plan=await db.from("service_retainer_usage").select("*").eq("id",planId).eq("entitlement_id",entitlement).maybeSingle();
 if(!plan.data||plan.data.planned_units===null)return {error:"Assignment unavailable."};
 const row=plan.data;
 const {error}=await db.from("service_retainer_usage").insert({
  entitlement_id:entitlement,engagement_id:row.engagement_id,period_month:row.period_month,task:row.task,assigned_to:row.assigned_to,
  due_on:row.due_on,actual_units:num(form,"units"),plan_id:planId,source_url:val(form,"source"),
  source_ref:val(form,"reference"),overage_approval_url:val(form,"overage")||null,
  actual_human_hours:num(form,"actual_hours"),completed_on:val(form,"completed_on")||null,rework_rounds:num(form,"rework_rounds"),
 });
 return error?{error:error.message}:refresh(portfolio);
}

export async function saveTeamAvailability(portfolio:string,company:"AHC"|"AMH",_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 const db=bdClient(createClient());
 const found=await db.from("bd_portfolios").select("id").eq("id",portfolio).maybeSingle();
 if(!found.data)return {error:"Portfolio unavailable."};
 const {error}=await db.from("service_team_availability").insert({
  operating_company:company,person:val(form,"person"),period_month:val(form,"period")+"-01",revision:Number(val(form,"revision")),
  available_hours:Number(val(form,"hours")),source_url:val(form,"source"),
 });
 return error?{error:error.message}:refresh(portfolio);
}

export async function recordRoleCost(portfolio:string,entitlement:string,planId:string,phase:"plan"|"actual",_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil"||!(await hasEntitlement(portfolio,entitlement))||form.get("confirm")!=="on")return {error:"Confirm the reviewed role evidence."};
 const db=bdClient(createClient());
 const plan=await db.from("service_retainer_usage").select("id").eq("id",planId).eq("entitlement_id",entitlement).maybeSingle();if(!plan.data)return {error:"Task unavailable in this portfolio."};
 try{
  const rate=feeInputCents(val(form,"rate"));if(rate===null)return {error:"Supply reviewed hourly rate."};
  const {error}=await db.from("service_retainer_role_costs").insert({plan_id:planId,phase,role_name:val(form,"role"),traditional_hours:phase==="plan"?num(form,"traditional"):null,assisted_hours:phase==="plan"?num(form,"assisted"):null,actual_hours:phase==="actual"?num(form,"actual"):null,rate_cents:rate,rate_source:val(form,"rate_source"),evidence_url:val(form,"evidence"),source_ref:val(form,"reference"),posted_on:phase==="actual"?val(form,"posted_on"):null});
  if(error)return {error:error.message};revalidatePath(`/bd/portfolios/${portfolio}/report`);return refresh(portfolio);
 }catch(error){return {error:error instanceof Error?error.message:"Invalid role cost."};}
}

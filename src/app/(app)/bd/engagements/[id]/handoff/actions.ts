"use server";

import {revalidatePath} from "next/cache";
import {bdClient} from "@/lib/bd-db";
import {readDbRole} from "@/lib/roles-server";
import {createClient} from "@/lib/supabase/server";
import {feeInputCents} from "@/lib/service-fees";
import {COST_TYPES,type PreawardLine,type CashEvent} from "@/lib/preaward-financial";
import type {BdFormState} from "../../../form-state";

const val=(form:FormData,key:string)=>String(form.get(key)??"").trim();
const refresh=(id:string)=>{revalidatePath("/bd/engagements/"+id+"/handoff");return {saved:Date.now()};};
export async function saveFinancialVersion(id:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 try{
 const get=(key:string)=>form.getAll(key).map(String);
 const keys=["label","period","owner","cost","cost_terms","cost_retainage","cost_kind","billing_kind","line_source"];
 const values=Object.fromEntries(keys.map(key=>[key,get(key)]));
 const rows:PreawardLine[]=values.label.map((label,index)=>{
  const owner=feeInputCents(values.owner[index]),cost=feeInputCents(values.cost[index]);
  const kind=values.cost_kind[index] as PreawardLine["cost_kind"];
  if(owner===null||cost===null||!COST_TYPES.includes(kind))throw new Error("Supply exact owner and cost amounts and a valid cost type for each row.");
  return {label:label.trim(),period_month:values.period[index]+"-01",owner_cents:owner,cost_cents:cost,
   cost_terms_days:Number(values.cost_terms[index]),cost_retainage_pct:Number(values.cost_retainage[index]),cost_kind:kind,owner_billing_kind:values.billing_kind[index] as "progress"|"deposit",source_url:values.line_source[index]};
 });
 const budget=feeInputCents(val(form,"owner_budget")),perspective=val(form,"perspective");
 if(budget===null||!["epc","developer"].includes(perspective))return {error:"Choose the perspective and reviewed owner construction amount."};
 const {error}=await bdClient(createClient()).from("preaward_financial_versions").insert({
  engagement_id:id,schedule_version_id:val(form,"schedule_version_id")||null,proposal_source_id:val(form,"proposal_id")||null,revision:val(form,"revision"),perspective:perspective as "epc"|"developer",owner_budget_cents:budget,
  owner_terms_days:Number(val(form,"owner_terms")),owner_retainage_pct:Number(val(form,"owner_retainage")),
  retainage_release_month:val(form,"retainage_month")+"-01",inputs:rows,schedule_source:val(form,"schedule_source"),
  budget_source:val(form,"budget_source"),review_source:val(form,"review_source"),
 });
 return error?{error:error.message}:refresh(id);
 }catch(error){return {error:error instanceof Error?error.message:"Invalid financial assumptions."};}
}
export async function freezeHandoff(id:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 const {error}=await bdClient(createClient()).from("preaward_handoff_versions").insert({
  engagement_id:id,financial_version_id:val(form,"finance"),revision:val(form,"handoff_revision"),recipient:val(form,"recipient"),
  scope_review_url:val(form,"scope_review"),drawing_review_url:val(form,"drawing_review"),procurement_review_url:val(form,"procurement_review"),
  risk_review_url:val(form,"risk_review"),client_summary:val(form,"client_summary"),
 });
 return error?{error:error.message}:refresh(id);
}

export async function recordPreawardCash(id:string,financeId:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 const db=bdClient(createClient());
 const found=await db.from("preaward_financial_versions").select("id").eq("id",financeId).eq("engagement_id",id).maybeSingle();
 const kind=val(form,"payment_kind") as CashEvent["payment_kind"];
 if(!found.data||!["owner_progress","owner_retainage","payout","payout_retainage"].includes(kind))return {error:"Choose a retained financial line and payment type."};
 try{
 const amount=feeInputCents(val(form,"amount"));if(amount===null)return {error:"Enter actual cash amount."};
 const {error}=await db.from("preaward_cash_events").insert({
  financial_version_id:financeId,line_number:Number(val(form,"line")),payment_kind:kind,event_on:val(form,"event_on"),
  amount_cents:amount,source_url:val(form,"source_url"),source_ref:val(form,"source_ref"),
 });
 return error?{error:error.message}:refresh(id);
 }catch(error){return {error:error instanceof Error?error.message:"Invalid actual cash evidence."};}
}

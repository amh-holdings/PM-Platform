"use server";
import {revalidatePath} from "next/cache";
import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {readDbRole} from "@/lib/roles-server";
import type {BdFormState} from "../../../form-state";
const val=(form:FormData,key:string)=>String(form.get(key)??"").trim();
function refresh(id:string){for(const page of ["preaward-sourcing","precon-schedule","handoff"])revalidatePath(`/bd/engagements/${id}/${page}`);return {saved:Date.now()};}
export async function saveProcurementDraft(id:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil"||form.get("confirm")!=="on")return {error:"Review quote, lead time and authority evidence."};
 const status=val(form,"status");if(status!=="draft"&&status!=="reviewed")return {error:"Select draft or reviewed planning status."};
 const {error}=await bdClient(createClient()).from("precon_procurement_drafts").insert({engagement_id:id,scope_id:val(form,"scope")||null,quote_version_id:val(form,"quote"),package_code:val(form,"package"),revision:Number(val(form,"revision")),title:val(form,"title"),responsible_party:val(form,"party"),earliest_on:val(form,"earliest")||null,needed_on:val(form,"needed")||null,lead_workdays:Number(val(form,"lead_days")),status,scope_gaps:val(form,"gaps"),source_url:val(form,"source"),quote_cents:0});
 return error?{error:error.message}:refresh(id);
}
export async function saveDeveloperReview(id:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil"||form.get("confirm")!=="on")return {error:"Confirm the owner advisory review."};
 const {error}=await bdClient(createClient()).from("precon_developer_bid_reviews").insert({engagement_id:id,revision:val(form,"revision"),comparison_basis:val(form,"basis"),quote_versions:form.getAll("quote").map(String),recommended_quote:val(form,"recommended")||null,rationale:val(form,"rationale"),scope_gaps:val(form,"gaps"),source_url:val(form,"source")});
 return error?{error:error.message}:refresh(id);
}

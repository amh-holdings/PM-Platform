"use server";
import {revalidatePath} from "next/cache";
import {bdClient} from "@/lib/bd-db";
import {createClient} from "@/lib/supabase/server";
import {readDbRole} from "@/lib/roles-server";
import type {BdFormState} from "../../../form-state";
export async function reviewQuoteVendor(id:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil"||form.get("confirm")!=="on")return {error:"Confirm the actual scope and vendor verification evidence."};
 const val=(key:string)=>String(form.get(key)??"").trim();
 const {error}=await bdClient(createClient()).from("bd_quote_vendor_reviews").insert({
  opportunity_id:id,quote_version_id:val("quote"),vendor_revision_id:val("vendor"),coverage_pct:Number(val("coverage")),
  scope_gaps:val("gaps"),valid_until:val("valid_until"),reviewed_on:val("reviewed_on"),review_source:val("source"),
 });
 if(error)return {error:error.message};
 revalidatePath("/bd/opportunities/"+id+"/quote-qualification");return {saved:Date.now()};
}

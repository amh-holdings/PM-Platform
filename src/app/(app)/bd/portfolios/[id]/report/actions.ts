"use server";

import { revalidatePath } from "next/cache";
import { todayIso } from "@/lib/bd";
import { bdClient } from "@/lib/bd-db";
import { isIsoDate } from "@/lib/preconstruction";
import { readDbRole } from "@/lib/roles-server";
import { feeInputCents } from "@/lib/service-fees";
import { createClient } from "@/lib/supabase/server";
import type { BdFormState } from "../../../form-state";

export async function recordContractorComparison(portfolio:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
  if(await readDbRole()!=="phil")return {error:"Not authorized."};
  const text=(key:string)=>String(form.get(key)??"").trim();
  const decision=text("decision"),date=text("reviewed_on"),source=text("source_url");
  if(!["recommended","alternate","declined"].includes(decision)||!isIsoDate(date)||date>todayIso()
    ||source.length>1000||!/^https?:\/\/\S+$/i.test(source)||form.get("confirm")!=="on"){
    return {error:"Confirm the actual reviewed decision, evidence and date."};
  }
  let cents:number|null=null;
  try{cents=feeInputCents(text("amount"));}catch(error){return {error:error instanceof Error?error.message:"Invalid comparison amount."};}
  const {error}=await bdClient(createClient()).from("portfolio_contractor_reviews").insert({
    portfolio_id:portfolio,opportunity_id:text("opportunity_id"),contractor:text("contractor"),
    scope:text("scope"),decision:decision as "recommended"|"alternate"|"declined",comparison_cents:cents,
    decision_basis:text("decision_basis"),source_url:source,reviewed_on:date,
  });
  if(error)return {error:error.message};
  revalidatePath("/bd/portfolios/"+portfolio+"/report");
  return {saved:Date.now()};
}

"use server";

import {revalidatePath} from "next/cache";
import {bdClient} from "@/lib/bd-db";
import {readDbRole} from "@/lib/roles-server";
import {createClient} from "@/lib/supabase/server";
import type {FeasibilityReview} from "@/lib/feasibility-review";
import type {BdFormState} from "../../../form-state";

export async function recordFeasibility(id:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
  if(await readDbRole()!=="phil")return {error:"Not authorized."};
  const value=(key:string)=>String(form.get(key)??"").trim();
  const latitude=value("latitude"),longitude=value("longitude");
  const technology=value("technology"),decision=value("decision"),utility=value("utility_capacity");
  if(!["ground_mount","rooftop","bess_screening","other"].includes(technology) ||
    !["advance","hold","decline"].includes(decision)||!["unknown","documented"].includes(utility) ||
    Boolean(latitude)!==Boolean(longitude) ||
    (latitude&&(!Number.isFinite(Number(latitude))||Math.abs(Number(latitude))>90||
      !Number.isFinite(Number(longitude))||Math.abs(Number(longitude))>180)))return {error:"Check coordinates, technology, decision and utility evidence."};
  const {error}=await bdClient(createClient()).from("feasibility_review_versions").insert({
    engagement_id:id,revision:value("revision"),address:value("address"),parcel_ids:value("parcel_ids"),
    latitude:latitude?Number(latitude):null,longitude:longitude?Number(longitude):null,
    technology:technology as FeasibilityReview["technology"],decision:decision as FeasibilityReview["decision"],
    size_basis:value("size_basis"),rationale:value("rationale"),layout_note:value("layout_note"),
    planning_note:value("planning_note"),utility_capacity:utility as FeasibilityReview["utility_capacity"],
    source_ids:form.getAll("source").map(String),review_url:value("review_url"),
  });
  if(error)return {error:error.message};
  revalidatePath("/bd/engagements/"+id+"/feasibility");
  return {saved:Date.now()};
}

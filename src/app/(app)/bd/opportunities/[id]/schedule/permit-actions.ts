"use server";
import {revalidatePath} from "next/cache";
import {createClient} from "@/lib/supabase/server";
import {bdClient} from "@/lib/bd-db";
import {readDbRole} from "@/lib/roles-server";
import {todayIso} from "@/lib/bd";
import {isIsoDate} from "@/lib/preconstruction";
import {validatePermitPlan,permitNetwork,type PermitActivity,type PermitProtocol} from "@/lib/bd-permit-network";
import type {Json} from "@/lib/database.types";
export async function savePermitPlan(opp:string,input:{jurisdiction:string;source:string;reviewed:string;start:string;target:string;activities:PermitActivity[];protocol:PermitProtocol;note:string;confirm:boolean}){
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 if(!input.confirm||!input.jurisdiction.trim()||!/^https?:\/\/[^\s]+$/i.test(input.source)||!input.note.trim()||!isIsoDate(input.reviewed)||input.reviewed>todayIso())return {error:"Record actual jurisdiction source, review date, and reviewed basis."};
 try{validatePermitPlan(input.activities,input.protocol,todayIso());permitNetwork(input.activities,input.start,input.target||null,false);permitNetwork(input.activities,input.start,input.target||null,true);}
 catch(e){return {error:e instanceof Error?e.message:"Invalid plan."};}
 const db=bdClient(createClient());
 const {error}=await db.from("bd_permit_plan_revisions").insert({opportunity_id:opp,jurisdiction:input.jurisdiction.trim(),jurisdiction_source:input.source,reviewed_on:input.reviewed,start_date:input.start,target_date:input.target||null,activities:input.activities as unknown as Json,protocol:input.protocol as unknown as Json,review_note:input.note.trim()});
 if(error)return {error:error.message};revalidatePath("/bd/opportunities/"+opp+"/schedule");return {saved:true};
}

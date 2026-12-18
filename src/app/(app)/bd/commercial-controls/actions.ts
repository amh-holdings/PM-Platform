"use server";
import {revalidatePath} from "next/cache";
import {createClient} from "@/lib/supabase/server";
import {bdClient} from "@/lib/bd-db";
import {readDbRole} from "@/lib/roles-server";
import {parseAlertRules,vendorKey} from "@/lib/bd-commercial-controls";
import {todayIso} from "@/lib/bd";
import {isIsoDate} from "@/lib/preconstruction";
import type {BdFormState} from "../form-state";
const s=(f:FormData,k:string)=>String(f.get(k)??"").trim();
export async function recordRules(opp:string|null,_prev:BdFormState,f:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 const keys=["min_margin_pct","min_quote_coverage_pct","quote_expiry_days","deadline_lead_days","owner_price_cap"];
 const rules=parseAlertRules(Object.fromEntries(keys.map(k=>[k,s(f,k)])),!!opp);
 const note=s(f,"note");
 if(!rules||!note||f.get("confirm")!=="on")return {error:"Provide valid thresholds, a review note and explicit confirmation."};
 const db=bdClient(createClient());
 if(opp){const x=await db.from("bd_opportunities").select("id").eq("id",opp).maybeSingle();if(!x.data)return {error:"Opportunity not found."};}
 const {error}=await db.from("bd_alert_rule_revisions").insert({...rules,opportunity_id:opp,review_note:note});
 if(error)return {error:error.message};revalidatePath("/bd/commercial-controls");revalidatePath("/bd/opportunities","layout");return {saved:Date.now()};
}
export async function recordVendor(_prev:BdFormState,f:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 const name=s(f,"legal_name"),key=vendorKey(s(f,"vendor_key")||name),status=s(f,"status"),trade=s(f,"trade"),verified_on=s(f,"verified_on"),verification_url=s(f,"verification_url"),website=s(f,"website"),email=s(f,"email"),notes=s(f,"notes");
 const url=(x:string)=>/^https?:\/\/[^\s]+$/i.test(x);
 if(!name||name.length>200||!key||key.length>200||!["reviewed","inactive"].includes(status)||!trade||!isIsoDate(verified_on)||verified_on>todayIso()||!url(verification_url)||(website&&!url(website))||(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))||!notes||f.get("confirm")!=="on")return {error:"Review vendor identity, contact, evidence, actual verification date and notes."};
 const {error}=await bdClient(createClient()).from("bd_vendor_revisions").insert({vendor_key:key,legal_name:name,status,trade,operating_company:s(f,"operating_company")==="AMH"?"AMH":"AHC",qualification_scope:s(f,"qualification_scope")||null,qualification_expires_on:s(f,"qualification_expires_on")||null,verified_on,verification_url,website:website||null,contact_name:s(f,"contact_name")||null,contact_email:email||null,notes});
 if(error)return {error:error.message};revalidatePath("/bd/commercial-controls/vendors");return {saved:Date.now()};
}

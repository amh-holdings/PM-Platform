"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { readDbRole } from "@/lib/roles-server";
import { rfpClient } from "@/lib/rfp-db";
import type { BdFormState } from "../../../../form-state";
const str=(f:FormData,k:string)=>String(f.get(k)??"").trim();
function refresh(id:string){revalidatePath("/bd/opportunities/"+id);revalidatePath("/bd/opportunities/"+id+"/sourcing");revalidatePath("/bd/opportunities/"+id+"/sourcing/pricing-basis");}
export async function recordManifest(id:string,roundId:string,pkg:string,_prev:BdFormState,f:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 if(f.get("confirm")!=="on")return {error:"Confirm this is the exact package actually issued, not a draft."};
 const {error}=await rfpClient(createClient()).rpc("record_bd_package_manifest",{p_opportunity_id:id,p_round_id:roundId,p_package:pkg,p_identifier:str(f,"identifier"),p_issued_on:str(f,"date"),p_evidence_url:str(f,"evidence"),p_document_ids:f.getAll("document").map(String)});
 if(error)return {error:error.message};refresh(id);return {saved:Date.now()};
}
export async function recordDelivery(id:string,manifestId:string,bidderId:string,kind:string,_prev:BdFormState,f:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 if(f.get("confirm")!=="on")return {error:"Confirm the event already occurred and the evidence was reviewed."};
 const {error}=await rfpClient(createClient()).rpc("record_bd_package_delivery",{p_manifest_id:manifestId,p_bidder_id:bidderId,p_kind:kind,p_occurred_on:str(f,"date"),p_evidence_url:str(f,"evidence")});
 if(error)return {error:error.message};refresh(id);return {saved:Date.now()};
}
export async function recordQuoteBasis(id:string,quoteId:string,_prev:BdFormState,f:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 if(f.get("confirm")!=="on")return {error:"Confirm the returned quote explicitly identifies this issue."};
 const {error}=await rfpClient(createClient()).rpc("record_bd_quote_basis",{p_quote_version_id:quoteId,p_manifest_id:str(f,"manifest"),p_evidence_url:str(f,"evidence")});
 if(error)return {error:error.message};refresh(id);return {saved:Date.now()};
}

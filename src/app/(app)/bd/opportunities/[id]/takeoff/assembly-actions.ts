"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { readDbRole } from "@/lib/roles-server";
import { takeoffClient } from "@/lib/takeoff-db";
import { CATALOG } from "@/lib/bid-sheet";
import { validAssembly, type AssemblyKind } from "@/lib/bd-quantity-assemblies";
import type { BdFormState } from "../../../form-state";
const val=(f:FormData,k:string)=>String(f.get(k)??"").trim();
const numeric=(f:FormData,k:string)=>val(f,k)===""?null:Number(val(f,k));
function refresh(id:string){revalidatePath("/bd/opportunities/"+id+"/takeoff");}
export async function saveAssembly(id:string,_prev:BdFormState,f:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 if(f.get("confirm")!=="on")return {error:"Confirm the specification and formula before saving a reusable revision."};
 const name=val(f,"name"),revision=numeric(f,"revision"),code=val(f,"code"),url=val(f,"source"),notes=val(f,"notes"),waste=numeric(f,"waste");
 const def={kind:val(f,"kind") as AssemblyKind,widthFt:numeric(f,"width"),depthIn:numeric(f,"depth"),lengthFt:numeric(f,"length"),wastePct:waste??NaN};
 if(!name||name.length>150||revision===null||!Number.isInteger(revision)||revision<1||revision>2147483647||!CATALOG.some(c=>c.code===code)||!/^https?:\/\/[^\s]+$/i.test(url)||!notes||!validAssembly(def))return {error:"Check revision, code, dimensions, allowance, source and review notes. Leave unused dimensions blank."};
 const db=takeoffClient(createClient());
 const company=await db.rpc("opportunity_operating_company",{p_opportunity:id});
 if(company.error||!company.data)return {error:"Operating company unavailable."};
 const {error}=await db.from("bd_quantity_assemblies").insert({operating_company:company.data,name,revision,kind:def.kind,estimate_code:code,width_ft:def.widthFt,depth_in:def.depthIn,length_ft:def.lengthFt,waste_pct:def.wastePct,specification_url:url,notes});
 if(error)return {error:error.message};refresh(id);return {saved:Date.now()};
}
export async function recordCandidate(id:string,assembly:string,item:string,quantity:number,updated:string,_prev:BdFormState,f:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 if(f.get("confirm")!=="on"||!val(f,"note"))return {error:"Review source dimensions and confirm that this is a candidate, not a carried quantity."};
 const {error}=await takeoffClient(createClient()).rpc("record_bd_quantity_candidate",{p_opp:id,p_assembly:assembly,p_item:item,p_expected:quantity,p_expected_updated_at:updated,p_note:val(f,"note")});
 if(error)return {error:error.message};refresh(id);return {saved:Date.now()};
}

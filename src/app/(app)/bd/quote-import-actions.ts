"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { readDbRole } from "@/lib/roles-server";
import { can,toEffectiveRole } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import { bdClient } from "@/lib/bd-db";
import type { BdFormState } from "./form-state";
export async function importConfirmedQuote(oppId:string,bidderId:string,_prev:BdFormState,fd:FormData):Promise<BdFormState>{
  if(!can(toEffectiveRole(await readDbRole()),"runRfp"))return {error:"Not authorized."};
  if(fd.get("confirm_mapping")!=="on")return {error:"Confirm the line mapping, quantities, exclusions and amount basis."};
  const mapping:Record<string,string>={};
  fd.forEach((v,k)=>{if(k.startsWith("map_")&&typeof v==="string"&&v)mapping[k.slice(4)]=v;});
  const {error}=await bdClient(createClient()).rpc("import_bd_quote",{p_opp_id:oppId,p_bidder_id:bidderId,p_mapping:mapping});
  if(error)return {error:error.message};
  for(const p of ["/bd/quotes","/bd/estimating",`/bd/opportunities/${oppId}`,`/bd/opportunities/${oppId}/quote-import`,`/bd/opportunities/${oppId}/bid-sheet`])revalidatePath(p);
  redirect(`/bd/opportunities/${oppId}/bid-sheet`);
}

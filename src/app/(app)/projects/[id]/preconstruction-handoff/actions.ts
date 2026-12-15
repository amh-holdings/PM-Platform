"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { bdClient } from "@/lib/bd-db";
import { readDbRole } from "@/lib/roles-server";
import type { BdFormState } from "../../../bd/form-state";
export async function applyHandoff(projectId:string,kind:"budget"|"milestones",_prev:BdFormState,fd:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 if(fd.get("confirm")!=="on")return {error:"Confirm the reviewed mapping."};
 const mapping:Record<string,string>={};
 fd.forEach((v,k)=>{if(k.startsWith("map_")&&typeof v==="string"&&v.trim())mapping[k.slice(4)]=v.trim();});
 const db=bdClient(createClient());
 const {error}=kind==="budget"?await db.rpc("apply_bd_handoff_budget",{p_project_id:projectId,p_mapping:mapping}):await db.rpc("apply_bd_handoff_milestones",{p_project_id:projectId,p_mapping:mapping});
 if(error)return {error:error.message};
 for(const p of [`/projects/${projectId}`,`/projects/${projectId}/costs`,`/projects/${projectId}/schedule`,`/projects/${projectId}/preconstruction-handoff`])revalidatePath(p);
 return {saved:Date.now()};
}

"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { bdClient } from "@/lib/bd-db";
import { can, toEffectiveRole } from "@/lib/roles";
import { readDbRole } from "@/lib/roles-server";
import { isIsoDate, isPreconPhase, PRECON_STATUSES } from "@/lib/preconstruction";
import type { BdFormState } from "./form-state";

const value = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
async function allowed() { return can(toEffectiveRole(await readDbRole()),"viewBD"); }
const denied = {error:"You do not have access to preconstruction."};
function refresh(oppId?:string) {
  for(const p of ["/bd","/bd/dashboard","/bd/work","/bd/portfolios","/bd/pipeline",...(oppId ? [`/bd/opportunities/${oppId}`,`/bd/opportunities/${oppId}/work`] : [])]) revalidatePath(p);
}
export async function addPreconTask(oppId:string,_prev:BdFormState,fd:FormData):Promise<BdFormState>{
  if(!await allowed()) return denied;
  const title=value(fd,"title"),phase=value(fd,"phase"),owner=value(fd,"owner_id"),due=value(fd,"due_date");
  if(!title || !owner || !isPreconPhase(phase) || !isIsoDate(due)) return {error:"Enter a deliverable, phase, owner and valid due date."};
  const db=bdClient(createClient());
  const {error}=await db.from("bd_precon_tasks").insert({opportunity_id:oppId,title,phase,owner_id:owner,due_date:due,notes:value(fd,"notes")||null});
  if(error) return {error:error.message};
  refresh(oppId);return {saved:Date.now()};
}
export async function updatePreconTask(oppId:string,taskId:string,_prev:BdFormState,fd:FormData):Promise<BdFormState>{
  if(!await allowed()) return denied;
  const status=value(fd,"status"),owner=value(fd,"owner_id"),due=value(fd,"due_date"),notes=value(fd,"notes");
  if(!(PRECON_STATUSES as readonly string[]).includes(status)||!owner||!isIsoDate(due))return {error:"Enter a valid status, owner and due date."};
  const db=bdClient(createClient());
  const {data:task,error:readError}=await db.from("bd_precon_tasks").select("completed_at").eq("id",taskId).eq("opportunity_id",oppId).single();
  if(readError||!task)return {error:readError?.message??"Task not found."};
  const {data,error}=await db.from("bd_precon_tasks").update({status,owner_id:owner,due_date:due,notes:notes||null,completed_at:status==="done"?(task.completed_at??new Date().toISOString()):null}).eq("id",taskId).eq("opportunity_id",oppId).select("id").single();
  if(error||!data)return {error:error?.message??"Task not found."};
  refresh(oppId);return {saved:Date.now()};
}
export async function createPortfolio(_prev:BdFormState,fd:FormData):Promise<BdFormState>{
  if(!await allowed())return denied;
  const name=value(fd,"name"),company=value(fd,"company_id"),due=value(fd,"due_date");
  if(!name||!company||(due&&!isIsoDate(due)))return {error:"Enter a portfolio name, client and optional valid due date."};
  const {error}=await bdClient(createClient()).from("bd_portfolios").insert({name,company_id:company,due_date:due||null,notes:value(fd,"notes")||null});
  if(error)return {error:error.message};
  refresh();return {saved:Date.now()};
}
export async function assignPortfolio(oppId:string,_prev:BdFormState,fd:FormData):Promise<BdFormState>{
  if(!await allowed())return denied;
  const id=value(fd,"portfolio_id")||null;
  const db=bdClient(createClient());
  const {data,error}=await db.from("bd_opportunities").update({portfolio_id:id}).eq("id",oppId).select("id").single();
  if(error||!data)return {error:error?.message??"Opportunity not found."};
  refresh(oppId);return {saved:Date.now()};
}

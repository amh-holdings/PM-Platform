"use server";

import { revalidatePath } from "next/cache";
import { bdClient } from "@/lib/bd-db";
import { todayIso } from "@/lib/bd";
import {
  ASSIGNMENT_ROLES, DELIVERY_STAGES, DISCIPLINES, ENGINEERING_REVIEWS, SITE_KINDS,
  type DeliverableRevision, type EngineeringAssignment, type EngineeringDiscipline, type EngineeringReview, type SiteRecord,
} from "@/lib/engagement-engineering";
import { isIsoDate } from "@/lib/preconstruction";
import { readDbRole } from "@/lib/roles-server";
import { feeInputCents } from "@/lib/service-fees";
import { createClient } from "@/lib/supabase/server";
import type { BdFormState } from "../../../form-state";

const value = (form:FormData,key:string) => String(form.get(key)??"").trim();
const opt = (form:FormData,key:string) => value(form,key)||null;
const has = (map:object,key:string) => Object.prototype.hasOwnProperty.call(map,key);
const url = (value:string) => value.length<=1000 && /^https?:\/\/\S+$/i.test(value);
const refresh = (id:string) => {revalidatePath("/bd/engagements/"+id+"/engineering");return {saved:Date.now()};};

export async function addEngineeringRecord(id:string,action:"site"|"assignment"|"deliverable",_previous:BdFormState,form:FormData):Promise<BdFormState>{
  if(await readDbRole()!=="phil")return {error:"Not authorized."};
  const db=bdClient(createClient());
  const source=value(form,"source_url"), discipline=value(form,"discipline") as EngineeringDiscipline;
  if(!url(source))return {error:"Link the actual supporting source."};
  if(action==="site"){
    const kind=value(form,"kind"), status=value(form,"status"),reviewed=opt(form,"reviewed_on"),due=opt(form,"due_on");
    if(!has(SITE_KINDS,kind)||!["open","verified","resolved","superseded"].includes(status)
      ||(reviewed&&(!isIsoDate(reviewed)||reviewed>todayIso()))||(due&&!isIsoDate(due))){
      return {error:"Review the record type, status and dates."};
    }
    let budget:number|null=null;
    try{budget=feeInputCents(value(form,"budget"));}catch(error){return {error:error instanceof Error?error.message:"Invalid owner budget."};}
    const {error}=await db.from("engineering_site_records").insert({
      engagement_id:id,kind:kind as SiteRecord["kind"],title:value(form,"title"),revision:value(form,"revision"),
      notes:value(form,"notes"),responsible_party:opt(form,"responsible_party"),jurisdiction:opt(form,"jurisdiction"),
      source_url:source,reviewed_on:reviewed,due_on:due,status:status as SiteRecord["status"],budget_cents:budget,
    });
    if(error)return {error:error.message};
  }else if(action==="assignment"){
    const role=value(form,"reviewer_role"), license=opt(form,"license_source");
    if(!DISCIPLINES.includes(discipline)||!has(ASSIGNMENT_ROLES,role)||(license&&!url(license)))return {error:"Review the assignment and license evidence."};
    const {error}=await db.from("engineering_assignments").insert({
      engagement_id:id,discipline,reviewer_role:role as EngineeringAssignment["reviewer_role"],
      person:value(form,"person"),partner_org:opt(form,"partner_org"),assignment_url:source,
      license_jurisdiction:opt(form,"license_jurisdiction"),license_reference:opt(form,"license_reference"),
      license_verified_on:opt(form,"license_verified_on"),license_expires_on:opt(form,"license_expires_on"),license_source:license,
    });
    if(error)return {error:error.message};
  }else{
    const stage=value(form,"stage"),due=opt(form,"due_on");
    if(!DISCIPLINES.includes(discipline)||!has(DELIVERY_STAGES,stage)||(due&&!isIsoDate(due)))return {error:"Choose a valid delivery stage and discipline."};
    const {error}=await db.from("engineering_deliverable_revisions").insert({
      engagement_id:id,scope_id:opt(form,"scope_id"),discipline,stage:stage as DeliverableRevision["stage"],
      document_code:value(form,"document_code"),title:value(form,"title"),revision:value(form,"revision"),
      author_id:value(form,"author_id"),source_url:source,due_on:due,
    });
    if(error)return {error:error.message};
  }
  return refresh(id);
}

export async function recordEngineeringReview(id:string,revision:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
  if(await readDbRole()!=="phil")return {error:"Not authorized."};
  const db=bdClient(createClient());
  const row=await db.from("engineering_deliverable_revisions").select("id").eq("engagement_id",id).eq("id",revision).maybeSingle();
  const kind=value(form,"kind"), evidence=value(form,"evidence_url"), date=value(form,"reviewed_on");
  if(!row.data||!has(ENGINEERING_REVIEWS,kind)||!url(evidence)||!isIsoDate(date)||date>todayIso()) return {error:"Supply actual review evidence and a valid review date."};
  const {error}=await db.from("engineering_review_evidence").insert({
    revision_id:revision,kind:kind as EngineeringReview["kind"],reviewer_id:value(form,"reviewer_id"),
    evidence_url:evidence,reviewed_on:date,note:value(form,"note"),
  });
  if(error)return {error:error.message};
  return refresh(id);
}

export async function advanceEngineeringRevision(id:string,revision:string,status:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
  if(await readDbRole()!=="phil")return {error:"Not authorized."};
  const db=bdClient(createClient());
  const row=await db.from("engineering_deliverable_revisions").select("id").eq("engagement_id",id).eq("id",revision).maybeSingle();
  if(!row.data||!["working","review","issued"].includes(status))return {error:"Deliverable revision unavailable."};
  const issue=opt(form,"issued_on"),source=opt(form,"issue_evidence");
  if(status==="issued"&&(form.get("confirm_issue")!=="on"||!issue||!isIsoDate(issue)||issue>todayIso()||!source||!url(source))){
    return {error:"Confirm and link the actual issue event."};
  }
  const {error}=await db.rpc("transition_engineering_revision",{p_revision:revision,p_status:status,p_issued_on:issue,p_evidence:source});
  if(error)return {error:error.message};
  return refresh(id);
}

export async function saveEngineeringWorkBasis(id:string,deliverableId:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 const db=bdClient(createClient());const row=await db.from("engineering_deliverable_revisions").select("id").eq("engagement_id",id).eq("id",deliverableId).maybeSingle();
 if(!row.data)return {error:"Drawing revision unavailable."};
 try{
 const quote=feeInputCents(value(form,"quote"));const hours=value(form,"hours");
 const {error}=await db.from("engineering_work_basis").insert({deliverable_id:deliverableId,revision:Number(value(form,"revision")),assignment_id:value(form,"assignment"),planning_hours:hours?Number(hours):null,workdays:Number(value(form,"workdays")),earliest_on:opt(form,"earliest"),predecessor_ids:form.getAll("predecessor").map(String),partner_quote_cents:quote,partner_quote_url:opt(form,"quote_source"),assumptions:value(form,"assumptions"),review_url:value(form,"review_url")});
 if(error)return {error:error.message};revalidatePath(`/bd/engagements/${id}/precon-schedule`);return refresh(id);
 }catch(error){return {error:error instanceof Error?error.message:"Invalid resource basis."};}
}

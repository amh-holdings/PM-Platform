"use server";

import { revalidatePath } from "next/cache";
import { bdClient } from "@/lib/bd-db";
import { readDbRole } from "@/lib/roles-server";
import { createClient } from "@/lib/supabase/server";
import type { OperatingCompany } from "@/lib/service-engagements";
import type { ServicePackage, PackageScope, PackageModulePlan, ScopeWork } from "@/lib/service-packages";
import type { BdFormState } from "../form-state";

const entry = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

export async function createPackage(_previous: BdFormState, form: FormData): Promise<BdFormState> {
  if (await readDbRole() !== "phil") return { error: "Not authorized." };
  const company = entry(form, "company"), audience = entry(form, "audience");
  if (!["AHC","AMH"].includes(company) || !["epc","developer","either"].includes(audience)) {
    return { error: "Choose an operating company and audience." };
  }
  const db=bdClient(createClient());
  const modules=form.getAll("module").map(String),addons=form.getAll("addon").map(String);
  const selected=[...modules,...addons];
  const catalog=await db.from("service_catalog_versions").select("id,name,planning_hours").in("id",selected);
  if(catalog.error||!selected.length)return {error:"Select reviewed service modules."};
  const optionalNumber=(key:string)=>entry(form,key)?Number(entry(form,key)):null;
  const module_plan:PackageModulePlan[]=selected.map(id=>{
    const catalogModule=catalog.data.find(m=>m.id===id);
    return {module_id:id,label:entry(form,"label_"+id)||catalogModule?.name||"",
      planning_hours:optionalNumber("hours_"+id)??catalogModule?.planning_hours??null,due_offset_days:optionalNumber("due_"+id),
      dependency_ids:form.getAll("depends_"+id).map(String)};
  });
  const {error} = await db.from("service_package_versions").insert({
    operating_company: company as OperatingCompany, audience: audience as ServicePackage["audience"],
    name: entry(form,"name"), revision: entry(form,"revision"), scope_note: entry(form,"scope_note"),
    module_ids: modules, optional_module_ids: addons,module_plan,
  });
  if (error) return { error: error.message };
  revalidatePath("/bd/engagements/packages");
  return {saved: Date.now()};
}

export async function reviewPackageScope(id: string, _previous: BdFormState, form: FormData): Promise<BdFormState> {
  if (await readDbRole() !== "phil") return { error: "Not authorized." };
  const purpose = entry(form,"purpose");
  if (!["initial","upgrade","amendment","independent"].includes(purpose)) return {error:"Choose the scope purpose."};
  const {error} = await bdClient(createClient()).from("service_package_scopes").insert({
    engagement_id: id, package_version_id: entry(form,"package"), selected_addons: form.getAll("addon").map(String),
    revision: entry(form,"revision"), purpose: purpose as PackageScope["purpose"], review_source: entry(form,"review_source"),delivery_start:entry(form,"delivery_start")||null,
  });
  if (error) return {error: error.message};
  revalidatePath("/bd/engagements/" + id, "layout");
  return {saved: Date.now()};
}

export async function updateScopeWork(id:string,scope:string,module:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 const db=bdClient(createClient());
 const exists=await db.from("service_package_scopes").select("id").eq("id",scope).eq("engagement_id",id).maybeSingle();
 if(!exists.data)return {error:"Scope unavailable."};
 const status=entry(form,"status") as ScopeWork["status"];
 if(!["planned","working","blocked","verified"].includes(status))return {error:"Choose a work status."};
 const {error}=await db.from("service_scope_work").update({status,responsible_party:entry(form,"responsible_party")||null,
  due_on:entry(form,"due_on")||null,evidence_url:entry(form,"evidence_url")||null,note:entry(form,"note")||null})
  .eq("scope_id",scope).eq("module_id",module).select("module_id").single();
 if(error)return {error:error.message};
 revalidatePath("/bd/engagements/"+id, "layout");
 return {saved:Date.now()};
}

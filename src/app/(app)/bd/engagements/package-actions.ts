"use server";

import { revalidatePath } from "next/cache";
import { bdClient } from "@/lib/bd-db";
import { readDbRole } from "@/lib/roles-server";
import { createClient } from "@/lib/supabase/server";
import type { OperatingCompany } from "@/lib/service-engagements";
import type { ServicePackage, PackageScope } from "@/lib/service-packages";
import type { BdFormState } from "../form-state";

const entry = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

export async function createPackage(_previous: BdFormState, form: FormData): Promise<BdFormState> {
  if (await readDbRole() !== "phil") return { error: "Not authorized." };
  const company = entry(form, "company"), audience = entry(form, "audience");
  if (!["AHC","AMH"].includes(company) || !["epc","developer","either"].includes(audience)) {
    return { error: "Choose an operating company and audience." };
  }
  const {error} = await bdClient(createClient()).from("service_package_versions").insert({
    operating_company: company as OperatingCompany, audience: audience as ServicePackage["audience"],
    name: entry(form,"name"), revision: entry(form,"revision"), scope_note: entry(form,"scope_note"),
    module_ids: form.getAll("module").map(String), optional_module_ids: form.getAll("addon").map(String),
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
    revision: entry(form,"revision"), purpose: purpose as PackageScope["purpose"], review_source: entry(form,"review_source"),
  });
  if (error) return {error: error.message};
  revalidatePath("/bd/engagements/" + id);
  return {saved: Date.now()};
}

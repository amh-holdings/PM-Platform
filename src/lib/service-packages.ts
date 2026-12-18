import type { OperatingCompany } from "./service-engagements";

export type PackageModulePlan={module_id:string;label:string;planning_hours:number|null;due_offset_days:number|null;dependency_ids:string[]};
export type ScopeWork={scope_id:string;module_id:string;label:string;dependency_ids:string[];planning_hours:number|null;
 status:"planned"|"working"|"blocked"|"verified";responsible_party:string|null;due_on:string|null;evidence_url:string|null;
 note:string|null;verified_by:string|null;verified_at:string|null};
export type ServicePackage = {
  id: string;
  operating_company: OperatingCompany;
  name: string;
  revision: string;
  audience: "epc" | "developer" | "either";
  module_ids: string[];
  optional_module_ids: string[];
  scope_note: string;
  module_plan: PackageModulePlan[];
  created_by: string;
  created_at: string;
};

export type PackageScope = {
  id: string;
  engagement_id: string;
  package_version_id: string;
  selected_addons: string[];
  revision: string;
  purpose: "initial" | "upgrade" | "amendment" | "independent";
  review_source: string;
  delivery_start: string|null;
  created_by: string;
  created_at: string;
};

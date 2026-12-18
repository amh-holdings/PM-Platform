import type { OperatingCompany } from "./service-engagements";

export type ServicePackage = {
  id: string;
  operating_company: OperatingCompany;
  name: string;
  revision: string;
  audience: "epc" | "developer" | "either";
  module_ids: string[];
  optional_module_ids: string[];
  scope_note: string;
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
  created_by: string;
  created_at: string;
};

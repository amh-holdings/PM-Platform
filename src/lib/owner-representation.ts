import type { Json } from "./database.types";

export const OVERSIGHT_KINDS = {
  observation:"Field observation",progress:"Progress assessment",schedule:"Owner schedule oversight",
  owner_budget:"Owner budget oversight",contractor_issue:"Contractor issue",rfi_review:"RFI review",
  submittal_review:"Submittal review",change_recommendation:"Change recommendation",escalation:"Escalation",owner_decision:"Recorded owner decision",
};
export const OVERSIGHT_ROLES = {
  representative:"Owner's representative",owner_contact:"Owner decision contact",
  contractor_contact:"Contractor contact",design_contact:"Design contact",
};
export const RESPONSIBILITIES = {owner:"Owner",contractor:"Contractor",designer:"Designer",representative:"Representative"};
export const OVERSIGHT_SOURCES = {schedule:"Schedule task",rfi:"RFI",submittal:"Submittal",change_order:"Change order"};

export type OversightAssignment = {
  id:string;engagement_id:string;name:string;role:keyof typeof OVERSIGHT_ROLES;authority_scope:string;
  source_url:string;starts_on:string;ends_on:string|null;created_by:string;created_at:string;
};
export type OversightRecord = {
  id:string;engagement_id:string;assignment_id:string;kind:keyof typeof OVERSIGHT_KINDS;
  responsibility:keyof typeof RESPONSIBILITIES;observed_on:string;due_on:string|null;
  title:string;internal_note:string;owner_summary:string|null;source_url:string;
  related_kind:keyof typeof OVERSIGHT_SOURCES|null;related_id:string|null;progress_pct:number|null;
  budget_cents:number|null;baseline_on:string|null;forecast_on:string|null;
  status:"draft"|"reviewed";review_source:string|null;reviewed_at:string|null;reviewed_by:string|null;
  created_at:string;created_by:string;
};
export type OversightReport = {
  id:string;engagement_id:string;title:string;period_start:string;period_end:string;report_json:Json;
  review_note:string;reviewed_at:string;reviewed_by:string;
};
export type OwnerReportEntry = {
  kind: keyof typeof OVERSIGHT_KINDS; responsibility:keyof typeof RESPONSIBILITIES;
  date:string;due_on:string|null;summary:string;progress:number|null;baseline_on:string|null;forecast_on:string|null;
};

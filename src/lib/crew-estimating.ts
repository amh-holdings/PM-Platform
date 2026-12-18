import type {OperatingCompany} from "./service-engagements";
export const CREW_CATEGORIES=["clearing","grading","roads","erosion","piles","racking","modules","trenching","conduit","grounding","equipment","terminations","commissioning"] as const;
export type CrewAssembly={
  id:string; operating_company:OperatingCompany; name:string; revision:string; category:typeof CREW_CATEGORIES[number];
  unit:string;production_per_shift:number|null;labor_per_shift_cents:number|null;equipment_per_shift_cents:number|null;
  shift_hours:number|null;wage_basis:string;region:string;composition:string;reviewed:boolean;evidence_url:string|null;
  created_by:string;created_at:string;
};
export type CrewEstimate={
  id:string;opportunity_id:string;line_id:string;crew_version_id:string;revision:string;
  total_quantity:number;self_quantity:number;subcontract_cents:number;subcontract_source:string|null;
  crew_count:number;productivity_factor:number;overtime_per_shift_cents:number;minimum_equipment_days:number;
  material_unit_cents:number;waste_factor:number;mobilization_cents:number;gc_per_workday_cents:number;
  basis:string;source_url:string;crew_days:number;workdays:number;labor_cents:number;equipment_cents:number;
  material_cents:number;direct_cents:number;gc_cents:number;created_by:string;created_at:string;
};
export type CrewReview={estimate_id:string;evidence_url:string;reviewed_by:string;reviewed_at:string};

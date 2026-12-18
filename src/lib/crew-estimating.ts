import {addWorkingDays,makeCalendar,snapForward, type WorkWeek} from "./schedule-calendar";
import type {OperatingCompany} from "./service-engagements";
export const CREW_CATEGORIES=["clearing","grading","roads","erosion","piles","racking","modules","trenching","conduit","grounding","equipment","terminations","commissioning"] as const;
export type CrewLaborRole={role:string;classification:string;workers:number;hourly_cents:number;regular_hours:number;overtime_hours:number;overtime_multiplier:number};
export type CrewEquipment={name:string;units:number;rate_cents:number;basis:"hour"|"shift"};
export type CrewFieldEvidence={id:string;estimate_id:string;event_on:string;produced_quantity:number;crew_shifts:number;human_hours:number;actual_direct_cents:number;
 source_url:string;source_ref:string;conditions:string;review_source:string;created_by:string;created_at:string};
export type CrewAssembly={
  id:string; operating_company:OperatingCompany; name:string; revision:string; category:typeof CREW_CATEGORIES[number];
  unit:string;production_per_shift:number|null;labor_per_shift_cents:number|null;equipment_per_shift_cents:number|null;
  shift_hours:number|null;wage_basis:string;region:string;composition:string;reviewed:boolean;evidence_url:string|null;
  labor_roles:CrewLaborRole[];equipment_items:CrewEquipment[];created_by:string;created_at:string;
};
export type CrewEstimate={
  id:string;opportunity_id:string;line_id:string;crew_version_id:string;revision:string;
  total_quantity:number;self_quantity:number;subcontract_cents:number;subcontract_source:string|null;
  crew_count:number;productivity_factor:number;overtime_per_shift_cents:number;minimum_equipment_days:number;
  material_unit_cents:number;waste_factor:number;mobilization_cents:number;gc_per_workday_cents:number;
  basis:string;source_url:string;crew_days:number;workdays:number;labor_cents:number;equipment_cents:number;
  material_cents:number;direct_cents:number;gc_cents:number;schedule_start:string|null;work_week:WorkWeek;nonworking_dates:string[];recovery_dates:string[];created_by:string;created_at:string;
};
export type CrewReview={estimate_id:string;evidence_url:string;reviewed_by:string;reviewed_at:string};

export function crewCalendarForecast(estimate:CrewEstimate){
 if(!estimate.schedule_start||estimate.workdays>3650)return null;
 const calendar=makeCalendar(estimate.work_week,[
  ...estimate.nonworking_dates.map(date=>({exception_date:date,kind:"nonworking" as const})),
  ...estimate.recovery_dates.map(date=>({exception_date:date,kind:"working" as const})),
 ]);
 const start=snapForward(estimate.schedule_start,calendar);
 return {start,finish:addWorkingDays(start,estimate.workdays,calendar)};
}

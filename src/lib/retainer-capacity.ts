export const ENTITLEMENT_UNITS=["hours","bids","projects"] as const;
export type RetainerEntitlement={
 id:string;fee_revision_id:string;unit:typeof ENTITLEMENT_UNITS[number];monthly_limit:number;starts_month:string;
 agreement_url:string;created_by:string;created_at:string;
};
export type RetainerUsage={
 id:string;entitlement_id:string;engagement_id:string;period_month:string;task:string;assigned_to:string;due_on:string|null;
 planned_units:number|null;actual_units:number|null;plan_id:string|null;traditional_hours:number|null;assisted_hours:number|null;
 actual_human_hours:number|null;completed_on:string|null;rework_rounds:number|null;
 source_url:string;source_ref:string;overage_approval_url:string|null;created_by:string;created_at:string;
};
export function capacityPeriod(entitlement:RetainerEntitlement,usage:RetainerUsage[],period:string){
 const rows=usage.filter(row=>row.entitlement_id===entitlement.id&&row.period_month===period);
 const plans=rows.filter(row=>row.planned_units!==null);
 const amounts=plans.map(plan=>({plan,actual:rows.find(row=>row.plan_id===plan.id)}));
 const usedHundredths=amounts.reduce((sum,{plan,actual})=>sum+Math.round(Number(actual?.actual_units??plan.planned_units)*100),0);
 const used=usedHundredths/100;
 return {plans:amounts,used,remaining:(Math.round(Number(entitlement.monthly_limit)*100)-usedHundredths)/100};
}

export type TeamAvailability={id:string;operating_company:"AHC"|"AMH";period_month:string;person:string;revision:number;available_hours:number;source_url:string;created_by:string;created_at:string};
export type TeamCapacity={person:string;available_hours:number|null;forecast_hours:number|null;recorded_human_hours:number|null;unknown_tasks:number;assignments:number};

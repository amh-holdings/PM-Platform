import {csvCell} from "./portfolio-delivery";
import type {FeeRevision} from "./service-fees";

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

export function clientCapacityCsv(fees:FeeRevision[],entitlements:RetainerEntitlement[],usage:RetainerUsage[],siteNames:Map<string,string>,month:string){
 const header=["Period","Contract revision","Contract status","Unit","Site","Monthly limit","Planned outstanding","Actual recorded","Total used","Remaining"];
 const rows:string[][]=[header];
 const monthNumber=(value:string)=>Number(value.slice(0,4))*12+Number(value.slice(5,7));
 for(const entitlement of entitlements){
  const fee=fees.find(f=>f.id===entitlement.fee_revision_id);
  const elapsed=monthNumber(month)-monthNumber(entitlement.starts_month);
  if(!fee||!["active","superseded"].includes(fee.status)||elapsed<0||elapsed>=fee.term_months)continue;
  const period=capacityPeriod(entitlement,usage.filter(row=>siteNames.has(row.engagement_id)),month+"-01");
  if(fee.status==="superseded"&&!period.plans.length)continue;
  const summary=(plans:typeof period.plans)=>{
   const planned=plans.reduce((sum,{plan,actual})=>sum+(actual?0:Math.round(Number(plan.planned_units)*100)),0);
   const actual=plans.reduce((sum,{actual})=>sum+Math.round(Number(actual?.actual_units??0)*100),0);
   return [(planned/100).toFixed(2),(actual/100).toFixed(2),((planned+actual)/100).toFixed(2)];
  };
  const common=[month,fee.revision,fee.status,entitlement.unit];
  rows.push([...common,"Portfolio total",Number(entitlement.monthly_limit).toFixed(2),...summary(period.plans),period.remaining.toFixed(2)]);
  for(const [id,name] of Array.from(siteNames)){
   const plans=period.plans.filter(({plan})=>plan.engagement_id===id);
   if(plans.length)rows.push([...common,name,"",...summary(plans),""]);
  }
 }
 // Numeric columns are produced by this function, so legitimate negative
 // remaining capacity can stay numeric in spreadsheets. User text is escaped.
 return rows.map((row,rowIndex)=>row.map((cell,column)=>rowIndex>0&&column>=5?`"${cell}"`:csvCell(cell)).join(",")).join("\r\n")+"\r\n";
}

export type RetainerRoleCost={id:string;plan_id:string;phase:"plan"|"actual";role_name:string;traditional_hours:number|null;assisted_hours:number|null;actual_hours:number|null;rate_cents:number;rate_source:string;evidence_url:string;source_ref:string;posted_on:string|null;ledger_id:string|null;created_at:string;created_by:string};
export function roleCostTotal(rows:RetainerRoleCost[]){
 const total=(hours:"traditional_hours"|"assisted_hours"|"actual_hours")=>rows.reduce((sum,row)=>sum+Math.round(Number(row[hours]??0)*Number(row.rate_cents)),0);
 return {traditionalCents:total("traditional_hours"),assistedCents:total("assisted_hours"),actualCents:total("actual_hours"),actualHours:rows.reduce((sum,row)=>sum+Number(row.actual_hours??0),0)};
}

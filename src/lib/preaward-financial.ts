import {monthsBetween,shiftByDaysToMonth} from "./cashflow";
export const COST_TYPES=["subcontract","equipment","self_perform","general_conditions","other"] as const;
export type PreawardLine={
 label:string;period_month:string;owner_cents:number;cost_cents:number;cost_terms_days:number;
 cost_retainage_pct:number;owner_billing_kind?:"progress"|"deposit";cost_kind:typeof COST_TYPES[number];source_url:string;
};
export type PreawardFinance={
 id:string;engagement_id:string;revision:string;perspective:"epc"|"developer";owner_budget_cents:number;
 proposal_source_id:string|null;schedule_version_id?:string|null;owner_terms_days:number;owner_retainage_pct:number;retainage_release_month:string;inputs:PreawardLine[];
 schedule_source:string;budget_source:string;review_source:string;created_at:string;created_by:string;
};
export type CashEvent={id:string;financial_version_id:string;line_number:number;payment_kind:"owner_progress"|"owner_retainage"|"payout"|"payout_retainage";
 event_on:string;amount_cents:number;source_url:string;source_ref:string;created_by:string;created_at:string};
export type PreawardSnapshot={
 perspective:"epc"|"developer";owner_budget_cents:number;owner_sov:Pick<PreawardLine,"label"|"period_month"|"owner_cents">[];
 pending_milestones:number;pending_drawings:number;pending_permits:number;pending_utility:number;open_risks:number;proposal_ready:boolean;
 readiness:"reviewed_package"|"blocked";
 pending_procurement?:number;procurement?:Array<{package:string;title:string;status:string;needed_on:string|null;lead_workdays:number}>;developer_review_current?:boolean;developer_bid_review?:{revision:string;comparison_basis:string;rationale:string;scope_gaps:string;bids:import("./precon-sourcing").DeveloperBidRow[]};
 feasibility_ready?:boolean;feasibility_revision?:string|null;feasibility_decision?:string|null;
 schedule_ready?:boolean;schedule_revision?:string; schedule?:Array<{label:string;phase:string;start:string;finish:string;critical:boolean}>;
 scope_status?:Array<{label:string;status:string;due_on:string|null}>;
 package_work?:Array<{label:string;status:string;due_on:string|null}>;
 drawings?:Array<{code:string;title:string;revision:string;stage:string;status:string}>;
 permits?:Array<{identifier:string;title:string;status:string;target_on:string|null}>;
 utility?:Array<{utility:string;application:string;status:string;pending_required:number}>;
};
export type PreawardHandoff={
 id:string;engagement_id:string;financial_version_id:string;revision:string;recipient:string;
 scope_review_url:string;drawing_review_url:string;procurement_review_url:string;risk_review_url:string;
 client_summary:string;snapshot:PreawardSnapshot;created_by:string;created_at:string;
};
const held=(cents:number,pct:number)=>Number((BigInt(cents)*BigInt(Math.round(pct*100))+BigInt(5000))/BigInt(10000));
export function preawardCashflow(finance:PreawardFinance,events:CashEvent[]=[]){
 const monthly=new Map<string,{owner:number;cost:number;actualOwner:number;actualCost:number;remainingOwner:number;remainingCost:number}>();
 function add(month:string,key:"owner"|"cost"|"actualOwner"|"actualCost"|"remainingOwner"|"remainingCost",cents:number){
  const bucket=monthly.get(month)??{owner:0,cost:0,actualOwner:0,actualCost:0,remainingOwner:0,remainingCost:0};
  bucket[key]+=cents;
  monthly.set(month,bucket);
 }
 function payment(lineNumber:number,kind:CashEvent["payment_kind"],month:string,cents:number){
  const owner=kind.startsWith("owner_"),actual=events.filter(e=>e.line_number===lineNumber&&e.payment_kind===kind);
  add(month,owner?"owner":"cost",cents);
  actual.forEach(e=>add(e.event_on.slice(0,7)+"-01",owner?"actualOwner":"actualCost",Number(e.amount_cents)));
  const actualTotal=actual.reduce((sum,e)=>sum+Number(e.amount_cents),0);
  add(month,owner?"remainingOwner":"remainingCost",Math.max(0,cents-actualTotal));
 }
 finance.inputs.forEach((line,index)=>{
  const owner=Number(line.owner_cents),cost=Number(line.cost_cents);
  const deposit=line.owner_billing_kind==="deposit";
  const ownerHeld=deposit?0:held(owner,Number(finance.owner_retainage_pct)),costHeld=held(cost,Number(line.cost_retainage_pct));
  payment(index+1,"owner_progress",deposit?line.period_month:shiftByDaysToMonth(line.period_month,finance.owner_terms_days),owner-ownerHeld);
  payment(index+1,"payout",shiftByDaysToMonth(line.period_month,line.cost_terms_days),cost-costHeld);
  payment(index+1,"owner_retainage",finance.retainage_release_month,ownerHeld);
  payment(index+1,"payout_retainage",finance.retainage_release_month,costHeld);
 });
 const keys=Array.from(monthly.keys()).sort();
 let balance=0,peakNegative=0,effectiveBalance=0,effectivePeakNegative=0;
 const rows=monthsBetween(keys[0]??"",keys.at(-1)??"").map(month=>{
  const amount=monthly.get(month)??{owner:0,cost:0,actualOwner:0,actualCost:0,remainingOwner:0,remainingCost:0};
  balance+=amount.owner-amount.cost;peakNegative=Math.max(peakNegative,-balance);
  effectiveBalance+=amount.actualOwner+amount.remainingOwner-amount.actualCost-amount.remainingCost;
  effectivePeakNegative=Math.max(effectivePeakNegative,-effectiveBalance);
  return {month,...amount,balance,effectiveBalance};
 });
 return {rows,peakNegative,endingBalance:balance,effectivePeakNegative,effectiveEndingBalance:effectiveBalance,
  ownerCents:rows.reduce((total,row)=>total+row.owner,0),costCents:rows.reduce((total,row)=>total+row.cost,0),
  actualOwnerCents:rows.reduce((total,row)=>total+row.actualOwner,0),actualCostCents:rows.reduce((total,row)=>total+row.actualCost,0)};
}

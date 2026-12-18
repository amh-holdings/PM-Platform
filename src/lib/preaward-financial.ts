import {monthsBetween,shiftByDaysToMonth} from "./cashflow";
export const COST_TYPES=["subcontract","equipment","self_perform","general_conditions","other"] as const;
export type PreawardLine={
 label:string;period_month:string;owner_cents:number;cost_cents:number;cost_terms_days:number;
 cost_retainage_pct:number;cost_kind:typeof COST_TYPES[number];source_url:string;
};
export type PreawardFinance={
 id:string;engagement_id:string;revision:string;perspective:"epc"|"developer";owner_budget_cents:number;
 owner_terms_days:number;owner_retainage_pct:number;retainage_release_month:string;inputs:PreawardLine[];
 schedule_source:string;budget_source:string;review_source:string;created_at:string;created_by:string;
};
export type PreawardSnapshot={
 perspective:"epc"|"developer";owner_budget_cents:number;owner_sov:Pick<PreawardLine,"label"|"period_month"|"owner_cents">[];
 pending_milestones:number;pending_drawings:number;pending_permits:number;pending_utility:number;open_risks:number;proposal_ready:boolean;
 readiness:"reviewed_package"|"blocked";
};
export type PreawardHandoff={
 id:string;engagement_id:string;financial_version_id:string;revision:string;recipient:string;
 scope_review_url:string;drawing_review_url:string;procurement_review_url:string;risk_review_url:string;
 client_summary:string;snapshot:PreawardSnapshot;created_by:string;created_at:string;
};
const held=(cents:number,pct:number)=>Number((BigInt(cents)*BigInt(Math.round(pct*100))+BigInt(5000))/BigInt(10000));
export function preawardCashflow(finance:PreawardFinance){
 const monthly=new Map<string,{owner:number;cost:number}>();
 function add(month:string,owner:number,cost:number){
  const bucket=monthly.get(month)??{owner:0,cost:0};
  monthly.set(month,{owner:bucket.owner+owner,cost:bucket.cost+cost});
 }
 for(const line of finance.inputs){
  const owner=Number(line.owner_cents),cost=Number(line.cost_cents);
  const ownerHeld=held(owner,Number(finance.owner_retainage_pct)),costHeld=held(cost,Number(line.cost_retainage_pct));
  add(shiftByDaysToMonth(line.period_month,finance.owner_terms_days),owner-ownerHeld,0);
  add(shiftByDaysToMonth(line.period_month,line.cost_terms_days),0,cost-costHeld);
  add(finance.retainage_release_month,ownerHeld,costHeld);
 }
 const keys=Array.from(monthly.keys()).sort();
 let balance=0,peakNegative=0;
 const rows=monthsBetween(keys[0]??"",keys.at(-1)??"").map(month=>{
  const amount=monthly.get(month)??{owner:0,cost:0};
  balance+=amount.owner-amount.cost;
  peakNegative=Math.max(peakNegative,-balance);
  return {month,...amount,balance};
 });
 return {rows,peakNegative,endingBalance:balance,ownerCents:rows.reduce((total,row)=>total+row.owner,0),costCents:rows.reduce((total,row)=>total+row.cost,0)};
}

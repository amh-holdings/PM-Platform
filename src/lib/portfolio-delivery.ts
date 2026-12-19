import type { EngagementType, ServiceCode } from "./service-engagements";
import { ENGAGEMENT_TYPES, SERVICE_LABELS } from "./service-engagements";

export type PortfolioDeliverySite = {
  id:string; name:string; stage:string; project_id:string|null; engagement_id:string|null;
  engagement_type:EngagementType; services:ServiceCode[];
  fee_cents:string|null;budget_cents:string|null;actual_cents:string|null;approved_pending:number;
  owner_budget_cents:string|null;contract_cents:string|null;epc_estimate_cents:string|null;epc_actual_cents:string|null;
  deliverable_count:number;deliverable_issued:number;permit_count:number;permit_ready:number;permit_approved:number;permit_revisions:number;
  milestone_count:number;milestone_complete:number;next_milestone:string|null;delayed_milestones:number;
  work_count:number;verified_work:number;blocked_work:number;scope_verified:boolean;open_risks:number;open_issues:number;
};

export type PortfolioContractorReview = {
  id:string;portfolio_id:string;opportunity_id:string;contractor:string;scope:string;
  decision:"recommended"|"alternate"|"declined";comparison_cents:number|null;decision_basis:string;
  source_url:string;reviewed_on:string;created_by:string;created_at:string;
};

export const PORTFOLIO_FINANCIALS = {
  fee_cents:"Active professional fees",
  budget_cents:"Professional delivery budget",
  actual_cents:"Professional actual costs",
  owner_budget_cents:"Verified owner construction budgets",
  contract_cents:"Executed construction contracts",
  epc_estimate_cents:"Internal EPC buy-side budgets",
  epc_actual_cents:"Internal EPC actual costs",
} as const;

export function portfolioFinancialTotals(sites: PortfolioDeliverySite[]) {
  return Object.fromEntries(Object.keys(PORTFOLIO_FINANCIALS).map(raw => {
    const key = raw as keyof typeof PORTFOLIO_FINANCIALS;
    const amounts = sites.flatMap(site => site[key] === null ? [] : [BigInt(site[key]!)]);
    return [key, { recorded: amounts.length, cents: amounts.reduce((sum,cents)=>sum+cents,BigInt(0)) }];
  })) as Record<keyof typeof PORTFOLIO_FINANCIALS,{recorded:number;cents:bigint}>;
}

export function exactPortfolioDollars(value:string|bigint|null) {
  if(value===null)return "Unreported";
  const cents=typeof value==="bigint"?value:BigInt(value);
  const magnitude=cents<BigInt(0)?-cents:cents;
  return (cents<BigInt(0)?"-":"")+"$"+(magnitude/BigInt(100)).toLocaleString("en-US")+"."+
    String(magnitude%BigInt(100)).padStart(2,"0");
}

export function clientPortfolioRows(sites: PortfolioDeliverySite[]) {
  return sites.map(site=>({
    site:site.name,
    engagement:ENGAGEMENT_TYPES[site.engagement_type].label,
    contractedServices:site.scope_verified?site.services.map(service=>SERVICE_LABELS[service]).join(" / "):"Pending scope verification",
    engagementMilestones:site.work_count?site.verified_work+" of "+site.work_count:"Unreported",
    engineeringDeliverables:site.deliverable_count?site.deliverable_issued+" of "+site.deliverable_count:"Unreported",
    scheduleMilestones:site.milestone_count?site.milestone_complete+" of "+site.milestone_count:"Unreported",
    forecastMilestone:site.next_milestone??"Unreported",
    permitsApproved:site.permit_count?site.permit_approved+" of "+site.permit_count:"Unreported",
  }));
}

export const csvCell=(s:string)=>{
  const safe=/^[\t\r\n ]*[=+@-]|^[\t\r\n]/.test(s)?"'"+s:s;
  return '"'+safe.replaceAll('"','""')+'"';
};

export function clientPortfolioCsv(sites:PortfolioDeliverySite[]) {
  const head=["Site","Engagement","Contracted services","Engagement milestones verified","Engineering deliverables issued",
    "Construction milestones complete","Forecast milestone","Permits approved"];
  return [head,...clientPortfolioRows(sites).map(row=>Object.values(row))]
    .map(row=>row.map(csvCell).join(",")).join("\r\n")+"\r\n";
}

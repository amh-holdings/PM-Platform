import type { OperatingCompany, ServiceCode } from "./service-engagements";

export const FEE_PURPOSES = {
  base: "Base fee",
  free_screen: "Free feasibility draft",
  amendment: "Base fee revision",
  additional_scope: "Additional service",
  additional_comments: "Additional comment response",
};
export const FEE_MODES = { fixed: "Fixed fee", retainer: "Portfolio retainer" };
export const COST_KINDS = { labor: "Internal labor", partner: "Partner or subcontractor", other: "Other delivery cost", overhead:"Overhead" };

export type CatalogVersion = {
  id: string; operating_company: OperatingCompany; service_code: ServiceCode;
  name: string; revision: string; scope: string; inclusions: string; exclusions: string; deliverables: string;
  planning_hours: number | null; evidence_url: string; created_at: string; created_by: string;
};
export type FeeRevision = {
  id: string; engagement_id: string; scope_id:string|null; catalog_version_id: string; portfolio_id: string | null; revision: string;
  purpose: keyof typeof FEE_PURPOSES; mode: keyof typeof FEE_MODES; term_months: number;
  base_fee_cents: number; jurisdiction_cents: number; complexity_cents: number; hours: number | null;
  labor_rate_cents: number | null; partner_cents: number | null; other_cost_cents: number | null; overhead_cents:number|null;
  fee_cents: number; budget_cents: number | null; status: "draft" | "approved" | "active" | "superseded";
  basis: string; evidence_url: string; created_at: string; created_by: string;
};
export type ServiceCost = {
  id: string; engagement_id: string; scope_id:string|null; kind: keyof typeof COST_KINDS; posted_on: string; cents: number;
  description: string; source_url: string; source_ref: string; created_by: string; created_at: string;
};
export type CommentRound = {
  id: string; engagement_id: string; scope_id:string|null; round_number: number; fee_revision_id: string | null;
  source_url: string; created_by: string; created_at: string;
};
export type ServiceFeeEvent = {
  id: string; revision_id: string; event: string; note: string; signed_proposal_url: string | null;
  deposit_url: string | null; amanda_approval_url: string | null; existing_terms_url: string | null; actor_id: string; created_at: string;
};

export function feeInputCents(value: string, signed = false): number | null {
  if (!value.trim()) return null;
  const match = /^(-?)(\d{1,9})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match || (!signed && match[1])) throw new Error("Use dollar amounts with up to two decimal places.");
  return (match[1] ? -1 : 1) * (Number(match[2]) * 100 + Number((match[3] ?? "").padEnd(2, "0")));
}

export function serviceProfitability(revisions: FeeRevision[], costs: ServiceCost[]) {
  const active = revisions.filter(revision => revision.status === "active");
  const fee = active.reduce((sum, revision) => sum + Number(revision.fee_cents), 0);
  const budget = active.reduce((sum, revision) => sum + Number(revision.budget_cents)+Number(revision.overhead_cents??0), 0);
  const actual = costs.reduce((sum, cost) => sum + Number(cost.cents), 0);
  return { fee, budget, actual, actualProfit: fee - actual, budgetRemaining: budget - actual };
}

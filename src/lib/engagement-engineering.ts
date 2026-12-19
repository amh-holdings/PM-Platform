export const SITE_KINDS = {
  intake: "Site intake", constraint: "Site constraint", source_document: "Source document",
  survey: "Survey requirement", geotechnical: "Geotechnical requirement", environmental: "Environmental requirement",
  interconnection: "Interconnection requirement", layout: "Preliminary layout", owner_budget: "Preliminary owner budget",
  criteria: "Design criteria memorandum", milestone: "Engineering milestone", issue: "Engineering issue",
};
export const DISCIPLINES = ["civil","electrical","structural","geotechnical","environmental","survey","production","other"] as const;
export const ASSIGNMENT_ROLES = {
  lead:"Discipline lead", partner:"Engineering partner", eor:"Engineer of record", field:"Field reviewer", qa:"Final QA reviewer",
};
export const DELIVERY_STAGES = { concept:"Concept", layout:"Layout", ten:"10% design", thirty:"30% design", sixty:"60% review", ninety:"90% design", final:"Final engineered set", ifc:"IFC", as_built:"As-built", production:"Production support" };
export const ENGINEERING_REVIEWS = {
  criteria:"EOR design criteria approval", eor_sixty:"EOR 60% review", constructability:"Independent constructability review", qa:"Final engineering QA",
};
export type EngineeringDiscipline = typeof DISCIPLINES[number];
export type SiteRecord = {
  id:string; engagement_id:string; kind:keyof typeof SITE_KINDS; title:string; revision:string; notes:string;
  responsible_party:string|null; jurisdiction:string|null; source_url:string; reviewed_on:string|null; due_on:string|null;
  status:"open"|"verified"|"resolved"|"superseded"; budget_cents:number|null; created_at:string;created_by:string;
};
export type EngineeringAssignment = {
  id:string;engagement_id:string;discipline:EngineeringDiscipline;reviewer_role:keyof typeof ASSIGNMENT_ROLES;person:string;
  partner_org:string|null;assignment_url:string;license_jurisdiction:string|null;license_reference:string|null;
  license_expires_on:string|null;license_verified_on:string|null;license_source:string|null;created_at:string;created_by:string;
};
export type DeliverableRevision = {
  id:string;engagement_id:string;scope_id:string|null;document_code:string;title:string;revision:string;discipline:EngineeringDiscipline;
  stage:keyof typeof DELIVERY_STAGES;author_id:string;source_url:string;due_on:string|null;
  status:"draft"|"working"|"review"|"issued"|"superseded";issued_on:string|null;issue_evidence:string|null;created_at:string;created_by:string;
};
export type EngineeringReview = {
  id:string;revision_id:string;kind:keyof typeof ENGINEERING_REVIEWS;reviewer_id:string;evidence_url:string;
  reviewed_on:string;note:string;created_at:string;created_by:string;
};

export type EngineeringWorkBasis={id:string;deliverable_id:string;revision:number;assignment_id:string;planning_hours:number|null;workdays:number;earliest_on:string|null;predecessor_ids:string[];partner_quote_cents:number|null;partner_quote_url:string|null;assumptions:string;review_url:string;created_at:string;created_by:string};

/**
 * Type overlay for migration 0074 (business development tables).
 *
 * Same idea as database.types.co.ts: migrations are applied by hand, so the
 * generated types lag. Once 0074 is applied and `npm run db:types` has run,
 * this overlay can go and bdClient() call sites become plain clients.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/database.types";

type Pub = Database["public"];
type T = Pub["Tables"];
type Optional<E> = { [K in keyof E]?: E[K] };

export type BdCompany = {
  id: string;
  name: string;
  company_type: string;
  state: string | null;
  website: string | null;
  owner_id: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  // 0078: account tracking
  relationship_stage: string;
  tier: string;
  // 0079: the owner, who may have no login
  bd_owner_id: string | null;
  next_step: string | null;
  next_touch_date: string | null;
};

/** A BD owner (0079). Email is optional; when set, it links the name to a login. */
export type BdOwner = {
  id: string;
  name: string;
  email: string | null;
  created_at: string;
  updated_at: string;
  // 0101: weekly goals; null or absent (before 0101) means the default
  weekly_touch_goal?: number | null;
  weekly_meeting_goal?: number | null;
  weekly_qual_goal?: number | null;
};

export function ownerLabel(ownerId: string | null, ownerName: Map<string, string>): string {
  return (ownerId && ownerName.get(ownerId)) || "-";
}

export type BdContact = {
  id: string;
  company_id: string;
  name: string;
  title: string | null;
  email: string | null;
  phone: string | null;
  is_decision_maker: boolean;
  notes: string | null;
  // 0080
  status: string;
  created_at: string;
};

export type BdOpportunity = {
  id: string;
  company_id: string;
  contact_id: string | null;
  name: string;
  state: string | null;
  county: string | null;
  size_mw_dc: number | null;
  size_mwh: number | null;
  stage: string;
  owner_id: string | null;
  bd_owner_id: string | null;
  source: string | null;
  est_value: number | null;
  probability_pct: number | null;
  bid_due_date: string | null;
  expected_decision_date: string | null;
  next_follow_up_date: string | null;
  outcome_date: string | null;
  loss_reason: string | null;
  winner: string | null;
  winning_price: number | null;
  outcome_notes: string | null;
  project_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  // 0104: the job's own next step. Absent before 0104 is applied.
  next_step?: string | null;
  portfolio_id?: string | null;
};

/**
 * True when a write failed only because 0104 (bd_opportunities.next_step) is
 * not applied yet. Callers retry without the column so the rest still saves.
 */
export function missingNextStepColumn(message: string | null | undefined): boolean {
  return !!message && message.includes("next_step");
}

export type BdPortfolio = {
  id: string;
  company_id: string;
  name: string;
  due_date: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type BdPreconTask = {
  id: string;
  opportunity_id: string;
  phase: string;
  title: string;
  owner_id: string | null;
  due_date: string;
  status: string;
  notes: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type BdMasterHistoryImport={id:string;filename:string;sha256:string;source_sheets:import("@/lib/database.types").Json;report:import("@/lib/database.types").Json;imported_by:string;imported_at:string};
export type BdReferenceRate = {
 id:string; state:string; line_code:string; scope:string; firm:string; source_project:string;
 bid_date:string; scale_basis:string; scale_quantity:number; amount:number; wage_basis:string;
 source_url:string; source_ref:string; in_stats:boolean; notes:string|null; created_at:string; created_by:string|null;
 master_archive_id?: string | null;
 master_bid_row?: number | null;
 mapping_evidence?: import("@/lib/database.types").Json;
};
export type BdProjectHandoff = {
  project_id:string; opportunity_id:string; awarded_bid_id:string|null; proposal_draft_id:string|null;
  package:import("@/lib/database.types").Json; budget_applied_at:string|null; milestones_applied_at:string|null; created_at:string;
};
export type BdPermitPlanRevision={id:string;opportunity_id:string;jurisdiction:string;jurisdiction_source:string;reviewed_on:string;start_date:string;target_date:string|null;activities:import("@/lib/database.types").Json;protocol:import("@/lib/database.types").Json;review_note:string;created_by:string;created_at:string};
export type BdAlertRuleRevision=import("@/lib/bd-commercial-controls").AlertRules&{id:string;opportunity_id:string|null;review_note:string;created_by:string;created_at:string};
export type BdVendorRevision={id:string;operating_company:"AHC"|"AMH";qualification_scope:string|null;qualification_expires_on:string|null;vendor_key:string;legal_name:string;status:string;trade:string;contact_name:string|null;contact_email:string|null;website:string|null;verification_url:string;verified_on:string;notes:string;created_by:string;created_at:string};
export type BdPreconRecord = {
  id:string; opportunity_id:string; kind:string; title:string; status:string;
  owner_id:string|null; due_date:string|null; actual_date:string|null; reference:string|null;
  revision:string|null; source_url:string|null; notes:string|null; response:string|null;
  likelihood:number|null; impact:number|null; allowance:number|null; created_at:string; updated_at:string;
};

export type BdQuoteImport = {
  id: string; sheet_id: string; source_rfp_bidder_id: string;
  source_confirmed_at: string; source_snapshot: import("@/lib/database.types").Json;
  imported_by: string; imported_at: string;
};
export type BdProposalDraft = {
  id: string; opportunity_id: string; status: string; revision_type: string;
  price: number; margin_pct: number | null; equipment_basis: string;
  expected_decision_date: string | null; exclusions: string | null;
  snapshot: import("@/lib/database.types").Json; breakdown: import("@/lib/database.types").Json;
  proposal_url: string | null; created_by: string; created_at: string;
  approved_by: string | null; approved_at: string | null; submitted_on: string | null; submitted_bid_id: string | null;
};

export type BdBid = {
  id: string;
  opportunity_id: string;
  revision_type: string;
  submitted_on: string;
  price: number;
  margin_pct: number | null;
  equipment_basis: string;
  exclusions: string | null;
  proposal_url: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
};

export type BdActivity = {
  id: string;
  company_id: string;
  opportunity_id: string | null;
  contact_id: string | null;
  activity_type: string;
  occurred_on: string;
  notes: string | null;
  logged_by: string | null;
  created_at: string;
};

/** Every client and bid stage change, written by trigger (0080). */
export type BdStageChange = {
  id: string;
  company_id: string;
  opportunity_id: string | null;
  from_stage: string;
  to_stage: string;
  changed_by: string | null;
  changed_at: string;
};

/** One priced line of a bid form, sorted into a category (0081). */
export type BdCostLine = {
  id: string;
  bid_id: string;
  category: string;
  label: string;
  amount: number;
  source_file: string;
  source_row: number;
  created_at: string;
};

type Table<Row, Required extends keyof Row> = {
  Row: Row;
  Insert: Omit<Optional<Row>, Required> & Pick<Row, Required>;
  Update: Optional<Row>;
  Relationships: [];
};

export type DatabaseWithBd = Omit<Database, "public"> & {
  public: Omit<Pub, "Tables" | "Functions"> & {
    Functions: Pub["Functions"] & {
      save_rapid_contract_review: { Args: { p_engagement:string; p_revision:string; p_source:string; p_manifest:import("@/lib/database.types").Json; p_price:number|null; p_terms:number|null; p_retainage:number|null; p_scope:import("@/lib/database.types").Json; p_sov:import("@/lib/database.types").Json; p_note:string; p_apply_terms:boolean; p_apply_sov:boolean; p_create_scope:boolean; p_release?:string|null }; Returns:string };
      connect_rapid_opportunity: { Args: {p_engagement:string;p_company:string;p_state:string|null;p_follow_up:string}; Returns:string };
      publish_rapid_project_schedule: { Args: {p_engagement:string;p_schedule:string;p_link_sov?:boolean}; Returns:number };
      service_team_capacity_snapshot:{Args:{p_company:string;p_period:string};Returns:import("@/lib/retainer-capacity").TeamCapacity[]};
      opportunity_operating_company:{Args:{p_opportunity:string};Returns:"AHC"|"AMH"};
      apply_requirement_template:{Args:{p_template:string;p_permit:string};Returns:string};
      stage_rate_review:{Args:{p_company:string;p_filename:string;p_sha:string;p_source:string;p_report:import("@/lib/database.types").Json;p_rows:import("@/lib/database.types").Json};Returns:string};
      approve_rate_review:{Args:{p_row:string;p_source:string;p_applicability:string;p_expiry:string};Returns:string};
      apply_utility_forecast: { Args:{p_event:string};Returns:string };
      select_reviewed_crew_carry: { Args:{p_estimate:string};Returns:string };
      publish_crew_estimate: { Args: {p_estimate:string}; Returns:string };
      reference_rates_for_opportunity: { Args: {p_opportunity:string;p_state:string;p_from:string;p_to:string}; Returns:BdReferenceRate[] };
      precon_quote_eligible: {Args:{p_quote:string;p_engagement:string};Returns:boolean};
      precon_schedule_sources: { Args:{p_engagement:string}; Returns:import("@/lib/precon-schedule").ScheduleSource[] };
      transfer_bd_project_with_handoff: { Args: { p_opp_id:string; p_name:string; p_client:string|null; p_contract:number|null; p_mw:number|null; p_zip:string|null; p_ntp:string|null; p_cod:string|null; p_bid_id:string|null }; Returns:string };
      bd_handoff_budget_rows: { Args: { p_rollup:import("@/lib/database.types").Json }; Returns:{key:string;label:string;category:string;amount:number}[] };
      apply_bd_handoff_budget: { Args:{p_project_id:string;p_mapping:import("@/lib/database.types").Json}; Returns:number };
      apply_bd_handoff_milestones: { Args:{p_project_id:string;p_mapping:import("@/lib/database.types").Json}; Returns:number };
      create_bd_procurement_handoff_draft: {
        Args: { p_project: string; p_bidder: string; p_source: string; p_note: string };
        Returns: string;
      };
      review_owner_oversight_record: {Args:{p_record:string;p_review_source:string};Returns:string};
      freeze_owner_oversight_report: {
        Args:{p_engagement:string;p_title:string;p_start:string;p_end:string;p_note:string};Returns:string;
      };
      portfolio_delivery_snapshot: {Args:{p_portfolio:string;p_company:string};Returns:import("@/lib/database.types").Json};
      transition_service_permit: {
        Args: {p_permit:string;p_status:string;p_on:string;p_ref:string;p_note:string;p_source:string;p_application:string|null};Returns:string;
      };
      transition_engineering_revision: {
        Args: {p_revision:string;p_status:string;p_issued_on:string|null;p_evidence:string|null}; Returns:string;
      };
      transition_service_fee: {
        Args: {p_revision:string;p_action:string;p_note:string;p_signed:string|null;p_deposit:string|null;p_amanda:string|null;p_existing_terms:string|null};
        Returns: string;
      };
      bd_scenario_basis: {
        Args: { p_opportunity: string };
        Returns: import("@/lib/database.types").Json;
      };
      apply_bd_reviewed_scenario: {
        Args: {
          p_opportunity: string; p_request: string; p_fingerprint: string;
          p_margin: number; p_contingency: number; p_weeks: number; p_escalation: number;
          p_note: string; p_schedule_source: string | null; p_escalation_source: string | null;
        };
        Returns: string;
      };
      import_bd_quote: { Args: { p_opp_id: string; p_bidder_id: string; p_mapping: import("@/lib/database.types").Json }; Returns: string };
      transition_bd_proposal: { Args: { p_draft_id: string; p_action: string; p_submitted_on?: string | null; p_proposal_url?: string | null }; Returns: string };
      transfer_bd_project: { Args: { p_opp_id: string; p_name: string; p_client: string | null; p_contract: number | null; p_mw: number | null; p_zip: string | null; p_ntp: string | null; p_cod: string | null }; Returns: string };
    };
    Tables: T & {
      project_submittals: Table<{id:string;project_id:string;submittal_no:number;subject:string|null;submitted_on:string},
        "project_id"|"submittal_no"|"submitted_on">;
      owner_rep_assignments: Table<import("@/lib/owner-representation").OversightAssignment,
        "engagement_id"|"name"|"role"|"authority_scope"|"source_url"|"starts_on">;
      owner_rep_records: Table<import("@/lib/owner-representation").OversightRecord,
        "engagement_id"|"assignment_id"|"kind"|"responsibility"|"observed_on"|"title"|"internal_note"|"source_url">;
      owner_rep_reports: Table<import("@/lib/owner-representation").OversightReport,
        "engagement_id"|"title"|"period_start"|"period_end"|"report_json"|"review_note"|"reviewed_by">;
      portfolio_contractor_reviews: Table<import("@/lib/portfolio-delivery").PortfolioContractorReview,
        "portfolio_id"|"opportunity_id"|"contractor"|"scope"|"decision"|"decision_basis"|"source_url"|"reviewed_on">;
      service_permits: Table<import("@/lib/service-permits").ServicePermit,
        "engagement_id"|"identifier"|"title"|"jurisdiction"|"research_url"|"verified_on"|"requirements"|"submission_owner"|"start_on"|"review_days">;
      service_permit_dependencies: Table<import("@/lib/service-permits").PermitDependency,"permit_id"|"predecessor_id">;
      service_permit_checklist: Table<import("@/lib/service-permits").PermitChecklist,"permit_id"|"title">;
      service_permit_events: Table<import("@/lib/service-permits").PermitEvent,"permit_id"|"kind"|"event_on"|"reference"|"notes"|"source_url">;
      engineering_site_records: Table<import("@/lib/engagement-engineering").SiteRecord,
        "engagement_id"|"kind"|"title"|"notes"|"source_url"|"status">;
      engineering_assignments: Table<import("@/lib/engagement-engineering").EngineeringAssignment,
        "engagement_id"|"discipline"|"reviewer_role"|"person"|"assignment_url">;
      engineering_work_basis: Table<import("@/lib/engagement-engineering").EngineeringWorkBasis,"deliverable_id"|"revision"|"assignment_id"|"workdays"|"assumptions"|"review_url">;
      engineering_deliverable_revisions: Table<import("@/lib/engagement-engineering").DeliverableRevision,
        "engagement_id"|"document_code"|"title"|"revision"|"discipline"|"stage"|"author_id"|"source_url">;
      engineering_review_evidence: Table<import("@/lib/engagement-engineering").EngineeringReview,
        "revision_id"|"kind"|"reviewer_id"|"evidence_url"|"reviewed_on"|"note">;
      service_team_availability: Table<import("@/lib/retainer-capacity").TeamAvailability,
        "operating_company"|"period_month"|"person"|"revision"|"available_hours"|"source_url">;
      service_retainer_entitlements: Table<import("@/lib/retainer-capacity").RetainerEntitlement,
        "fee_revision_id"|"unit"|"monthly_limit"|"starts_month"|"agreement_url">;
      service_retainer_role_costs: Table<import("@/lib/retainer-capacity").RetainerRoleCost,"plan_id"|"phase"|"role_name"|"rate_cents"|"rate_source"|"evidence_url"|"source_ref">;
      service_retainer_usage: Table<import("@/lib/retainer-capacity").RetainerUsage,
        "entitlement_id"|"engagement_id"|"period_month"|"task"|"assigned_to"|"source_url"|"source_ref">;
      preaward_cash_events: Table<import("@/lib/preaward-financial").CashEvent,
        "financial_version_id"|"line_number"|"payment_kind"|"event_on"|"amount_cents"|"source_url"|"source_ref">;
      precon_procurement_drafts: Table<import("@/lib/precon-sourcing").ProcurementDraft,"engagement_id"|"quote_version_id"|"package_code"|"revision"|"title"|"responsible_party"|"lead_workdays"|"status"|"scope_gaps"|"source_url"|"quote_cents">;
      precon_developer_bid_reviews: Table<import("@/lib/precon-sourcing").DeveloperBidReview,"engagement_id"|"revision"|"comparison_basis"|"quote_versions"|"rationale"|"scope_gaps"|"source_url">;
      precon_schedule_versions: Table<import("@/lib/precon-schedule").PreconSchedule,"engagement_id"|"revision"|"start_on"|"work_week"|"tasks"|"source_snapshot"|"forecast"|"weeks"|"review_url">;
      preaward_financial_versions: Table<import("@/lib/preaward-financial").PreawardFinance,
        "engagement_id"|"revision"|"perspective"|"owner_budget_cents"|"owner_terms_days"|"owner_retainage_pct"|
        "retainage_release_month"|"inputs"|"schedule_source"|"budget_source"|"review_source">;
      preaward_handoff_versions: Table<import("@/lib/preaward-financial").PreawardHandoff,
        "engagement_id"|"financial_version_id"|"revision"|"recipient"|"scope_review_url"|"drawing_review_url"|
        "procurement_review_url"|"risk_review_url"|"client_summary">;
      service_requirement_templates: Table<import("@/lib/service-interconnection").RequirementTemplate,
        "operating_company"|"kind"|"authority"|"revision"|"applicability"|"source_url"|"verified_on"|"expires_on"|"items">;
      service_requirement_template_applications: Table<{template_id:string;permit_id:string;applied_by:string;applied_at:string},"template_id"|"permit_id"|"applied_by">;
      service_interconnection_cases: Table<import("@/lib/service-interconnection").InterconnectionCase,
        "permit_id"|"utility"|"territory"|"application_type"|"poi"|"requirements_source"|"verified_on">;
      service_utility_application_revisions: Table<import("@/lib/service-interconnection").UtilityApplicationRevision,"case_id"|"permit_application_id"|"revision"|"poi"|"applicability_note"|"source_url">;
      service_utility_requirements: Table<import("@/lib/service-interconnection").UtilityRequirement,
        "case_id"|"kind"|"title"|"responsible_party"|"source_url">;
      service_utility_events: Table<import("@/lib/service-interconnection").UtilityEvent,
        "case_id"|"kind"|"event_on"|"reference"|"note"|"source_url">;
      crew_field_actual_evidence: Table<import("@/lib/crew-estimating").CrewFieldEvidence,
        "estimate_id"|"event_on"|"produced_quantity"|"crew_shifts"|"human_hours"|"actual_direct_cents"|"source_url"|"source_ref"|"conditions"|"review_source">;
      crew_assembly_versions: Table<import("@/lib/crew-estimating").CrewAssembly,
        "operating_company"|"name"|"revision"|"category"|"unit"|"wage_basis"|"region"|"composition">;
      crew_estimate_versions: Table<import("@/lib/crew-estimating").CrewEstimate,
        "opportunity_id"|"line_id"|"crew_version_id"|"revision"|"total_quantity"|"self_quantity"|"crew_count"|"productivity_factor"|"basis"|"source_url">;
      crew_estimate_publications: Table<{estimate_id:string;bidder_id:string;published_by:string;published_at:string},"estimate_id"|"bidder_id"|"published_by">;
      crew_estimate_reviews: Table<import("@/lib/crew-estimating").CrewReview,"estimate_id"|"evidence_url">;
      feasibility_layout_evidence: Table<import("@/lib/feasibility-review").LayoutEvidence,
        "engagement_id"|"storage_path"|"title"|"source_url"|"source_date">;
      feasibility_review_versions: Table<import("@/lib/feasibility-review").FeasibilityReview,
        "engagement_id"|"revision"|"address"|"parcel_ids"|"technology"|"size_basis"|"decision"|"rationale"|
        "layout_note"|"planning_note"|"utility_capacity"|"source_ids"|"review_url">;
      service_scope_work: Table<import("@/lib/service-packages").ScopeWork,"scope_id"|"module_id"|"label"|"dependency_ids">;
      rapid_contract_reviews: Table<import("@/lib/rapid-contract-intake").RetainedContractReview,"engagement_id"|"revision"|"source_url"|"source_manifest"|"scope_notes"|"sov"|"review_note"|"created_by">;
      service_package_versions: Table<import("@/lib/service-packages").ServicePackage,
        "operating_company"|"name"|"revision"|"audience"|"module_ids"|"scope_note">;
      service_package_scopes: Table<import("@/lib/service-packages").PackageScope,
        "engagement_id"|"package_version_id"|"revision"|"purpose"|"review_source">;
      service_catalog_versions: Table<import("@/lib/service-fees").CatalogVersion,
        "operating_company"|"service_code"|"name"|"revision"|"scope"|"inclusions"|"exclusions"|"deliverables"|"evidence_url">;
      service_fee_revisions: Table<import("@/lib/service-fees").FeeRevision,
        "engagement_id"|"catalog_version_id"|"revision"|"purpose"|"mode"|"base_fee_cents"|"basis"|"evidence_url">;
      service_fee_events: Table<import("@/lib/service-fees").ServiceFeeEvent, "revision_id"|"event"|"note"|"actor_id">;
      service_actual_costs: Table<import("@/lib/service-fees").ServiceCost,
        "engagement_id"|"kind"|"posted_on"|"cents"|"description"|"source_url"|"source_ref">;
      service_comment_rounds: Table<import("@/lib/service-fees").CommentRound, "engagement_id"|"round_number"|"source_url">;
      service_engagements: Table<import("@/lib/service-engagements").ServiceEngagement,
        "engagement_type"|"operating_company"|"service_codes">;
      service_engagement_milestones: Table<import("@/lib/service-engagements").ServiceMilestone,
        "engagement_id"|"milestone_key"|"service_code"|"label"|"sequence">;
      bd_proposal_template_versions: Table<import("@/lib/bd-template-versions").ProposalTemplateVersion,
        "template_name"|"revision"|"file_sha256"|"source_url"|"review_note">;
      bd_handoff_procurement_drafts: Table<{
        project_id: string; bidder_id: string; order_id: string; source_url: string;
        review_note: string; reviewed_by: string; reviewed_at: string;
      }, "project_id"|"bidder_id"|"order_id">;
      bd_scenario_applications: Table<import("@/lib/bd-scenarios").ScenarioApplication, "opportunity_id">;
      bd_permit_plan_revisions:Table<BdPermitPlanRevision,"opportunity_id"|"jurisdiction"|"jurisdiction_source"|"reviewed_on"|"start_date"|"activities"|"protocol"|"review_note">;
      bd_alert_rule_revisions:Table<BdAlertRuleRevision,"review_note">;
      bd_quote_vendor_reviews: Table<{id:string;quote_version_id:string;vendor_revision_id:string;opportunity_id:string;coverage_pct:number;
        scope_gaps:string;valid_until:string;reviewed_on:string;review_source:string;created_by:string;created_at:string},
        "quote_version_id"|"vendor_revision_id"|"opportunity_id"|"coverage_pct"|"scope_gaps"|"valid_until"|"reviewed_on"|"review_source">;
      bd_vendor_revisions:Table<BdVendorRevision,"vendor_key"|"legal_name"|"status"|"trade"|"verification_url"|"verified_on"|"notes">;
      bd_owners: Table<BdOwner, "name">;
      bd_portfolios: Table<BdPortfolio, "name" | "company_id">;
      bd_master_history_imports: Table<BdMasterHistoryImport,"filename"|"sha256"|"source_sheets"|"report">;
      bd_rate_review_batches: Table<{
        id:string;operating_company:"AHC"|"AMH";filename:string;sha256:string;source_url:string;report:import("@/lib/database.types").Json;
        created_by:string;created_at:string;
      },"operating_company"|"filename"|"sha256"|"source_url"|"report"|"created_by">;
      bd_rate_review_rows: Table<{
        id:string;batch_id:string;row_number:number;raw_values:string[];normalized:import("@/lib/bd-rate-import").RateImportRow|null;issues:string[];
      },"batch_id"|"row_number"|"raw_values"|"issues">;
      bd_rate_review_approvals: Table<{row_id:string;rate_id:string;review_source:string;reviewed_by:string;reviewed_at:string},"row_id"|"rate_id"|"review_source"|"reviewed_by">;
      bd_rate_site_applicability: Table<import("@/lib/bd-benchmarks").RateSiteApplicability,"opportunity_id"|"line_id"|"rate_id"|"min_quantity"|"max_quantity"|"scope_note"|"exclusions"|"source_url"|"expires_on">;
      bd_rate_company_approvals: Table<{
        id:string;rate_id:string;source_company:"AHC"|"AMH";eligible_company:"AHC"|"AMH";permission_url:string;
        applicability:string;reviewed_on:string;expires_on:string;created_by:string;created_at:string;
      },"rate_id"|"source_company"|"eligible_company"|"permission_url"|"applicability"|"reviewed_on"|"expires_on">;
      bd_reference_rates: Table<BdReferenceRate,"state"|"line_code"|"scope"|"firm"|"source_project"|"bid_date"|"scale_basis"|"scale_quantity"|"amount"|"wage_basis"|"source_url"|"source_ref">;
      bd_project_handoffs: Table<BdProjectHandoff,"project_id"|"opportunity_id"|"package">;
      bd_precon_records: Table<BdPreconRecord, "opportunity_id" | "kind" | "title" | "status">;
      bd_quote_imports: Table<BdQuoteImport, "sheet_id" | "source_rfp_bidder_id" | "source_confirmed_at" | "source_snapshot">;
      bd_rapid_price_reviews: Table<{draft_id:string;line_index:number;source_url:string;review_note:string;created_by:string;created_at:string}, "draft_id"|"line_index"|"source_url"|"review_note">;
      bd_proposal_drafts: Table<BdProposalDraft, "opportunity_id" | "revision_type" | "price" | "equipment_basis" | "snapshot" | "breakdown">;
      bd_precon_tasks: Table<BdPreconTask, "opportunity_id" | "phase" | "title" | "due_date">;
      bd_companies: Table<BdCompany, "name">;
      bd_contacts: Table<BdContact, "company_id" | "name">;
      bd_opportunities: Table<BdOpportunity, "company_id" | "name">;
      bd_bids: Table<BdBid, "opportunity_id" | "submitted_on" | "price">;
      bd_activities: Table<BdActivity, "company_id">;
      bd_bid_cost_lines: Table<BdCostLine, "bid_id" | "category" | "label" | "amount" | "source_file" | "source_row">;
      bd_stage_history: Table<BdStageChange, "company_id" | "from_stage" | "to_stage">;
    };
  };
};

export type BdClient = SupabaseClient<DatabaseWithBd, "public">;

/** Re-types an existing client so the BD tables are visible. Same auth, same RLS. */
export function bdClient(supabase: unknown): BdClient {
  return supabase as BdClient;
}

export async function loadBdOwners(supabase: unknown): Promise<BdOwner[]> {
  const { data } = await bdClient(supabase).from("bd_owners").select("*").order("name");
  return data ?? [];
}

/** The owner a signed-in user is: the one carrying their email. */
export function ownerIdForEmail(owners: BdOwner[], email: string | null | undefined): string | null {
  if (!email) return null;
  const e = email.toLowerCase();
  return owners.find((o) => o.email?.toLowerCase() === e)?.id ?? null;
}

export type BdPerson = { id: string; name: string };

/**
 * People with a login who can log BD activity: Phil and the bd users. RLS lets
 * a bd user read exactly these profiles (0074); Phil reads all and we filter.
 */
export async function loadBdPeople(supabase: unknown): Promise<BdPerson[]> {
  const { data } = await (supabase as SupabaseClient)
    .from("profiles")
    .select("id, full_name, email, role")
    .in("role", ["phil", "bd"])
    .eq("active", true);
  return (data ?? [])
    .map((p: { id: string; full_name: string | null; email: string | null }) => ({
      id: p.id,
      name: p.full_name || p.email || "Unknown",
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

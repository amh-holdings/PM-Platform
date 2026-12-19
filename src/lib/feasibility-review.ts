import type { SiteRecord } from "./engagement-engineering";

export const SCORECARD_FACTORS = {size_fit:"Size and fit",incentive:"Incentive",environmental:"Environmental",
  interconnection:"Interconnection",site_control:"Site control",zoning:"Zoning",community:"Community",floodplain:"Floodplain"} as const;
export type ScorecardItem={factor:keyof typeof SCORECARD_FACTORS;rating:"green"|"yellow"|"red"|"unknown";reason:string};
export type LayoutEvidence={id:string;engagement_id:string;storage_path:string;title:string;source_url:string;source_date:string;created_by:string;created_at:string;boundary_layer_id?:string|null;overlay_layer_ids?:string[];mapped_acres?:number|null;mapped_perimeter_ft?:number|null;aerial_status?:"available"|"unavailable"|"not_requested"|null;aerial_source_url?:string|null};
export type FeasibilityReview = {
  id: string;
  engagement_id: string;
  revision: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  parcel_ids: string;
  technology: "ground_mount" | "rooftop" | "bess_screening" | "other";
  size_basis: string;
  decision: "advance" | "hold" | "decline";
  rationale: string;
  layout_note: string;
  planning_note: string;
  utility_capacity: "unknown" | "documented";
  source_ids: string[];
  source_snapshot: Pick<SiteRecord, "id"|"kind"|"title"|"revision"|"status"|"source_url"|"reviewed_on">[];
  review_url: string;
  recipient: string|null;
  public_data_as_of: string|null;
  scorecard: ScorecardItem[];
  next_steps: string|null;
  layout_evidence_id: string|null;
  reviewed_by: string;
  reviewed_at: string;
};

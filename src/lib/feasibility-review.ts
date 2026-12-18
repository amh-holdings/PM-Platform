import type { SiteRecord } from "./engagement-engineering";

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
  reviewed_by: string;
  reviewed_at: string;
};

/**
 * Type overlay for migration 0096 (takeoff on a BD bid). Same idea as bd-db.ts:
 * migrations are applied by hand, so the generated types lag. Once 0096 is
 * applied and `npm run db:types` has run, this can go.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import type { DatabaseWithBd } from "@/lib/bd-db";

type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type TakeoffSource = {
  id: string;
  company_id: string;
  opportunity_id: string;
  kind: "kml" | "kmz" | "geojson" | "shapefile" | "dxf" | "pdf" | "spreadsheet" | "size" | "document";
  file_name: string;
  storage_path: string | null;
  size_bytes: number | null;
  source_crs_wkt: string | null;
  source_crs_label: string | null;
  content_sha256: string | null;
  parser_version: string | null;
  warnings: Json;
  uploaded_by: string | null;
  created_at: string;
  /** RFP intake document review (0163). Category is written by the review job, never guessed. */
  doc_category: string | null;
  doc_review_status: "pending" | "requested" | "reviewing" | "sorted" | "needs_look";
  doc_review_note: string | null;
  doc_reviewed_at: string | null;
  doc_superseded_by: string | null;
  doc_revision_note: string | null;
  /** Drawing line work measured by the review job (0165); shapes JSON at measure_path. */
  measure_status: "measured" | "imported" | "no_layers" | "no_scale" | "failed" | null;
  measure_note: string | null;
  measure_path: string | null;
  measured_at: string | null;
  /** Design facts read from the document (module count, MW, inverters) and sheet scales. */
  doc_facts: Json | null;
};

export type TakeoffLayer = {
  id: string;
  company_id: string;
  source_id: string;
  name: string;
  cad_layer: string | null;
  geometry_type: string | null;
  feature_count: number;
  created_at: string;
};

export type TakeoffFeature = {
  id: string;
  company_id: string;
  layer_id: string;
  geojson: Json;
  properties: Json;
  created_at: string;
};

export type TakeoffItem = {
  id: string;
  company_id: string;
  opportunity_id: string;
  layer_id: string | null;
  match_key: string;
  scope_code: string;
  label: string;
  unit: string;
  derived_quantity: number | string | null;
  previous_derived_quantity: number | string | null;
  manual_override: number | string | null;
  override_reason: string | null;
  /** Generated: override, else derived. Never written. */
  quantity: number | string | null;
  is_pay_item: boolean;
  computation: Json;
  /** Proposed by the review job from a drawing; kept off the bid until accepted (0165). */
  needs_review: boolean;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type QuantityAssemblyRow={id:string;operating_company:"AHC"|"AMH";name:string;revision:number;kind:string;estimate_code:string;width_ft:number|null;depth_in:number|null;length_ft:number|null;waste_pct:number;specification_url:string;notes:string;created_by:string;created_at:string};
export type QuantityCandidateRow={id:string;opportunity_id:string;assembly_id:string;takeoff_item_id:string;source_snapshot:Json;primary_quantity:number;primary_unit:string;candidate_quantity:number;candidate_unit:string;review_note:string;reviewed_by:string;reviewed_at:string};
export type TakeoffSizeRulesRow = {
  company_id: string;
  rules: Json;
  edits: Json;
  updated_by: string | null;
  updated_at: string;
};

type Optional<E> = { [K in keyof E]?: E[K] };
type Table<Row, Required extends keyof Row, ReadOnly extends keyof Row = never> = {
  Row: Row;
  Insert: Pick<Row, Required> & Optional<Omit<Row, Required | ReadOnly>>;
  Update: Optional<Omit<Row, ReadOnly>>;
  Relationships: [];
};

type BdPub = DatabaseWithBd["public"];

export type DatabaseWithTakeoff = Omit<DatabaseWithBd, "public"> & {
  public: Omit<BdPub, "Tables"|"Functions"> & {
    Functions: BdPub["Functions"] & {opportunity_operating_company:{Args:{p_opportunity:string};Returns:"AHC"|"AMH"};record_bd_quantity_candidate:{Args:{p_opp:string;p_assembly:string;p_item:string;p_expected:number;p_expected_updated_at:string;p_note:string};Returns:string}};
    Tables: BdPub["Tables"] & {
      bd_quantity_assemblies:Table<QuantityAssemblyRow,"name"|"revision"|"kind"|"estimate_code"|"waste_pct"|"specification_url"|"notes">;
      bd_quantity_candidates:Table<QuantityCandidateRow,"opportunity_id"|"assembly_id"|"takeoff_item_id"|"source_snapshot"|"primary_quantity"|"primary_unit"|"candidate_quantity"|"candidate_unit"|"review_note">;
      takeoff_sources: Table<TakeoffSource, "opportunity_id" | "kind" | "file_name">;
      takeoff_layers: Table<TakeoffLayer, "source_id" | "name">;
      takeoff_features: Table<TakeoffFeature, "layer_id" | "geojson">;
      takeoff_size_rules: Table<TakeoffSizeRulesRow, never>;
      takeoff_items: Table<
        TakeoffItem,
        "opportunity_id" | "match_key" | "scope_code" | "label" | "unit",
        "quantity"
      >;
    };
  };
};

export type TakeoffClient = SupabaseClient<DatabaseWithTakeoff, "public">;

/** Re-types an existing client so the takeoff tables are visible. Same auth, same RLS. */
export function takeoffClient(supabase: unknown): TakeoffClient {
  return supabase as TakeoffClient;
}

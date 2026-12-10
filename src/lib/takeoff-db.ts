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
  kind: "kml" | "kmz" | "geojson" | "shapefile" | "dxf" | "pdf" | "spreadsheet" | "size";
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
  created_at: string;
  updated_at: string;
};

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
  public: Omit<BdPub, "Tables"> & {
    Tables: BdPub["Tables"] & {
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

"use server";

import { revalidatePath } from "next/cache";

import { ingestGeoFile, isSupportedGeoFile, PARSER_VERSION } from "@/lib/geo/ingest";
import { can, toEffectiveRole } from "@/lib/roles";
import { readDbRole } from "@/lib/roles-server";
import { createClient } from "@/lib/supabase/server";
import { TAKEOFF_BUCKET, itemMatchKey, planItems, takeoffStoragePath } from "@/lib/takeoff";
import { takeoffClient } from "@/lib/takeoff-db";

export type TakeoffResult =
  | { ok: true; layers: number; added: number; updated: number; warnings: string[] }
  | { ok: false; error: string };

// Authorization reads the TRUE database role, never the view-as cookie, like
// the rest of BD. RLS enforces the same thing underneath (0096).
async function requireBd(): Promise<string | null> {
  const role = toEffectiveRole(await readDbRole());
  return can(role, "viewBD") ? null : "You do not have access to business development.";
}

function paths(opportunityId: string) {
  revalidatePath(`/bd/opportunities/${opportunityId}`);
  revalidatePath(`/bd/opportunities/${opportunityId}/takeoff`);
}

/**
 * Parse -> classify -> dedupe -> measure (src/lib/geo), keep the original file,
 * then write the quantities. A revised file updates the line it matches and
 * leaves any override standing; it never adds a second copy of a quantity.
 */
export async function uploadTakeoffFile(formData: FormData): Promise<TakeoffResult> {
  const denied = await requireBd();
  if (denied) return { ok: false, error: denied };

  const opportunityId = String(formData.get("opportunity_id") ?? "");
  const file = formData.get("file");
  if (!opportunityId) return { ok: false, error: "Missing bid." };
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose a file." };
  if (!isSupportedGeoFile(file.name)) {
    return { ok: false, error: "Use a KML, KMZ, GeoJSON or shapefile (.shp with its .prj)." };
  }

  // Shapefile sidecars. A .shp without its .prj lands in the wrong place
  // silently, so the form collects the set together.
  const dbfFile = formData.get("dbf");
  const prjFile = formData.get("prj");
  const dbf = dbfFile instanceof File && dbfFile.size > 0 ? await dbfFile.arrayBuffer() : undefined;
  const prj = prjFile instanceof File && prjFile.size > 0 ? await prjFile.text() : undefined;

  const bytes = new Uint8Array(await file.arrayBuffer());
  const result = await ingestGeoFile(file.name, bytes, { dbf, prj });
  if (result.rows.length === 0) {
    return {
      ok: false,
      error: result.warnings[0] ?? "No geometry found in that file. Check it is a KML, KMZ, GeoJSON or shapefile.",
    };
  }

  const supabase = createClient();
  const db = takeoffClient(supabase);
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: opp } = await db.from("bd_opportunities").select("id").eq("id", opportunityId).maybeSingle();
  if (!opp) return { ok: false, error: "That bid no longer exists." };

  // Keep the original. A quantity is only as defensible as the file it came from.
  const storagePath = takeoffStoragePath(opportunityId, crypto.randomUUID(), file.name);
  const { error: uploadError } = await supabase.storage
    .from(TAKEOFF_BUCKET)
    .upload(storagePath, bytes, { contentType: file.type || "application/octet-stream", upsert: false });
  if (uploadError) return { ok: false, error: `Could not store the file: ${uploadError.message}` };

  const { data: source, error: sourceError } = await db
    .from("takeoff_sources")
    .insert({
      opportunity_id: opportunityId,
      kind: result.kind,
      file_name: result.fileName,
      storage_path: storagePath,
      size_bytes: file.size,
      source_crs_wkt: prj ?? null,
      source_crs_label: result.sourceCrs,
      content_sha256: result.sha256,
      parser_version: PARSER_VERSION,
      warnings: result.warnings,
      uploaded_by: user?.id ?? null,
    })
    .select("id")
    .single();
  if (sourceError || !source) {
    await supabase.storage.from(TAKEOFF_BUCKET).remove([storagePath]);
    return { ok: false, error: sourceError?.message ?? "Could not record the file." };
  }

  // Layers and shapes, recording which layer each measured row came from.
  const incoming = [];
  for (const row of result.rows) {
    const { data: layer, error: layerError } = await db
      .from("takeoff_layers")
      .insert({
        source_id: source.id,
        name: row.layerName,
        cad_layer: row.cadLayer,
        geometry_type: row.geometryType,
        feature_count: row.featureCount,
      })
      .select("id")
      .single();
    if (layerError || !layer) return { ok: false, error: layerError?.message ?? "Could not save a layer." };

    const features = row.features
      .filter((f) => f.geometry)
      .map((f) => ({
        layer_id: layer.id,
        geojson: f.geometry as never,
        properties: (f.properties ?? {}) as never,
      }));
    if (features.length > 0) {
      const { error } = await db.from("takeoff_features").insert(features);
      if (error) return { ok: false, error: error.message };
    }

    if (row.scope) {
      incoming.push({
        matchKey: itemMatchKey(row.scope.code, row.layerName),
        derivedQuantity: row.quantity,
        layerId: layer.id,
        scope: row.scope,
        computation: {
          method: "geodesic_wgs84",
          engine: "geographiclib",
          parser_version: PARSER_VERSION,
          source_file: result.fileName,
          confidence: row.confidence,
          features_kept: row.featureCount,
          duplicates_removed: row.issues.filter((i) => i.kind === "exact_duplicate").length,
          naive_quantity: row.naiveQuantity,
          issues: row.issues,
        },
      });
    }
  }

  const { data: existing } = await db
    .from("takeoff_items")
    .select("id, match_key, derived_quantity")
    .eq("opportunity_id", opportunityId);

  let added = 0;
  let updated = 0;
  for (const step of planItems(existing ?? [], incoming)) {
    const r = step.row;
    if (step.kind === "update") {
      // derived moves to the new measurement; manual_override is not touched.
      const { error } = await db
        .from("takeoff_items")
        .update({
          layer_id: r.layerId,
          derived_quantity: r.derivedQuantity,
          previous_derived_quantity: step.previousDerived,
          computation: r.computation as never,
        })
        .eq("id", step.id);
      if (error) return { ok: false, error: error.message };
      updated++;
    } else {
      const { error } = await db.from("takeoff_items").insert({
        opportunity_id: opportunityId,
        layer_id: r.layerId,
        match_key: r.matchKey,
        scope_code: r.scope.code,
        label: r.scope.label,
        unit: r.scope.unit,
        derived_quantity: r.derivedQuantity,
        is_pay_item: r.scope.isPayItem,
        computation: r.computation as never,
      });
      if (error) return { ok: false, error: error.message };
      added++;
    }
  }

  paths(opportunityId);
  return { ok: true, layers: result.rows.length, added, updated, warnings: result.warnings };
}

/** Never touches derived_quantity. A re-import updates that; the override stands beside it. */
export async function setQuantityOverride(formData: FormData): Promise<{ ok: true } | { ok: false; error: string }> {
  const denied = await requireBd();
  if (denied) return { ok: false, error: denied };

  const itemId = String(formData.get("item_id") ?? "");
  const opportunityId = String(formData.get("opportunity_id") ?? "");
  const raw = String(formData.get("manual_override") ?? "").replace(/,/g, "").trim();
  const reason = String(formData.get("override_reason") ?? "").trim();
  const value = raw === "" ? null : Number(raw);
  if (value !== null && (!Number.isFinite(value) || value < 0)) {
    return { ok: false, error: "Enter a quantity, or leave it blank to use the measured one." };
  }
  const { error } = await takeoffClient(createClient())
    .from("takeoff_items")
    .update({ manual_override: value, override_reason: value === null ? null : reason || null })
    .eq("id", itemId);
  if (error) return { ok: false, error: error.message };

  paths(opportunityId);
  return { ok: true };
}

/** Removes one line from the bid, e.g. a scope a revised file no longer has. */
export async function deleteTakeoffItem(formData: FormData): Promise<{ ok: true } | { ok: false; error: string }> {
  const denied = await requireBd();
  if (denied) return { ok: false, error: denied };

  const itemId = String(formData.get("item_id") ?? "");
  const opportunityId = String(formData.get("opportunity_id") ?? "");
  const { error } = await takeoffClient(createClient()).from("takeoff_items").delete().eq("id", itemId);
  if (error) return { ok: false, error: error.message };

  paths(opportunityId);
  return { ok: true };
}

"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import * as XLSX from "xlsx";

import { bidFileText } from "@/lib/bid-file-text";
import { quantitiesFromTable, quantitiesFromText } from "@/lib/geo/printed";

import { ingestGeoFile, isSupportedGeoFile, PARSER_VERSION } from "@/lib/geo/ingest";
import { can, toEffectiveRole } from "@/lib/roles";
import { readDbRole } from "@/lib/roles-server";
import { createClient } from "@/lib/supabase/server";
import { TAKEOFF_BUCKET, itemMatchKey, planItems, settleScopes } from "@/lib/takeoff";
import { takeoffClient, type TakeoffClient } from "@/lib/takeoff-db";
import { SCOPE_BY_CODE } from "@/lib/geo/scopes";
import { DEFAULT_SIZE_RULES, RULE_META, SIZE_LAYER, changedRules, estimateFromSize, type SizeRules } from "@/lib/takeoff-size";
import { loadSizeRules } from "@/lib/takeoff-rules";

export type TakeoffResult =
  | { ok: true; layers: number; added: number; updated: number; warnings: string[]; duplicateOf?: string }
  | { ok: false; error: string };

// Authorization reads the TRUE database role, never the view-as cookie, like
// the rest of BD. RLS enforces the same thing underneath (0096).
async function requireBd(): Promise<string | null> {
  const role = toEffectiveRole(await readDbRole());
  return can(role, "viewBD") ? null : "You do not have access to business development.";
}

// Plan sets and quantity sheets: quantities someone already wrote down (src/lib/geo/printed.ts).
const PRINTED_FILE = /\.(pdf|xlsx|xlsm|xls|csv|docx|doc)$/i;
// Word documents are retained as RFP sources for document review; no quantities are read.
const WORD_FILE = /\.(docx|doc)$/i;

async function readPrinted(fileName: string, bytes: Uint8Array): Promise<Awaited<ReturnType<typeof ingestGeoFile>>> {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (WORD_FILE.test(fileName)) return { kind: "document", fileName, sha256, sourceCrs: null, warnings: [], rows: [] };
  if (/\.pdf$/i.test(fileName)) {
    const text = await bidFileText(fileName, bytes);
    if (!text.ok) throw new Error(text.error);
    const r = quantitiesFromText(text.text);
    return { kind: "pdf", fileName, sha256, sourceCrs: null, warnings: r.warnings, rows: r.rows };
  }
  const wb = XLSX.read(bytes, { type: "array" });
  const sheets = wb.SheetNames.map((name) => ({
    name,
    rows: XLSX.utils.sheet_to_json<(string | number | null)[]>(wb.Sheets[name], { header: 1, blankrows: false, defval: null }),
  }));
  const r = quantitiesFromTable(sheets);
  return { kind: "spreadsheet", fileName, sha256, sourceCrs: null, warnings: r.warnings, rows: r.rows };
}

function paths(opportunityId: string) {
  revalidatePath(`/bd/opportunities/${opportunityId}`);
  revalidatePath(`/bd/opportunities/${opportunityId}/takeoff`);
  revalidatePath(`/bd/opportunities/${opportunityId}/registers`);
}

/**
 * Parse -> classify -> dedupe -> measure (src/lib/geo), then write the quantities.
 *
 * The browser puts the file straight into the private takeoff-files bucket first and
 * sends only its path. Vercel refuses any request body over 4.5 MB, and a civil DXF is
 * routinely bigger than that, so the file never passes through this action.
 *
 * A revised file updates the line it matches and leaves any override standing; it
 * never adds a second copy of a quantity.
 */
export async function uploadTakeoffFile(formData: FormData): Promise<TakeoffResult> {
  const denied = await requireBd();
  if (denied) return { ok: false, error: denied };

  const opportunityId = String(formData.get("opportunity_id") ?? "");
  const storagePath = String(formData.get("storage_path") ?? "");
  const fileName = String(formData.get("file_name") ?? "");
  const fileSize = Number(formData.get("file_size") ?? 0);
  if (!opportunityId || !storagePath || !fileName) return { ok: false, error: "Missing file." };
  // Only files stored under this bid, so a crafted path cannot read another bid's file.
  const own = (p: string) => p.startsWith(`${opportunityId}/`) && !p.includes("..");
  if (!own(storagePath)) return { ok: false, error: "That file is not on this bid." };
  if (!isSupportedGeoFile(fileName) && !PRINTED_FILE.test(fileName)) {
    return {
      ok: false,
      error: "Use a KML, KMZ, GeoJSON, DXF, shapefile (.shp with its .prj), PDF, Word document, or spreadsheet.",
    };
  }

  const supabase = createClient();
  const read = async (path: string) => {
    const { data, error } = await supabase.storage.from(TAKEOFF_BUCKET).download(path);
    if (error || !data) throw new Error(`Could not read the stored file: ${error?.message ?? "missing"}`);
    return data;
  };
  const discard = () => supabase.storage.from(TAKEOFF_BUCKET).remove([storagePath]);

  // Shapefile sidecars, stored beside the .shp. A .shp without its .prj lands in the
  // wrong place silently, so the form collects the set together.
  const prjPath = String(formData.get("prj_path") ?? "");
  const dbfPath = String(formData.get("dbf_path") ?? "");
  let result: Awaited<ReturnType<typeof ingestGeoFile>>;
  let prj: string | undefined;
  try {
    prj = prjPath && own(prjPath) ? await (await read(prjPath)).text() : undefined;
    const dbf = dbfPath && own(dbfPath) ? await (await read(dbfPath)).arrayBuffer() : undefined;
    const bytes = new Uint8Array(await (await read(storagePath)).arrayBuffer());
    result = PRINTED_FILE.test(fileName) ? await readPrinted(fileName, bytes) : await ingestGeoFile(fileName, bytes, { dbf, prj });
  } catch (err) {
    if (!PRINTED_FILE.test(fileName)) { await discard(); return { ok: false, error: err instanceof Error ? err.message : "Could not read that file." }; }
    // Keep unreadable printed bid documents as source files; do not invent quantities.
    let bytes:Uint8Array;try{bytes=new Uint8Array(await (await read(storagePath)).arrayBuffer());}catch{await discard();return {ok:false,error:"Could not retain uploaded file."};}
    result={kind:WORD_FILE.test(fileName)?"document":/\.pdf$/i.test(fileName)?"pdf":"spreadsheet",fileName,sha256:createHash("sha256").update(bytes).digest("hex"),sourceCrs:null,rows:[],warnings:["Document retained; extraction failed: "+(err instanceof Error?err.message:"Unreadable file")]};
  }
  if (result.rows.length === 0 && !PRINTED_FILE.test(fileName)) {
    await discard();
    return {
      ok: false,
      error: result.warnings[0] ?? "No geometry found in that file. Check it is a KML, KMZ, GeoJSON, DXF or shapefile.",
    };
  }

  const db = takeoffClient(supabase);
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: opp } = await db.from("bd_opportunities").select("id").eq("id", opportunityId).maybeSingle();
  if (!opp) {
    await discard();
    return { ok: false, error: "That bid no longer exists." };
  }

  // The same file uploaded twice (on its own, then again inside a folder) is stored once.
  const { data: same } = await db
    .from("takeoff_sources")
    .select("file_name")
    .eq("opportunity_id", opportunityId)
    .eq("content_sha256", result.sha256)
    .limit(1)
    .maybeSingle();
  if (same) {
    await discard();
    return { ok: true, layers: 0, added: 0, updated: 0, warnings: [], duplicateOf: same.file_name };
  }

  const { data: source, error: sourceError } = await db
    .from("takeoff_sources")
    .insert({
      opportunity_id: opportunityId,
      kind: result.kind,
      file_name: result.fileName,
      storage_path: storagePath,
      size_bytes: fileSize || null,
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
    await discard();
    return { ok: false, error: sourceError?.message ?? "Could not record the file." };
  }

  // A printed document without recognized quantities is still a valid source document.
  if (!result.rows.length) { paths(opportunityId); revalidatePath("/bd/opportunities/"+opportunityId+"/registers"); return {ok:true,layers:0,added:0,updated:0,warnings:[...result.warnings,"Source retained. No quantities verified."]}; }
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
        isPayItem: row.isPayItem,
        computation: {
          source_id: source.id,
          source_kind: result.kind,
          method: result.kind === "dxf" ? "dxf_planar_feet" : result.kind === "pdf" || result.kind === "spreadsheet" ? "printed" : "geodesic_wgs84",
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
          is_pay_item: r.isPayItem,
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
        is_pay_item: r.isPayItem,
        computation: r.computation as never,
      });
      if (error) return { ok: false, error: error.message };
      added++;
    }
  }

  await settle(db, opportunityId, { id: source.id, kind: result.kind }, incoming.filter((r) => r.isPayItem).map((r) => r.scope.code));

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

/**
 * One source counts per scope (settleScopes in src/lib/takeoff.ts): CAD over map files
 * over PDF over spreadsheet over size, and the newer of two of the same kind. Lines that
 * stop counting stay on the page, marked with what replaced them.
 */
async function settle(db: TakeoffClient, opportunityId: string, fresh: { id: string; kind: string }, scopes: string[]) {
  if (!scopes.length) return;
  const { data } = await db
    .from("takeoff_items")
    .select("id, scope_code, is_pay_item, computation")
    .eq("opportunity_id", opportunityId)
    .eq("is_pay_item", true)
    .in("scope_code", Array.from(new Set(scopes)));
  const items = (data ?? []).map((i) => {
    const c = (i.computation ?? {}) as { source_id?: string; source_kind?: string; method?: string };
    return {
      id: i.id,
      scope_code: i.scope_code,
      is_pay_item: i.is_pay_item,
      source_id: c.source_id ?? null,
      source_kind: c.source_kind ?? (c.method === "from_size" ? "size" : null),
      computation: c,
    };
  });
  const { retire } = settleScopes(items, fresh, scopes);
  for (const r of retire) {
    const item = items.find((i) => i.id === r.id)!;
    await db
      .from("takeoff_items")
      .update({ is_pay_item: false, computation: { ...item.computation, replaced_by: r.by } as never })
      .eq("id", r.id);
  }
}

export type SizeResult = { ok: true; added: number; updated: number; skipped: string[] } | { ok: false; error: string };

/**
 * Civil quantities from system size (src/lib/takeoff-size.ts). Scopes a site file has
 * already measured are left alone: the measured number stands.
 */
export async function estimateTakeoffFromSize(formData: FormData): Promise<SizeResult> {
  const denied = await requireBd();
  if (denied) return { ok: false, error: denied };

  const opportunityId = String(formData.get("opportunity_id") ?? "");
  const num = (k: string) => {
    const v = Number(String(formData.get(k) ?? "").replace(/,/g, "").trim());
    return Number.isFinite(v) && v > 0 ? v : null;
  };
  const input = {
    mwDc: num("mw_dc") ?? 0,
    mwAc: num("mw_ac"),
    racking: (formData.get("racking") === "fixed" ? "fixed" : "tracker") as "fixed" | "tracker",
    fencedAcres: num("fenced_acres"),
    disturbedAcres: num("disturbed_acres"),
  };

  const supabase = createClient();
  const db = takeoffClient(supabase);
  const { rules } = await loadSizeRules(db);

  let lines;
  try {
    lines = estimateFromSize(input, rules);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not estimate." };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: existing } = await db
    .from("takeoff_items")
    .select("id, match_key, scope_code, derived_quantity, is_pay_item")
    .eq("opportunity_id", opportunityId);
  const sizeKey = (code: string) => itemMatchKey(code, SIZE_LAYER);
  const measured = new Set(
    (existing ?? []).filter((i) => i.is_pay_item && i.match_key !== sizeKey(i.scope_code)).map((i) => i.scope_code),
  );

  const { data: sizeSource, error: sourceError } = await db.from("takeoff_sources").insert({
    opportunity_id: opportunityId,
    kind: "size",
    file_name: `From size: ${input.mwDc} MW DC${input.mwAc ? ` / ${input.mwAc} MW AC` : ""}, ${input.racking}`,
    parser_version: PARSER_VERSION,
    warnings: [],
    uploaded_by: user?.id ?? null,
  }).select("id").single();
  if (sourceError || !sizeSource) return { ok: false, error: sourceError?.message ?? "Could not record the estimate." };

  const skipped: string[] = [];
  const incoming = lines.flatMap((l) => {
    const scope = SCOPE_BY_CODE.get(l.scopeCode)!;
    if (measured.has(l.scopeCode)) {
      skipped.push(scope.label);
      return [];
    }
    return [
      {
        matchKey: sizeKey(l.scopeCode),
        derivedQuantity: l.quantity,
        scope,
        computation: {
          source_id: sizeSource.id,
          source_kind: "size",
          method: "from_size",
          formula: l.formula,
          inputs: input,
          rules: Object.fromEntries(l.rules.map((k) => [k, rules[k]])),
          confidence: "estimate",
        },
      },
    ];
  });

  let added = 0;
  let updated = 0;
  for (const step of planItems(existing ?? [], incoming)) {
    const r = step.row;
    if (step.kind === "update") {
      const { error } = await db
        .from("takeoff_items")
        .update({
          derived_quantity: r.derivedQuantity,
          previous_derived_quantity: step.previousDerived,
          is_pay_item: true,
          computation: r.computation as never,
        })
        .eq("id", step.id);
      if (error) return { ok: false, error: error.message };
      updated++;
    } else {
      const { error } = await db.from("takeoff_items").insert({
        opportunity_id: opportunityId,
        match_key: r.matchKey,
        scope_code: r.scope.code,
        label: r.scope.label,
        unit: r.scope.unit,
        derived_quantity: r.derivedQuantity,
        is_pay_item: true,
        computation: r.computation as never,
      });
      if (error) return { ok: false, error: error.message };
      added++;
    }
  }

  paths(opportunityId);
  return { ok: true, added, updated, skipped };
}

/** Change the estimate-from-size rules every bid uses. Full role only. */
export async function saveSizeRules(formData: FormData): Promise<{ ok: true; changed: number } | { ok: false; error: string }> {
  const role = toEffectiveRole(await readDbRole());
  if (!can(role, "editTakeoffRules")) return { ok: false, error: "Only Full Access can change the size rules." };

  const supabase = createClient();
  const db = takeoffClient(supabase);
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: profile } = await supabase.from("profiles").select("full_name, email").eq("id", user?.id ?? "").maybeSingle();
  const who = profile?.full_name || profile?.email || user?.email || "Unknown";

  const current = await loadSizeRules(db);
  const next = { ...current.rules };
  for (const k of Object.keys(DEFAULT_SIZE_RULES) as (keyof SizeRules)[]) {
    const raw = String(formData.get(k) ?? "").replace(/,/g, "").trim();
    if (raw === "") continue;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return { ok: false, error: `${RULE_META[k].label}: enter a number of 0 or more.` };
    next[k] = n;
  }

  const edits = { ...current.edits };
  let changed = 0;
  const at = new Date().toISOString();
  for (const k of Object.keys(next) as (keyof SizeRules)[]) {
    if (next[k] === current.rules[k]) continue;
    changed++;
    if (next[k] === DEFAULT_SIZE_RULES[k]) delete edits[k];
    else edits[k] = { by: who, at, was: current.rules[k] };
  }
  if (!changed) return { ok: true, changed: 0 };

  const { error } = await db
    .from("takeoff_size_rules")
    .upsert({ rules: changedRules(next) as never, edits: edits as never, updated_by: user?.id ?? null }, { onConflict: "company_id" });
  if (error) {
    return {
      ok: false,
      error: /takeoff_size_rules|schema cache|does not exist/i.test(error.message)
        ? "Saving rules needs migration 0098_takeoff_size_rules.sql run in Supabase first."
        : error.message,
    };
  }
  revalidatePath("/bd/opportunities/[id]/takeoff", "page");
  return { ok: true, changed };
}

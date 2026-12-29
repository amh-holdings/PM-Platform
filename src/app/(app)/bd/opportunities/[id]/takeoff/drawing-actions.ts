"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";

import { manualQuantity, takeoffFromPdfMeasure, type ManualKind, type PdfMeasure } from "@/lib/geo/pdf-vector";
import { SCOPE_BY_CODE } from "@/lib/geo/scopes";
import { can, toEffectiveRole } from "@/lib/roles";
import { readDbRole } from "@/lib/roles-server";
import { createClient } from "@/lib/supabase/server";
import { TAKEOFF_BUCKET, itemMatchKey } from "@/lib/takeoff";
import type { DocFacts } from "@/lib/takeoff-checks";
import { takeoffClient } from "@/lib/takeoff-db";
import { retireSuperseded, settle, settleDrawings, writeRows } from "@/lib/takeoff-write";

// Takeoff from drawing PDFs: importing what the review job measured, accepting the
// proposed lines, and measuring by hand in the viewer. Same authorization as the rest of
// the takeoff: the true database role, with RLS (0096) underneath.

async function requireBd(): Promise<string | null> {
  const role = toEffectiveRole(await readDbRole());
  return can(role, "viewBD") ? null : "You do not have access to business development.";
}

function paths(opportunityId: string) {
  revalidatePath(`/bd/opportunities/${opportunityId}`);
  revalidatePath(`/bd/opportunities/${opportunityId}/takeoff`);
  revalidatePath(`/bd/opportunities/${opportunityId}/registers`);
}

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

/**
 * Turns every drawing the review job measured into proposed takeoff lines. Proposed
 * lines show on the takeoff page but stay off the bid sheet until someone accepts them,
 * so they never retire an accepted line; they only step aside for a stronger source
 * (a CAD file) that already carries the scope.
 */
export async function importDrawingMeasurements(opportunityId: string): Promise<Result<{ files: number; added: number; updated: number }>> {
  const denied = await requireBd();
  if (denied) return { ok: false, error: denied };
  const supabase = createClient();
  const db = takeoffClient(supabase);

  const { data: sources, error } = await db
    .from("takeoff_sources")
    .select("id, file_name, measure_path, measure_status, doc_superseded_by")
    .eq("opportunity_id", opportunityId)
    .in("measure_status", ["measured", "imported"]);
  if (error) return { ok: false, error: error.message };

  const pending = (sources ?? []).filter((s) => s.measure_status === "measured");
  const fileOf = new Map((sources ?? []).filter((s) => !s.doc_superseded_by).map((s) => [s.id, s.file_name]));
  let added = 0, updated = 0, files = 0;
  const scopes: string[] = [];
  for (const src of pending) {
    // Claim the file first, so two open pages do not import it twice.
    const { data: claimed } = await db
      .from("takeoff_sources")
      .update({ measure_status: "imported" })
      .eq("id", src.id)
      .eq("measure_status", "measured")
      .select("id");
    if (!claimed?.length) continue;
    if (src.doc_superseded_by || !src.measure_path) {
      await db.from("takeoff_sources").update({ measure_note: "A newer revision replaces this drawing; its measurements were not added." }).eq("id", src.id);
      continue;
    }
    if (!src.measure_path.startsWith(`${opportunityId}/`)) continue;
    try {
      const { data: blob, error: dlError } = await supabase.storage.from(TAKEOFF_BUCKET).download(src.measure_path);
      if (dlError || !blob) throw new Error(dlError?.message ?? "missing measurement file");
      const measure = JSON.parse(await blob.text()) as PdfMeasure;
      const { rows, warnings } = takeoffFromPdfMeasure(measure);
      const written = await writeRows(db, opportunityId, rows, {
        source: { id: src.id, kind: "pdf_vector", fileName: src.file_name },
        computation: { method: "pdf_vector", engine: "pdf_measure", parser_version: measure.version },
        needsReview: true,
        matchOnCadLayer: true,
        extra: (r) => {
          const row = r as (typeof rows)[number];
          return { page: row.page, ft_per_in: row.ftPerIn, scale_text: row.scaleText, cad_layer: row.cadLayer };
        },
      });
      if (!written.ok) throw new Error(written.error);
      added += written.added;
      updated += written.updated;
      files++;
      scopes.push(...written.scopes);
      await settle(db, opportunityId, { id: src.id, kind: "pdf_vector" }, written.scopes, {
        onlyFresh: true,
        except: (i) => i.source_kind === "pdf_vector",
      });
      const counted = rows.filter((r) => r.scope && r.isPayItem).length;
      const note = [`${counted} quantit${counted === 1 ? "y" : "ies"} proposed from the drawing.`, ...warnings].join(" ");
      await db.from("takeoff_sources").update({ measure_note: note.slice(0, 2000) }).eq("id", src.id);
    } catch (err) {
      await db
        .from("takeoff_sources")
        .update({ measure_status: "failed", measure_note: `Could not add the measurements: ${err instanceof Error ? err.message : String(err)}`.slice(0, 2000) })
        .eq("id", src.id);
    }
  }
  if (scopes.length) await settleDrawings(db, opportunityId, scopes, fileOf);
  await retireSuperseded(db, opportunityId, (sources ?? []).filter((s) => s.doc_superseded_by).map((s) => s.id));
  if (files) paths(opportunityId);
  return { ok: true, files, added, updated };
}

/**
 * Accepting a proposed line puts it on the bid. It then competes like any measured line:
 * a size estimate or a printed quantity for the same scope steps aside.
 */
export async function acceptTakeoffItems(opportunityId: string, ids: string[]): Promise<Result<{ accepted: number }>> {
  const denied = await requireBd();
  if (denied) return { ok: false, error: denied };
  if (!ids.length) return { ok: true, accepted: 0 };
  const supabase = createClient();
  const db = takeoffClient(supabase);
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: items, error } = await db
    .from("takeoff_items")
    .update({ needs_review: false, reviewed_by: user?.id ?? null, reviewed_at: new Date().toISOString() })
    .eq("opportunity_id", opportunityId)
    .eq("needs_review", true)
    .in("id", ids)
    .select("id, scope_code, is_pay_item, computation");
  if (error) return { ok: false, error: error.message };
  for (const item of (items ?? []).filter((i) => i.is_pay_item)) {
    const c = (item.computation ?? {}) as { source_id?: string; source_kind?: string };
    if (!c.source_id || !c.source_kind) continue;
    await settle(db, opportunityId, { id: c.source_id, kind: c.source_kind }, [item.scope_code], {
      // Drawings were settled against each other on import; hand measurements add up.
      except: (i) => i.source_kind === c.source_kind && i.source_id !== c.source_id,
    });
  }
  paths(opportunityId);
  return { ok: true, accepted: items?.length ?? 0 };
}

export type ManualInput = {
  opportunityId: string;
  sourceId: string;
  page: number;
  ftPerIn: number;
  kind: ManualKind;
  points: [number, number][];
  scopeCode: string;
  label: string;
};

/**
 * A quantity measured by clicking on a PDF sheet. It is accepted as made (a person took
 * it) and counts against weaker sources for its scope. Lines measured by hand add up,
 * so a fence measured on two sheets is one fence.
 */
export async function saveManualMeasurement(input: ManualInput): Promise<Result<{ quantity: number; unit: string }>> {
  const denied = await requireBd();
  if (denied) return { ok: false, error: denied };
  const scope = SCOPE_BY_CODE.get(input.scopeCode);
  if (!scope) return { ok: false, error: "Choose what this measures." };
  const pts = (input.points ?? [])
    .filter((p) => Array.isArray(p) && p.length === 2 && p.every((v) => Number.isFinite(v)))
    .slice(0, 5000) as [number, number][];
  const needs = scope.unit === "EA" ? "count" : scope.unit === "LF" ? "line" : "area";
  if (input.kind !== needs) {
    return { ok: false, error: `${scope.label} is carried in ${scope.unit}; use the ${needs === "count" ? "Count" : needs === "line" ? "Length" : "Area"} tool.` };
  }
  const measured = manualQuantity(input.kind, pts, Number(input.ftPerIn));
  if (!measured || !(measured.quantity > 0)) return { ok: false, error: "Nothing measured yet. Set the scale and click the points." };
  const quantity = scope.unit === "AC" ? measured.quantity / 43_560 : measured.quantity;

  const supabase = createClient();
  const db = takeoffClient(supabase);
  const { data: src } = await db
    .from("takeoff_sources")
    .select("id, file_name, kind")
    .eq("id", input.sourceId)
    .eq("opportunity_id", input.opportunityId)
    .maybeSingle();
  if (!src || src.kind !== "pdf") return { ok: false, error: "That PDF is not on this bid." };
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const name = input.label.trim().slice(0, 120) || `Measured by hand, sheet ${input.page}`;
  const geometry =
    input.kind === "line"
      ? { type: "LineString", coordinates: pts }
      : input.kind === "area"
        ? { type: "Polygon", coordinates: [[...pts, pts[0]]] }
        : { type: "MultiPoint", coordinates: pts };
  const { data: layer, error: layerError } = await db
    .from("takeoff_layers")
    .insert({ source_id: src.id, name, cad_layer: null, geometry_type: geometry.type, feature_count: input.kind === "count" ? pts.length : 1 })
    .select("id")
    .single();
  if (layerError || !layer) return { ok: false, error: layerError?.message ?? "Could not save the measurement." };
  const { error: featureError } = await db.from("takeoff_features").insert({
    layer_id: layer.id,
    geojson: geometry as never,
    properties: { crs: "pdf-page-points", page: input.page, ft_per_in: input.ftPerIn } as never,
  });
  if (featureError) return { ok: false, error: featureError.message };

  // Lines measured by hand carry their own source id, so they compete with the drawing's
  // automatic lines on the same PDF instead of adding to them.
  const manualSource = `manual:${src.id}`;
  const { error: itemError } = await db.from("takeoff_items").insert({
    opportunity_id: input.opportunityId,
    layer_id: layer.id,
    match_key: itemMatchKey(scope.code, `manual ${randomUUID()}`),
    scope_code: scope.code,
    label: scope.label,
    unit: scope.unit,
    derived_quantity: quantity,
    is_pay_item: scope.isPayItem,
    computation: {
      source_id: manualSource,
      pdf_source_id: src.id,
      source_kind: "pdf_manual",
      source_file: src.file_name,
      method: "pdf_manual",
      page: input.page,
      ft_per_in: input.ftPerIn,
      tool: input.kind,
      points: pts.length,
      measured_by: user?.id ?? null,
      confidence: "high",
    } as never,
  });
  if (itemError) return { ok: false, error: itemError.message };
  if (scope.isPayItem) {
    await settle(db, input.opportunityId, { id: manualSource, kind: "pdf_manual" }, [scope.code], {
      except: (i) => i.source_kind === "pdf_manual",
    });
  }
  paths(input.opportunityId);
  return { ok: true, quantity, unit: scope.unit };
}

export type OverlayShape = {
  itemId: string;
  label: string;
  layer: string;
  page: number;
  kind: "line" | "area" | "points";
  /** PDF points on the sheet. */
  pts: [number, number][];
  manual: boolean;
  proposed: boolean;
  counted: boolean;
};

/** What has been measured on a PDF, drawn back over its sheets, plus the scales found. */
export async function drawingOverlay(
  opportunityId: string,
  sourceId: string,
): Promise<Result<{ shapes: OverlayShape[]; sheets: { page: number; ft_per_in: number; scale_text: string }[]; status: string | null; note: string | null }>> {
  const denied = await requireBd();
  if (denied) return { ok: false, error: denied };
  const db = takeoffClient(createClient());
  const { data: src } = await db
    .from("takeoff_sources")
    .select("id, doc_facts, measure_status, measure_note")
    .eq("id", sourceId)
    .eq("opportunity_id", opportunityId)
    .maybeSingle();
  if (!src) return { ok: false, error: "That file is not on this bid." };
  const sheets = ((src.doc_facts ?? {}) as DocFacts).sheets ?? [];

  const { data: layers } = await db.from("takeoff_layers").select("id, name").eq("source_id", src.id);
  const layerIds = (layers ?? []).map((l) => l.id);
  if (!layerIds.length) return { ok: true, shapes: [], sheets, status: src.measure_status, note: src.measure_note };
  const { data: items } = await db
    .from("takeoff_items")
    .select("id, label, layer_id, is_pay_item, needs_review, computation")
    .eq("opportunity_id", opportunityId)
    .in("layer_id", layerIds);
  const itemByLayer = new Map((items ?? []).map((i) => [i.layer_id, i]));
  const withItems = layerIds.filter((id) => itemByLayer.has(id));
  if (!withItems.length) return { ok: true, shapes: [], sheets, status: src.measure_status, note: src.measure_note };
  const { data: features } = await db.from("takeoff_features").select("layer_id, geojson, properties").in("layer_id", withItems).limit(6000);
  const layerName = new Map((layers ?? []).map((l) => [l.id, l.name]));

  const shapes: OverlayShape[] = [];
  for (const f of features ?? []) {
    const item = itemByLayer.get(f.layer_id)!;
    const props = (f.properties ?? {}) as { crs?: string; page?: number; ft_per_in?: number };
    const k = props.crs === "pdf-sheet-feet" && props.ft_per_in ? 72 / props.ft_per_in : props.crs === "pdf-page-points" ? 1 : null;
    if (!k || !props.page) continue;
    const g = f.geojson as { type: string; coordinates: unknown };
    const conv = (c: unknown) => (c as number[][]).map(([x, y]) => [x * k, y * k] as [number, number]);
    const read: Record<string, () => [OverlayShape["kind"], [number, number][]]> = {
      LineString: () => ["line", conv(g.coordinates)],
      Polygon: () => ["area", conv((g.coordinates as unknown[])[0])],
      MultiPoint: () => ["points", conv(g.coordinates)],
      Point: () => ["points", conv([g.coordinates])],
    };
    if (!read[g.type]) continue;
    const [kind, pts] = read[g.type]();
    const method = ((item.computation ?? {}) as { method?: string }).method;
    shapes.push({
      itemId: item.id,
      label: item.label,
      layer: layerName.get(f.layer_id) ?? "",
      page: props.page,
      kind,
      pts,
      manual: method === "pdf_manual",
      proposed: item.needs_review === true,
      counted: item.is_pay_item,
    });
  }
  return { ok: true, shapes, sheets, status: src.measure_status, note: src.measure_note };
}

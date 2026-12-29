import "server-only";

import type { Feature } from "geojson";

import type { ValidationIssue } from "@/lib/geo/dedupe";
import type { Scope } from "@/lib/geo/scopes";
import { itemMatchKey, planItems, settleScopes, SOURCE_LABEL } from "@/lib/takeoff";
import type { TakeoffClient } from "@/lib/takeoff-db";

/** One measured layer, from any reader (KML, DXF, printed PDF, PDF line work). */
export type WritableRow = {
  layerName: string;
  cadLayer: string | null;
  geometryType: string | null;
  featureCount: number;
  scope: Scope | null;
  confidence: "high" | "medium" | "none";
  quantity: number;
  isPayItem: boolean;
  issues: ValidationIssue[];
  naiveQuantity: number | null;
  features: Array<Feature | { geometry: unknown; properties?: unknown }>;
};

export type WriteOptions = {
  source: { id: string; kind: string; fileName: string };
  /** Computation fields every line from this read carries (method, engine, parser...). */
  computation: Record<string, unknown>;
  /** Lines a person still has to accept before they reach the bid. */
  needsReview?: boolean;
  /** Match on the full CAD layer instead of the display name (PDF sheets with xrefs). */
  matchOnCadLayer?: boolean;
  /** Extra per-row computation, e.g. the sheet it was measured on. */
  extra?: (row: WritableRow) => Record<string, unknown>;
};

const FEATURE_CHUNK = 500;

/**
 * Layers, shapes and quantities for one read file. A revised file updates the line it
 * matches and leaves any override standing; it never adds a second copy of a quantity.
 */
export async function writeRows(
  db: TakeoffClient,
  opportunityId: string,
  rows: WritableRow[],
  opts: WriteOptions,
): Promise<{ ok: true; added: number; updated: number; scopes: string[] } | { ok: false; error: string }> {
  const incoming = [];
  for (const row of rows) {
    const { data: layer, error: layerError } = await db
      .from("takeoff_layers")
      .insert({
        source_id: opts.source.id,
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
      .map((f) => ({ layer_id: layer.id, geojson: f.geometry as never, properties: (f.properties ?? {}) as never }));
    for (let i = 0; i < features.length; i += FEATURE_CHUNK) {
      const { error } = await db.from("takeoff_features").insert(features.slice(i, i + FEATURE_CHUNK));
      if (error) return { ok: false, error: error.message };
    }

    if (row.scope) {
      incoming.push({
        matchKey: itemMatchKey(row.scope.code, opts.matchOnCadLayer && row.cadLayer ? row.cadLayer : row.layerName),
        derivedQuantity: row.quantity,
        layerId: layer.id,
        scope: row.scope,
        isPayItem: row.isPayItem,
        computation: {
          source_id: opts.source.id,
          source_kind: opts.source.kind,
          source_file: opts.source.fileName,
          ...opts.computation,
          confidence: row.confidence,
          features_kept: row.featureCount,
          duplicates_removed: row.issues.filter((i) => i.kind === "exact_duplicate").length,
          naive_quantity: row.naiveQuantity,
          issues: row.issues,
          ...(opts.extra ? opts.extra(row) : {}),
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
  const review = opts.needsReview ? { needs_review: true, reviewed_by: null, reviewed_at: null } : {};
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
          ...review,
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
        ...review,
      });
      if (error) return { ok: false, error: error.message };
      added++;
    }
  }
  return { ok: true, added, updated, scopes: incoming.filter((r) => r.isPayItem).map((r) => r.scope.code) };
}

export type SettleItem = {
  id: string;
  scope_code: string;
  is_pay_item: boolean;
  source_id: string | null;
  source_kind: string | null;
  derived: number;
  computation: Record<string, unknown>;
};

async function countedItems(db: TakeoffClient, opportunityId: string, scopes: string[]): Promise<SettleItem[]> {
  const { data } = await db
    .from("takeoff_items")
    .select("id, scope_code, is_pay_item, computation, derived_quantity")
    .eq("opportunity_id", opportunityId)
    .eq("is_pay_item", true)
    .in("scope_code", Array.from(new Set(scopes)));
  return (data ?? []).map((i) => {
    const c = (i.computation ?? {}) as { source_id?: string; source_kind?: string; method?: string };
    return {
      id: i.id,
      scope_code: i.scope_code,
      is_pay_item: i.is_pay_item,
      source_id: c.source_id ?? null,
      source_kind: c.source_kind ?? (c.method === "from_size" ? "size" : null),
      derived: Number(i.derived_quantity ?? 0),
      computation: c as Record<string, unknown>,
    };
  });
}

async function retire(db: TakeoffClient, items: SettleItem[], list: { id: string; by: string }[]) {
  for (const r of list) {
    const item = items.find((i) => i.id === r.id);
    if (!item) continue;
    await db
      .from("takeoff_items")
      .update({ is_pay_item: false, computation: { ...item.computation, replaced_by: r.by } as never })
      .eq("id", r.id);
  }
}

/**
 * One source counts per scope (settleScopes in src/lib/takeoff.ts): CAD over map files
 * over PDF over spreadsheet over size, and the newer of two of the same kind. Lines that
 * stop counting stay on the page, marked with what replaced them.
 *
 * `except` keeps some lines out of the contest: lines measured by hand add up across
 * sheets (a fence measured in two pieces is one fence), so they never retire each other.
 */
export async function settle(
  db: TakeoffClient,
  opportunityId: string,
  fresh: { id: string; kind: string },
  scopes: string[],
  opts: {
    except?: (item: SettleItem) => boolean;
    /** Proposed lines may step aside for a stronger source but never retire another line. */
    onlyFresh?: boolean;
  } = {},
) {
  if (!scopes.length) return;
  const items = await countedItems(db, opportunityId, scopes);
  const contest = opts.except ? items.filter((i) => i.source_id === fresh.id || !opts.except!(i)) : items;
  const { retire: list } = settleScopes(contest, fresh, scopes);
  const mine = new Set(items.filter((i) => i.source_id === fresh.id).map((i) => i.id));
  await retire(db, items, opts.onlyFresh ? list.filter((r) => mine.has(r.id)) : list);
}

/** Lines from files a newer revision replaced stop counting. */
export async function retireSuperseded(db: TakeoffClient, opportunityId: string, supersededIds: string[]) {
  if (!supersededIds.length) return;
  const { data } = await db
    .from("takeoff_items")
    .select("id, scope_code, is_pay_item, computation, derived_quantity")
    .eq("opportunity_id", opportunityId)
    .eq("is_pay_item", true);
  const ids = new Set(supersededIds);
  for (const i of data ?? []) {
    const c = (i.computation ?? {}) as Record<string, unknown>;
    const src = String(c.pdf_source_id ?? c.source_id ?? "");
    if (!ids.has(src)) continue;
    await db
      .from("takeoff_items")
      .update({ is_pay_item: false, computation: { ...c, replaced_by: "newer revision of the drawing" } as never })
      .eq("id", i.id);
  }
}

/**
 * Between two current drawing PDFs that both draw a scope, the larger measurement
 * counts: an overall site plan shows the whole fence, a partial or background sheet
 * shows a piece. Both stay on the page; the smaller says which file replaced it.
 */
export async function settleDrawings(db: TakeoffClient, opportunityId: string, scopes: string[], fileOf: Map<string, string>) {
  if (!scopes.length) return;
  const items = (await countedItems(db, opportunityId, scopes)).filter((i) => i.source_kind === "pdf_vector");
  const list: { id: string; by: string }[] = [];
  for (const scope of Array.from(new Set(scopes))) {
    const bySource = new Map<string, SettleItem[]>();
    for (const i of items.filter((x) => x.scope_code === scope && x.source_id)) {
      bySource.set(i.source_id!, [...(bySource.get(i.source_id!) ?? []), i]);
    }
    if (bySource.size < 2) continue;
    const totals = Array.from(bySource.entries()).map(([id, lines]) => ({ id, lines, total: lines.reduce((t, l) => t + l.derived, 0) }));
    const keep = totals.reduce((a, b) => (b.total > a.total ? b : a));
    for (const t of totals) {
      if (t === keep) continue;
      for (const l of t.lines) list.push({ id: l.id, by: `larger ${SOURCE_LABEL.pdf_vector} measurement on ${fileOf.get(keep.id) ?? "another sheet"}` });
    }
  }
  await retire(db, items, list);
}

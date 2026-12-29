// Takeoff on a BD bid: site files in, bid quantities out. Pure - no Supabase -
// so the upload action and the test script share one definition of "the same
// line". The measuring engine itself is src/lib/geo, moved unchanged from the
// estimating app on 2026-12-10.

/**
 * Every row the platform creates carries a company. There is one company
 * today; the column is here so adding more later is a policy change, not a
 * data migration. This is AHC's id in the estimating app, kept the same so the
 * two line up.
 */
export const AHC_COMPANY_ID = "f27015e7-3d35-427b-b384-27c3c8fbd600";

/**
 * What makes two quantities "the same line" across uploads: the scope and the
 * layer it was measured from. A revised fence file (Fence R1 -> R2) keeps its
 * CAD layer, so it lands on the same key and updates in place.
 */
export function itemMatchKey(scopeCode: string, layerName: string): string {
  return `${scopeCode}|${layerName.trim().replace(/\s+/g, " ").toLowerCase()}`;
}

export type IncomingItem = {
  matchKey: string;
  derivedQuantity: number;
};

export type ItemPlan<T extends IncomingItem> =
  | { kind: "insert"; row: T }
  | { kind: "update"; id: string; row: T; previousDerived: number | null };

/**
 * Re-import plan. A line already on the bid gets its measured quantity
 * replaced and keeps the estimator's override; a new line is inserted. Nothing
 * is deleted: a scope missing from a revised file stays, with its old source
 * shown, because silently dropping a quantity from a bid is worse than an
 * extra line someone can see and remove.
 *
 * Two layers in one upload with the same key are summed onto one line, so a
 * file that splits a fence across two placemark groups never double-books.
 */
export function planItems<T extends IncomingItem>(
  existing: { id: string; match_key: string; derived_quantity: number | string | null }[],
  incoming: T[],
): ItemPlan<T>[] {
  const merged = new Map<string, T>();
  for (const row of incoming) {
    const prior = merged.get(row.matchKey);
    merged.set(
      row.matchKey,
      prior ? { ...prior, derivedQuantity: prior.derivedQuantity + row.derivedQuantity } : row,
    );
  }
  const byKey = new Map(existing.map((e) => [e.match_key, e]));
  return Array.from(merged.values()).map((row) => {
    const hit = byKey.get(row.matchKey);
    return hit
      ? {
          kind: "update" as const,
          id: hit.id,
          row,
          previousDerived: hit.derived_quantity == null ? null : Number(hit.derived_quantity),
        }
      : { kind: "insert" as const, row };
  });
}

/** Quantities carry their unit; 3,202.5 LF and 16.11 AC need different precision. */
export function formatQuantity(value: number | string | null, unit: string): string {
  const n = value == null ? 0 : Number(value);
  const decimals = unit === "AC" ? 2 : unit === "EA" ? 0 : 1;
  return `${new Intl.NumberFormat("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(n)} ${unit}`;
}

export const TAKEOFF_BUCKET = "takeoff-files";

/** Storage path for an original site file: {opportunity}/{uuid}-{safe name}. */
export function takeoffStoragePath(opportunityId: string, fileId: string, fileName: string): string {
  return `${opportunityId}/${fileId}-${fileName.replace(/[^\w.\- ]+/g, "_")}`;
}

// ------------------------------------------------------------- one source per scope

/**
 * Several files can measure the same scope: the KMZ, the CAD file and an engineer's
 * sheet all have the fence. Within one file, lines add up (silt fence + super silt fence
 * are both E&S). Across files they are the same work measured twice, so for each scope
 * one source counts: the most precise kind, and between two of the same kind the newer.
 */
export const SOURCE_RANK: Record<string, number> = {
  dxf: 5,
  kml: 4,
  kmz: 4,
  shapefile: 4,
  geojson: 4,
  // Measured by hand on a PDF sheet, then measured automatically from a PDF's CAD
  // layers, then quantities printed on a PDF as text.
  pdf_manual: 3.6,
  pdf_vector: 3.5,
  pdf: 3,
  spreadsheet: 2,
  size: 1,
};

export const SOURCE_LABEL: Record<string, string> = {
  dxf: "CAD",
  kml: "KML",
  kmz: "KMZ",
  shapefile: "shapefile",
  geojson: "GeoJSON",
  pdf_manual: "hand-measured PDF",
  pdf_vector: "PDF drawing",
  pdf: "PDF",
  spreadsheet: "spreadsheet",
  size: "size estimate",
};

export type CountedItem = {
  id: string;
  scope_code: string;
  is_pay_item: boolean;
  source_id: string | null;
  source_kind: string | null;
};

/**
 * After an upload, which lines stop counting. `fresh` is the source just read (the
 * newest). For each scope it brought in: an older line from a weaker-or-equal source is
 * retired; if a stronger source already carries the scope, the new lines are the ones
 * that step aside.
 */
export function settleScopes(
  items: CountedItem[],
  fresh: { id: string; kind: string },
  scopes: string[],
): { retire: { id: string; by: string }[] } {
  const rank = (k: string | null) => SOURCE_RANK[k ?? ""] ?? 0;
  const retire: { id: string; by: string }[] = [];
  for (const scope of Array.from(new Set(scopes))) {
    const counted = items.filter((i) => i.scope_code === scope && i.is_pay_item);
    const mine = counted.filter((i) => i.source_id === fresh.id);
    const others = counted.filter((i) => i.source_id !== fresh.id);
    if (!mine.length || !others.length) continue;
    const strongest = others.reduce((a, b) => (rank(b.source_kind) > rank(a.source_kind) ? b : a));
    if (rank(strongest.source_kind) > rank(fresh.kind)) {
      const by = SOURCE_LABEL[strongest.source_kind ?? ""] ?? "another file";
      for (const i of mine) retire.push({ id: i.id, by });
    } else {
      const by = SOURCE_LABEL[fresh.kind] ?? "a newer file";
      for (const i of others) retire.push({ id: i.id, by });
    }
  }
  return { retire };
}

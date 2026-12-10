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

import type { Feature } from 'geojson';
import { takeoffFromShapes, type DxfLayerRow, type Shape } from './dxf';

/**
 * Takeoff from a drawing PDF's own line work. The review job on Phil's Mac
 * (scripts/bd/pdf_measure.py) reads each layer of a CAD-exported PDF into shapes in
 * feet, using the scale printed in the title block; this file turns those shapes into
 * takeoff rows through the same engine as a DXF (takeoffFromShapes), so a fence is
 * measured the same way whichever file it came from.
 *
 * Pure: the import action and the tests share it.
 */

export type MeasuredShape = {
  layer: string;
  kind: 'line' | 'area' | 'point';
  /** Sheet coordinates in feet: PDF points x (ft per paper inch / 72), y pointing down. */
  pts: [number, number][];
  length: number;
  area: number;
  /** Read from a hatch fill (a gravel road) rather than drawn edges. */
  hatched?: boolean;
  width_ft?: number;
  /** One small patch on a symbol layer. */
  symbol?: boolean;
};

export type MeasuredPage = {
  page: number;
  width_pt: number;
  height_pt: number;
  scale_ft_per_in?: number;
  scale_text?: string;
  scales: { ft_per_in: number; text: string; labelled: boolean }[];
  shapes: MeasuredShape[];
  layers: { name: string; paths: number; shapes: number; hatched: boolean; duplicates_removed: number }[];
  note?: string;
};

export type PdfMeasure = {
  version: string;
  status: 'measured' | 'no_layers' | 'no_scale' | 'failed';
  note: string;
  pages: MeasuredPage[];
  warnings: string[];
};

export type PdfVectorRow = DxfLayerRow & { page: number; ftPerIn: number; scaleText: string };

/** Features kept per row for the overlay; a module layout has thousands of shapes. */
export const MAX_FEATURES_PER_ROW = 2000;

function toShape(s: MeasuredShape): Shape | null {
  if (!s.pts?.length) return null;
  const pts = s.pts.map(([x, y]) => ({ x, y }));
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const p of pts) {
    a = Math.min(a, p.x);
    b = Math.min(b, p.y);
    c = Math.max(c, p.x);
    d = Math.max(d, p.y);
  }
  return { layer: s.layer, kind: s.kind, pts, length: Number(s.length) || 0, area: Number(s.area) || 0, bbox: [a, b, c, d] };
}

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

/**
 * Rows for every measured sheet. A layer drawn on more than one sheet (an overall plan
 * and its enlargements) is counted once, from the sheet where it measures largest; the
 * others are named on the row so a plan split by match lines can be overridden.
 */
export function takeoffFromPdfMeasure(m: PdfMeasure): { rows: PdfVectorRow[]; warnings: string[] } {
  const warnings = [...(m.warnings ?? [])];
  const all: PdfVectorRow[] = [];
  for (const page of m.pages ?? []) {
    if (!page.scale_ft_per_in || !page.shapes?.length) continue;
    const ftPerIn = page.scale_ft_per_in;
    const scaleText = page.scale_text ?? `1" = ${ftPerIn}'`;
    const shapes = page.shapes.map(toShape).filter((s): s is Shape => !!s);
    const hatchedLayers = new Map<string, MeasuredShape[]>();
    const dupes = new Map(page.layers?.map((l) => [l.name, l.duplicates_removed]) ?? []);
    for (const s of page.shapes) if (s.hatched) hatchedLayers.set(s.layer, [...(hatchedLayers.get(s.layer) ?? []), s]);
    const { rows, warnings: w } = takeoffFromShapes(shapes);
    warnings.push(...w.map((x) => `Sheet ${page.page}: ${x}`));
    for (const row of rows) {
      const hatched = hatchedLayers.get(row.cadLayer);
      if (row.scope && hatched?.length) {
        const width = hatched.reduce((t, s) => t + (s.width_ft ?? 0), 0) / hatched.length;
        row.issues.unshift({
          kind: 'note',
          featureIndex: -1,
          detail: `Read from the hatch fill (${fmt(hatched.reduce((t, s) => t + s.area, 0))} SF, about ${width.toFixed(0)} ft wide). Check the length against the plan.`,
        });
      }
      const removed = dupes.get(row.cadLayer) ?? 0;
      if (row.scope && removed > 0) {
        row.issues.push({ kind: 'note', featureIndex: -1, detail: `${removed} shape${removed === 1 ? '' : 's'} drawn twice, counted once.` });
      }
      const features: Feature[] = row.features.slice(0, MAX_FEATURES_PER_ROW).map((f) => ({
        ...f,
        properties: { ...(f.properties ?? {}), crs: 'pdf-sheet-feet', page: page.page, ft_per_in: ftPerIn },
      }));
      if (row.features.length > MAX_FEATURES_PER_ROW) {
        row.issues.push({ kind: 'note', featureIndex: -1, detail: `${fmt(row.features.length)} shapes measured; the first ${fmt(MAX_FEATURES_PER_ROW)} are kept for the drawing overlay.` });
      }
      all.push({ ...row, features, page: page.page, ftPerIn, scaleText });
    }
  }

  const byLayer = new Map<string, PdfVectorRow[]>();
  for (const r of all) byLayer.set(r.cadLayer, [...(byLayer.get(r.cadLayer) ?? []), r]);
  const rows: PdfVectorRow[] = [];
  for (const group of Array.from(byLayer.values())) {
    const keep = group.reduce((a, b) => (b.quantity > a.quantity ? b : a));
    keep.issues.unshift({ kind: 'note', featureIndex: -1, detail: `Measured on sheet ${keep.page} at ${keep.scaleText}.` });
    const others = group.filter((r) => r !== keep && r.scope);
    if (others.length && keep.scope) {
      keep.issues.push({
        kind: 'note',
        featureIndex: -1,
        detail: `Also drawn on sheet${others.length === 1 ? '' : 's'} ${others.map((r) => r.page).join(', ')} (smaller, not added). If the plan is split by match lines, override with the total.`,
      });
    }
    rows.push(keep);
  }
  return { rows, warnings };
}

// ------------------------------------------------------------ measured by hand

export type ManualKind = 'line' | 'area' | 'count';

/**
 * A quantity measured by clicking on a PDF sheet in the viewer. Points are PDF points
 * (1/72 in on the sheet); ftPerIn is the drawing scale (75 for 1" = 75').
 */
export function manualQuantity(kind: ManualKind, pts: [number, number][], ftPerIn: number): { quantity: number; unit: 'LF' | 'SF' | 'AC' | 'EA' } | null {
  if (kind === 'count') return pts.length ? { quantity: pts.length, unit: 'EA' } : null;
  if (!(ftPerIn > 0) || pts.length < 2) return null;
  const k = ftPerIn / 72;
  if (kind === 'line') {
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    return { quantity: len * k, unit: 'LF' };
  }
  if (pts.length < 3) return null;
  let twice = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    twice += x1 * y2 - x2 * y1;
  }
  return { quantity: (Math.abs(twice) / 2) * k * k, unit: 'SF' };
}

/** The scale from two clicked points and the real distance between them. */
export function scaleFromKnownLength(a: [number, number], b: [number, number], feet: number): number | null {
  const pt = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!(pt > 0) || !(feet > 0)) return null;
  return (feet / pt) * 72;
}

/** Converts a measured SF area to the unit a scope is carried in. */
export function inScopeUnit(quantity: number, from: 'LF' | 'SF' | 'AC' | 'EA', to: string): number | null {
  if (from === to) return quantity;
  if (from === 'SF' && to === 'AC') return quantity / 43_560;
  if (from === 'SF' && to === 'LF') return null;
  return null;
}

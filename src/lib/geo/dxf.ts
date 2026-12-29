import DxfParser from 'dxf-parser';
import type { Feature, Geometry } from 'geojson';
import type { ValidationIssue } from './dedupe';
import { SQFT_PER_ACRE } from './measure';
import { classifyLayer, type Scope } from './scopes';

/**
 * CAD takeoff from a DXF (AutoCAD: Save As DXF). Written against the Kimley-Horn
 * Sweet Spring civil base, IFP R0 (2025-07-03), which shows the three traps every
 * engineer's drawing sets:
 *
 *  1. The layer legend lives in model space. KH's standards key sits ~12,000 ft from the
 *     site with a sample of every layer: a 181 ft fence line, 408 ft road boxes, a gate,
 *     two inverter pads, and every "-P1" / "-P2" phase variant. Summed naively it adds a
 *     phantom fence, a second gate and extra pads. The site is found as the cluster of
 *     geometry holding the largest real area, and everything outside it is set aside
 *     and reported, never silently dropped.
 *  2. No units. $INSUNITS is 0 ("unitless") although the coordinates are Virginia State
 *     Plane feet. Read as feet, the limits of disturbance measure 12.96 AC - exactly the
 *     disturbed area on the cover sheet - so feet is the right default, stated as an
 *     assumption on the upload.
 *  3. Roads are drawn as outlines, not centerlines. Their perimeter is twice the road.
 *     The centerline is estimated from the outline's area and perimeter and labelled so.
 *
 * Measurement is planar in drawing units. State plane grid distance is within a few
 * hundredths of a percent of ground distance at site scale, below anything a bid sees.
 */

export type Pt = { x: number; y: number };

export type Shape = {
  layer: string;
  kind: 'line' | 'area' | 'point';
  pts: Pt[];
  length: number;
  area: number;
  bbox: [number, number, number, number];
  blockName?: string;
};

export type DxfLayerRow = {
  layerName: string;
  cadLayer: string;
  geometryType: string;
  featureCount: number;
  scope: Scope | null;
  confidence: 'high' | 'medium' | 'none';
  unit: string | null;
  quantity: number;
  isPayItem: boolean;
  issues: ValidationIssue[];
  naiveQuantity: number | null;
  features: Feature[];
};

export type DxfResult = {
  rows: DxfLayerRow[];
  warnings: string[];
  unitsLabel: string;
};

// $INSUNITS -> feet per drawing unit. 0 (unitless) is read as feet; see trap 2.
const UNIT_TO_FT: Record<number, { ft: number; label: string }> = {
  1: { ft: 1 / 12, label: 'inches' },
  2: { ft: 1, label: 'feet' },
  4: { ft: 1 / 304.8, label: 'millimeters' },
  5: { ft: 1 / 30.48, label: 'centimeters' },
  6: { ft: 1 / 0.3048, label: 'meters' },
  21: { ft: 1200 / 3937 / 0.3048, label: 'US survey feet' },
};

// Layers that are never work: annotation, labels, title blocks, viewports, layer 0.
const NON_WORK_LAYER = /(^0$|anno|nplt|labl|label|text|\bdim|title|tblk|border|viewport|vport|defpoints|hatch|htch|grid|xref|^g-|north.?arrow|leader)/i;

/** "C-ROAD-TEMP-P2" -> "C-ROAD-TEMP", "C-EROS-SILT-PI" -> "C-EROS-SILT". */
export function phaseBase(layer: string): string {
  return layer.replace(/[-_ ](P|PH|PHASE)[-_ ]?(\d+|I{1,3}|IV)$/i, '');
}

/** "xESC-SITE - 113684006$0$C-EROS-SILT" -> "C-EROS-SILT". Bound and unbound xrefs. */
export function baseLayerName(layer: string): string {
  return layer.split(/[$|]/).pop()!.trim();
}

// ------------------------------------------------------------------ geometry

function bboxOf(pts: Pt[]): [number, number, number, number] {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const p of pts) {
    if (p.x < a) a = p.x;
    if (p.y < b) b = p.y;
    if (p.x > c) c = p.x;
    if (p.y > d) d = p.y;
  }
  return [a, b, c, d];
}

function pathLength(pts: Pt[], closed: boolean): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  if (closed && pts.length > 2) {
    const a = pts[pts.length - 1], b = pts[0];
    len += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return len;
}

function shoelace(pts: Pt[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    s += p.x * q.y - q.x * p.y;
  }
  return Math.abs(s) / 2;
}

/** Polyline vertices with bulges (arc segments) expanded into short chords. */
function expandBulges(v: Array<{ x: number; y: number; bulge?: number }>, closed: boolean): Pt[] {
  const out: Pt[] = [];
  const n = v.length;
  const segs = closed ? n : n - 1;
  for (let i = 0; i < n; i++) {
    out.push({ x: v[i].x, y: v[i].y });
    if (i >= segs) continue;
    const bulge = v[i].bulge ?? 0;
    if (!bulge) continue;
    const a = v[i], b = v[(i + 1) % n];
    const theta = 4 * Math.atan(bulge);
    const chord = Math.hypot(b.x - a.x, b.y - a.y);
    if (!chord) continue;
    const r = chord / (2 * Math.sin(theta / 2));
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const h = r * Math.cos(theta / 2);
    // Center sits to the left of a->b for a positive bulge.
    const ux = -(b.y - a.y) / chord, uy = (b.x - a.x) / chord;
    const cx = mx + ux * h, cy = my + uy * h;
    const a0 = Math.atan2(a.y - cy, a.x - cx);
    const steps = 12;
    for (let k = 1; k < steps; k++) {
      const t = a0 + (theta * k) / steps;
      out.push({ x: cx + Math.abs(r) * Math.cos(t), y: cy + Math.abs(r) * Math.sin(t) });
    }
  }
  return out;
}

function arcPoints(cx: number, cy: number, r: number, start: number, end: number): Pt[] {
  let sweep = end - start;
  if (sweep <= 0) sweep += Math.PI * 2;
  const steps = Math.max(8, Math.ceil((sweep / (Math.PI * 2)) * 48));
  return Array.from({ length: steps + 1 }, (_, k) => {
    const t = start + (sweep * k) / steps;
    return { x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) };
  });
}

// dxf-parser's entity shapes, as far as this file reads them.
type DxfEntity = {
  type: string;
  layer: string;
  vertices?: Array<{ x: number; y: number; bulge?: number }>;
  shape?: boolean;
  center?: Pt;
  radius?: number;
  startAngle?: number;
  endAngle?: number;
  position?: Pt;
  name?: string;
  controlPoints?: Pt[];
  fitPoints?: Pt[];
};

function toShape(e: DxfEntity, k: number): Shape | null {
  const scale = (pts: Pt[]) => pts.map((p) => ({ x: p.x * k, y: p.y * k }));
  const make = (kind: Shape['kind'], raw: Pt[], closed: boolean, extra: Partial<Shape> = {}): Shape => {
    const pts = scale(raw);
    return {
      layer: e.layer,
      kind,
      pts,
      length: kind === 'point' ? 0 : pathLength(pts, closed),
      area: kind === 'area' ? shoelace(pts) : 0,
      bbox: bboxOf(pts),
      ...extra,
    };
  };

  switch (e.type) {
    case 'LWPOLYLINE':
    case 'POLYLINE': {
      const v = e.vertices ?? [];
      if (v.length < 2) return null;
      const first = v[0], last = v[v.length - 1];
      const closed = !!e.shape || (v.length > 2 && first.x === last.x && first.y === last.y);
      return make(closed ? 'area' : 'line', expandBulges(v, closed), closed);
    }
    case 'LINE': {
      const v = e.vertices ?? [];
      return v.length >= 2 ? make('line', v.slice(0, 2), false) : null;
    }
    case 'ARC':
      if (!e.center || !e.radius) return null;
      return make('line', arcPoints(e.center.x, e.center.y, e.radius, e.startAngle ?? 0, e.endAngle ?? Math.PI * 2), false);
    case 'CIRCLE':
      if (!e.center || !e.radius) return null;
      return make('area', arcPoints(e.center.x, e.center.y, e.radius, 0, Math.PI * 2).slice(0, -1), true);
    case 'SPLINE': {
      const p = e.fitPoints?.length ? e.fitPoints : e.controlPoints;
      return p && p.length >= 2 ? make('line', p, false) : null;
    }
    case 'INSERT':
    case 'POINT':
      if (!e.position) return null;
      return make('point', [e.position], false, { blockName: e.name });
    default:
      return null; // text, dimensions, hatches: never quantities
  }
}

// ------------------------------------------------------------------ the site

/**
 * Groups shapes whose boxes sit within `gap` feet of each other, and returns the group
 * holding the largest real area: the site. The legend, title blocks and stray objects
 * far off in model space land in other groups.
 */
function siteMembers(shapes: Shape[], gap: number): Set<number> {
  const n = shapes.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  // Iterative with path compression: a module layout links thousands of shapes in one chain.
  const find = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r];
    while (parent[i] !== r) {
      const next = parent[i];
      parent[i] = r;
      i = next;
    }
    return r;
  };
  const order = shapes.map((_, i) => i).sort((a, b) => shapes[a].bbox[0] - shapes[b].bbox[0]);
  // Sweep on x so only boxes that can touch are compared.
  for (let ii = 0; ii < n; ii++) {
    const a = shapes[order[ii]].bbox;
    for (let jj = ii + 1; jj < n; jj++) {
      const b = shapes[order[jj]].bbox;
      if (b[0] > a[2] + gap) break;
      if (b[1] <= a[3] + gap && a[1] <= b[3] + gap) {
        const ra = find(order[ii]), rb = find(order[jj]);
        if (ra !== rb) parent[ra] = rb;
      }
    }
  }
  let best = -1, bestArea = -1;
  shapes.forEach((s, i) => {
    if (s.kind === 'area' && s.area > bestArea) {
      bestArea = s.area;
      best = i;
    }
  });
  if (best < 0) return new Set(shapes.map((_, i) => i));
  const root = find(best);
  return new Set(shapes.map((_, i) => i).filter((i) => find(i) === root));
}

function inside(inner: [number, number, number, number], outer: [number, number, number, number]): boolean {
  return inner[0] >= outer[0] && inner[1] >= outer[1] && inner[2] <= outer[2] && inner[3] <= outer[3];
}

/** Outermost shapes only: a pad drawn as an outline plus an inner symbol is one pad. */
function outermost(shapes: Shape[]): Shape[] {
  // Grid index of the areas, so a layout of 10,000 modules is not compared pair by pair.
  // An area that could hold a shape covers that shape's first corner, so only the areas
  // listed in that corner's cell are candidates.
  const areas = shapes.map((s, i) => ({ s, i })).filter((x) => x.s.kind === 'area');
  if (areas.length < 200) {
    return shapes.filter(
      (s, i) => !shapes.some((o, j) => j !== i && o.kind === 'area' && o.area > s.area && inside(s.bbox, o.bbox)),
    );
  }
  const widths = areas.map((x) => Math.max(x.s.bbox[2] - x.s.bbox[0], x.s.bbox[3] - x.s.bbox[1])).sort((a, b) => a - b);
  const cell = Math.max(1, widths[Math.floor(widths.length / 2)] * 4);
  const grid = new Map<string, number[]>();
  const big: number[] = [];
  for (const { s, i } of areas) {
    const [x0, y0, x1, y1] = s.bbox.map((v) => Math.floor(v / cell));
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 400) {
      big.push(i);
      continue;
    }
    for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
      const key = gx + ',' + gy;
      const list = grid.get(key);
      if (list) list.push(i);
      else grid.set(key, [i]);
    }
  }
  return shapes.filter((s, i) => {
    const key = Math.floor(s.bbox[0] / cell) + ',' + Math.floor(s.bbox[1] / cell);
    const holds = (j: number) => j !== i && shapes[j].area > s.area && inside(s.bbox, shapes[j].bbox);
    return !(grid.get(key) ?? []).some(holds) && !big.some(holds);
  });
}

/** Centerline of a road drawn as an outline: the rectangle with this area and perimeter. */
export function outlineCenterline(perimeter: number, area: number): number {
  const s = perimeter / 2;
  const disc = s * s - 4 * area;
  return disc > 0 ? (s + Math.sqrt(disc)) / 2 : s / 2;
}

const OUTLINE_SCOPES = new Set(['ROAD']);
const SYMBOL_SCOPES = new Set(['STORM_PIPE']);

function quantityOf(scope: Scope, shapes: Shape[]): { quantity: number; notes: string[] } {
  const notes: string[] = [];
  const lines = shapes.filter((s) => s.kind === 'line');
  const areas = outermost(shapes.filter((s) => s.kind === 'area'));
  const points = shapes.filter((s) => s.kind === 'point');

  if (scope.unit === 'LF') {
    let q = lines.reduce((t, s) => t + s.length, 0);
    // Pipe drawn only as end sections / culvert symbols: there is no run to measure.
    if (SYMBOL_SCOPES.has(scope.code) && !lines.length) {
      const symbols = areas.length + points.length;
      notes.push(`Only symbols on this layer (${symbols} end section${symbols === 1 ? '' : 's'} or culvert marks), no pipe runs. Take the pipe length from the plan or profile.`);
      return { quantity: 0, notes };
    }
    if (lines.length && areas.length && !OUTLINE_SCOPES.has(scope.code)) {
      notes.push(`${areas.length} closed symbol${areas.length === 1 ? '' : 's'} on this layer (end sections, markers) not counted as run.`);
      return { quantity: q, notes };
    }
    for (const a of areas) {
      if (OUTLINE_SCOPES.has(scope.code)) {
        const c = outlineCenterline(a.length, a.area);
        notes.push(
          `Drawn as an outline (${Math.round(a.length).toLocaleString('en-US')} ft around, ${(a.area / SQFT_PER_ACRE).toFixed(2)} AC). Centerline estimated at ${Math.round(c).toLocaleString('en-US')} LF; check it against the plan.`,
        );
        q += c;
      } else {
        q += a.length;
      }
    }
    return { quantity: q, notes };
  }
  if (scope.unit === 'AC' || scope.unit === 'SF') {
    const sqft = areas.reduce((t, s) => t + s.area, 0);
    if (lines.length) notes.push(`${lines.length} open line${lines.length === 1 ? '' : 's'} on this layer can't enclose an area and were not counted.`);
    return { quantity: scope.unit === 'AC' ? sqft / SQFT_PER_ACRE : sqft, notes };
  }
  if (scope.unit === 'EA') {
    const loose = points.filter((p) => !areas.some((a) => inside(p.bbox, a.bbox)));
    return { quantity: areas.length + loose.length, notes };
  }
  return { quantity: 0, notes };
}

function toFeature(s: Shape, layer: string): Feature {
  const coords = s.pts.map((p) => [p.x, p.y]);
  const geometry: Geometry =
    s.kind === 'point'
      ? { type: 'Point', coordinates: coords[0] }
      : s.kind === 'area'
        ? { type: 'Polygon', coordinates: [[...coords, coords[0]]] }
        : { type: 'LineString', coordinates: coords };
  return {
    type: 'Feature',
    geometry,
    // Drawing coordinates in feet, not WGS84. The DXF carries no coordinate system.
    properties: { layer, crs: 'dxf-drawing-feet', block: s.blockName ?? null },
  };
}

// ------------------------------------------------------------------ entry point

export function parseDxfTakeoff(text: string): DxfResult {
  const warnings: string[] = [];
  let dxf: { header?: Record<string, unknown>; entities?: DxfEntity[] } | null;
  try {
    dxf = new DxfParser().parseSync(text) as unknown as typeof dxf;
  } catch (err) {
    throw new Error(`Could not read that DXF: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!dxf?.entities?.length) return { rows: [], warnings: ['No drawing objects found in that DXF.'], unitsLabel: 'unknown' };

  const insunits = Number(dxf.header?.['$INSUNITS'] ?? 0);
  const unit = UNIT_TO_FT[insunits];
  const k = unit?.ft ?? 1;
  const unitsLabel = unit ? unit.label : 'feet (assumed)';
  if (!unit) {
    warnings.push(
      'The drawing has no units set, so it was read as feet. Check one known length (the fence or the disturbed area on the cover sheet) before using these numbers.',
    );
  }

  const shapes: Shape[] = [];
  for (const e of dxf.entities) {
    const s = toShape(e, k);
    if (s) shapes.push(s);
  }
  const fromShapes = takeoffFromShapes(shapes);
  return { rows: fromShapes.rows, warnings: [...warnings, ...fromShapes.warnings], unitsLabel };
}

/**
 * Shapes in feet -> one row per layer: drop non-work layers, keep the site cluster,
 * classify each layer and measure it. Shared by the DXF upload and PDF drawings
 * (src/lib/geo/pdf-vector.ts), so a fence measures the same way from either.
 */
export function takeoffFromShapes(shapes: Shape[]): { rows: DxfLayerRow[]; warnings: string[] } {
  const warnings: string[] = [];
  const work = shapes.filter((s) => !NON_WORK_LAYER.test(baseLayerName(s.layer)));
  const site = siteMembers(work, 1000);
  const setAside = work.length - site.size;

  const byLayer = new Map<string, { all: Shape[]; site: Shape[] }>();
  work.forEach((s, i) => {
    const entry = byLayer.get(s.layer) ?? { all: [], site: [] };
    entry.all.push(s);
    if (site.has(i)) entry.site.push(s);
    byLayer.set(s.layer, entry);
  });

  const rows: DxfLayerRow[] = [];
  let legendOnlyLayers = 0;
  for (const [layer, group] of Array.from(byLayer.entries())) {
    if (!group.site.length) {
      legendOnlyLayers++;
      continue;
    }
    const base = baseLayerName(layer);
    const hasArea = group.site.some((s) => s.kind === 'area');
    const hasLine = group.site.some((s) => s.kind === 'line');
    const hasPoint = group.site.some((s) => s.kind === 'point');
    const tries = [hasLine && 'LineString', hasArea && 'Polygon', hasPoint && 'Point'].filter(Boolean) as string[];
    let geometryType = tries[0] ?? 'Point';
    let { scope, confidence } = classifyLayer(base, base, geometryType);
    for (const t of tries.slice(1)) {
      if (scope) break;
      ({ scope, confidence } = classifyLayer(base, base, t));
      geometryType = t;
    }

    const issues: ValidationIssue[] = [];
    let quantity = 0;
    let naiveQuantity: number | null = null;
    if (scope) {
      const real = quantityOf(scope, group.site);
      quantity = real.quantity;
      for (const detail of real.notes) issues.push({ kind: 'note', featureIndex: -1, detail });
      const outside = group.all.length - group.site.length;
      if (outside) {
        // What adding up every object on the layer, legend included, would have given.
        const extra = group.all
          .filter((s) => !group.site.includes(s))
          .reduce((t, s) => t + (scope.unit === 'LF' ? s.length : scope.unit === 'EA' ? 1 : s.area / (scope.unit === 'AC' ? SQFT_PER_ACRE : 1)), 0);
        if (extra > 0) naiveQuantity = quantity + extra;
        issues.push({
          kind: 'outside_site',
          featureIndex: -1,
          detail: `Set aside ${outside} object${outside === 1 ? '' : 's'} on this layer drawn away from the site (legend samples or a detail).`,
        });
      }
      // Blocks on a line or area layer, e.g. the gates on C-FENCE.
      if (scope.unit !== 'EA') {
        const blocks = new Map<string, number>();
        // "*U64" and friends are AutoCAD's anonymous blocks: internal, never a name to show.
        for (const s of group.site) {
          if (s.kind !== 'point' || !s.blockName || s.blockName.startsWith('*')) continue;
          const name = baseLayerName(s.blockName);
          blocks.set(name, (blocks.get(name) ?? 0) + 1);
        }
        for (const [name, n] of Array.from(blocks.entries())) {
          issues.push({ kind: 'note', featureIndex: -1, detail: `Also on this layer: ${n} x ${name}.` });
        }
      }
    }

    rows.push({
      layerName: base,
      cadLayer: layer,
      geometryType,
      featureCount: group.site.length,
      scope,
      confidence,
      unit: scope?.unit ?? null,
      quantity,
      isPayItem: scope?.isPayItem ?? false,
      issues,
      naiveQuantity,
      features: group.site.map((s) => toFeature(s, layer)),
    });
  }

  // Phase plans (E&S Phase I / II) repeat work on "-P1", "-P2", "-PI" copies of a layer.
  // The base layer is the quantity; a phase copy is shown, flagged, and not added. With
  // no base layer the largest phase copy stands in for it.
  const groups = new Map<string, DxfLayerRow[]>();
  for (const r of rows) {
    if (!r.scope) continue;
    const key = phaseBase(r.layerName);
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  for (const [key, members] of Array.from(groups.entries())) {
    if (members.length < 2 && phaseBase(members[0].layerName) === members[0].layerName) continue;
    const keep =
      members.find((r) => r.layerName === key) ??
      members.reduce((a, b) => (b.quantity > a.quantity ? b : a));
    for (const r of members) {
      if (r === keep) continue;
      r.isPayItem = false;
      r.issues.push({
        kind: 'note',
        featureIndex: -1,
        detail: `Phase copy of ${keep.layerName}; not added so the work is not counted twice. Override it if this phase is extra work.`,
      });
    }
  }

  if (setAside) {
    warnings.push(
      `Set aside ${setAside} object${setAside === 1 ? '' : 's'} drawn away from the site, on ${legendOnlyLayers} layer${legendOnlyLayers === 1 ? '' : 's'} that appear only there. These are usually the layer legend or a detail, not work.`,
    );
  }
  return { rows, warnings };
}

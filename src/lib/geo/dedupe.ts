import { createHash } from 'node:crypto';
import type { Feature, Geometry, Position } from 'geojson';
import { geometryAreaM2, geometryLengthM } from './measure';

/**
 * Topology validation and duplicate detection.
 *
 * This module exists because of what is actually in real client data. Measured against
 * the Sweet Springs RFP package:
 *
 *   - Survey Area.kml contains the SAME 15-point polygon twice, byte identical.
 *     Naive sum: 128.09 AC. Truth: 64.04 AC. A 100% overstatement.
 *   - Sweet Spring Property.kml and Jennings Property.kml are the same 117.79 AC parcel
 *     with DIFFERENT vertex sets - the landowner name and the project name for one field.
 *     Exact hashing does not catch this; only geometric comparison does.
 *   - Easement.kml has a placemark with an empty MultiGeometry.
 *
 * Geodesic vs planar math is a 0.073% correction on this site. These defects are 100%.
 * That ratio is why dedupe runs before measurement, not after.
 */

const GRID = 1e-7; // ~1.1 cm at the equator. Absorbs float noise, preserves real distinctions.

function snap(n: number): number {
  return Math.round(n / GRID) * GRID;
}

function snapPositions(coords: unknown): unknown {
  if (typeof coords === 'number') return snap(coords);
  if (Array.isArray(coords)) return coords.map(snapPositions);
  return coords;
}

/**
 * Stable identity hash for a geometry. Equivalent in spirit to
 * md5(ST_AsBinary(ST_SnapToGrid(geom, 1e-7))) in PostGIS, which is what the server-side
 * pipeline uses once geometry lands in the database.
 */
export function geometryHash(g: Geometry | null): string | null {
  if (!g || !('coordinates' in g) && g.type !== 'GeometryCollection') return null;
  const payload =
    g.type === 'GeometryCollection'
      ? { t: g.type, g: g.geometries.map((s) => geometryHash(s)) }
      : { t: g.type, c: snapPositions((g as { coordinates: unknown }).coordinates) };
  return createHash('md5').update(JSON.stringify(payload)).digest('hex');
}

export type ValidationIssue =
  | { kind: 'empty_geometry'; featureIndex: number; detail: string }
  | { kind: 'exact_duplicate'; featureIndex: number; duplicateOf: number; detail: string }
  | { kind: 'near_duplicate'; featureIndex: number; duplicateOf: number; detail: string }
  | { kind: 'degenerate'; featureIndex: number; detail: string }
  // CAD (dxf.ts): geometry set aside as off-site, and plain notes on how a number was made.
  | { kind: 'outside_site'; featureIndex: number; detail: string }
  | { kind: 'note'; featureIndex: number; detail: string };

export type DedupeResult = {
  kept: Feature[];
  issues: ValidationIssue[];
  /** What a naive sum would have produced, for the "we caught this" message in the UI. */
  naive: { lengthFt: number; areaAcres: number };
};

function positionsOf(g: Geometry): Position[] {
  const out: Position[] = [];
  const walk = (c: unknown) => {
    if (Array.isArray(c) && typeof c[0] === 'number') {
      out.push(c as Position);
      return;
    }
    if (Array.isArray(c)) c.forEach(walk);
  };
  if ('coordinates' in g) walk((g as { coordinates: unknown }).coordinates);
  return out;
}

function centroid(g: Geometry): Position | null {
  const pts = positionsOf(g);
  if (pts.length === 0) return null;
  const sum = pts.reduce<[number, number]>((a, p) => [a[0] + p[0]!, a[1] + p[1]!], [0, 0]);
  return [sum[0] / pts.length, sum[1] / pts.length];
}

/**
 * Near-duplicate detection for the Property/Jennings case: same parcel, different vertices.
 * Two features are near-duplicates when their measures agree within tolerance AND their
 * centroids are within a few metres. Deliberately conservative - it only ever raises a
 * flag for human review, it never silently drops a feature.
 */
function isNearDuplicate(a: Feature, b: Feature): boolean {
  if (!a.geometry || !b.geometry) return false;
  if (a.geometry.type !== b.geometry.type) return false;

  const areaA = geometryAreaM2(a.geometry);
  const areaB = geometryAreaM2(b.geometry);
  const lenA = geometryLengthM(a.geometry);
  const lenB = geometryLengthM(b.geometry);

  const measureA = areaA > 0 ? areaA : lenA;
  const measureB = areaB > 0 ? areaB : lenB;
  if (measureA === 0 || measureB === 0) return false;

  const ratio = Math.abs(measureA - measureB) / Math.max(measureA, measureB);
  if (ratio > 0.005) return false; // measures must agree within 0.5%

  const ca = centroid(a.geometry);
  const cb = centroid(b.geometry);
  if (!ca || !cb) return false;
  const dLon = (ca[0]! - cb[0]!) * 111_320 * Math.cos((ca[1]! * Math.PI) / 180);
  const dLat = (ca[1]! - cb[1]!) * 110_540;
  return Math.hypot(dLon, dLat) < 5; // centroids within 5 m
}

export function dedupeFeatures(features: Feature[]): DedupeResult {
  const issues: ValidationIssue[] = [];
  const kept: Feature[] = [];
  const byHash = new Map<string, number>();

  let naiveLenM = 0;
  let naiveAreaM2 = 0;

  features.forEach((f, i) => {
    if (!f.geometry) {
      issues.push({
        kind: 'empty_geometry',
        featureIndex: i,
        detail: 'Placemark has no geometry. Skipped.',
      });
      return;
    }

    const pts = positionsOf(f.geometry);
    if (pts.length === 0) {
      issues.push({
        kind: 'empty_geometry',
        featureIndex: i,
        detail: 'Geometry contains no coordinates. Skipped.',
      });
      return;
    }

    naiveLenM += geometryLengthM(f.geometry);
    naiveAreaM2 += geometryAreaM2(f.geometry);

    const hash = geometryHash(f.geometry);
    if (hash && byHash.has(hash)) {
      issues.push({
        kind: 'exact_duplicate',
        featureIndex: i,
        duplicateOf: byHash.get(hash)!,
        detail: 'Identical geometry already present in this layer. Counted once.',
      });
      return;
    }
    if (hash) byHash.set(hash, i);

    const near = kept.findIndex((k) => isNearDuplicate(k, f));
    if (near >= 0) {
      issues.push({
        kind: 'near_duplicate',
        featureIndex: i,
        duplicateOf: near,
        detail:
          'Geometry matches another feature in size and position but has different vertices. Likely the same parcel under two names. Review before including.',
      });
      // Kept, but flagged. Dropping silently would be worse than a visible warning.
    }

    kept.push(f);
  });

  return {
    kept,
    issues,
    naive: {
      lengthFt: naiveLenM / 0.3048,
      areaAcres: (naiveAreaM2 * (1 / 0.3048) * (1 / 0.3048)) / 43_560,
    },
  };
}

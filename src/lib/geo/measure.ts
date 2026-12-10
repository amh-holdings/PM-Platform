import { Geodesic } from 'geographiclib-geodesic';
import type { Feature, Geometry, Position } from 'geojson';

/**
 * Measurement on the WGS84 ellipsoid.
 *
 * Verified against the Sweet Springs corpus: a spherical/equirectangular approximation
 * differs from the ellipsoid by only ~0.073% on a 1,600 ft site (about 2 LF on a 3,200 LF
 * fence). So accuracy is not why this module exists in this form - defensibility is. When
 * a number goes on a $4M bid, "we solved it on the ellipsoid" is an answer; "we
 * approximated the Earth as flat near a latitude we picked" is not.
 *
 * The real error source is topology, not trigonometry. See dedupe.ts.
 */

const geod = Geodesic.WGS84;

export const M_TO_FT = 1 / 0.3048;
export const SQM_TO_SQFT = M_TO_FT * M_TO_FT;
export const SQFT_PER_ACRE = 43_560;
/** US survey foot. Differs from the international foot by 2 ppm - irrelevant for area,
 *  but 23 ft of position error against an 11.48M ftUS false easting. Never hardcode 0.3048
 *  when reprojecting state plane data; carry the unit factor from the .prj. */
export const US_SURVEY_FOOT_M = 1200 / 3937;

export type Quantity = { value: number; unit: 'LF' | 'SF' | 'AC' | 'EA' };

/** Geodesic distance between two lon/lat positions, in metres. */
export function distanceM(a: Position, b: Position): number {
  const r = geod.Inverse(a[1]!, a[0]!, b[1]!, b[0]!);
  return r.s12 ?? 0;
}

/** Geodesic length of a lon/lat ring or line, in metres. */
export function lineLengthM(coords: Position[]): number {
  let total = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    total += distanceM(coords[i]!, coords[i + 1]!);
  }
  return total;
}

/**
 * Geodesic area of a closed lon/lat ring, in square metres (always positive).
 * PolygonArea accumulates the ellipsoidal area directly, which is the same algorithm
 * PostGIS ST_Area(geography) uses.
 */
export function ringAreaM2(ring: Position[]): number {
  const poly = geod.Polygon(false);
  // A GeoJSON ring repeats its first point as its last; PolygonArea closes implicitly.
  const pts = isClosed(ring) ? ring.slice(0, -1) : ring;
  for (const p of pts) poly.AddPoint(p[1]!, p[0]!);
  const r = poly.Compute(false, true);
  return Math.abs(r.area ?? 0);
}

function isClosed(ring: Position[]): boolean {
  if (ring.length < 2) return false;
  const a = ring[0]!;
  const b = ring[ring.length - 1]!;
  return a[0] === b[0] && a[1] === b[1];
}

/**
 * Signed-area of polygon rings, subtracting interior rings (holes).
 *
 * ESRI shapefiles orient rings the OPPOSITE way from RFC 7946 (ESRI: clockwise outer,
 * counter-clockwise holes). We therefore do not infer hole-ness from winding order -
 * GeoJSON Polygon semantics say ring[0] is the exterior and the rest are holes, and the
 * shapefile reader is responsible for emitting that shape. Inferring from winding is how
 * holes silently become positive area.
 */
export function polygonAreaM2(rings: Position[][]): number {
  if (rings.length === 0) return 0;
  const outer = ringAreaM2(rings[0]!);
  const holes = rings.slice(1).reduce((sum, r) => sum + ringAreaM2(r), 0);
  return Math.max(0, outer - holes);
}

export function geometryLengthM(g: Geometry): number {
  switch (g.type) {
    case 'LineString':
      return lineLengthM(g.coordinates);
    case 'MultiLineString':
      return g.coordinates.reduce((s, l) => s + lineLengthM(l), 0);
    case 'Polygon':
      return g.coordinates.reduce((s, r) => s + lineLengthM(r), 0);
    case 'MultiPolygon':
      return g.coordinates.reduce(
        (s, poly) => s + poly.reduce((t, r) => t + lineLengthM(r), 0),
        0,
      );
    case 'GeometryCollection':
      return g.geometries.reduce((s, sub) => s + geometryLengthM(sub), 0);
    default:
      return 0;
  }
}

export function geometryAreaM2(g: Geometry): number {
  switch (g.type) {
    case 'Polygon':
      return polygonAreaM2(g.coordinates);
    case 'MultiPolygon':
      return g.coordinates.reduce((s, poly) => s + polygonAreaM2(poly), 0);
    case 'GeometryCollection':
      return g.geometries.reduce((s, sub) => s + geometryAreaM2(sub), 0);
    default:
      return 0;
  }
}

export function geometryCount(g: Geometry): number {
  switch (g.type) {
    case 'Point':
      return 1;
    case 'MultiPoint':
      return g.coordinates.length;
    case 'GeometryCollection':
      return g.geometries.reduce((s, sub) => s + geometryCount(sub), 0);
    default:
      return 0;
  }
}

export const toFeet = (m: number) => m * M_TO_FT;
export const toAcres = (m2: number) => (m2 * SQM_TO_SQFT) / SQFT_PER_ACRE;
export const toSquareFeet = (m2: number) => m2 * SQM_TO_SQFT;

/** Measure a feature in every applicable unit. Callers pick which one the scope needs. */
export function measureFeature(f: Feature): {
  lengthFt: number;
  areaAcres: number;
  areaSqFt: number;
  count: number;
} {
  if (!f.geometry) {
    return { lengthFt: 0, areaAcres: 0, areaSqFt: 0, count: 0 };
  }
  const m = geometryLengthM(f.geometry);
  const m2 = geometryAreaM2(f.geometry);
  return {
    lengthFt: toFeet(m),
    areaAcres: toAcres(m2),
    areaSqFt: toSquareFeet(m2),
    count: geometryCount(f.geometry),
  };
}

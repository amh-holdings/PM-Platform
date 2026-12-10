import proj4 from 'proj4';
import type { Feature, Geometry, Position } from 'geojson';

/**
 * Reprojection driven by the .prj WKT that ships alongside a shapefile.
 *
 * The Sweet Springs .prj is ESRI WKT1 for NAD83_NSRS2007_Virginia_South_ftUS with NO
 * AUTHORITY tag, so there is no EPSG code to look up. proj4 parses the WKT parameters
 * directly, which is why the WKT is stored verbatim rather than resolved to a code.
 *
 * The unit factor matters more than it looks. US survey foot vs international foot differs
 * by 2 ppm - irrelevant for area, but applied to Virginia South's false easting of
 * 11,482,916.667 ftUS it is a 23 ft position error. Never hardcode 0.3048.
 */

const WGS84 = 'EPSG:4326';

export type CrsInfo = {
  wkt: string | null;
  label: string;
  isGeographic: boolean;
};

export function describeCrs(wkt: string | null): CrsInfo {
  if (!wkt) {
    return { wkt: null, label: 'Unknown (assuming WGS84)', isGeographic: true };
  }
  const projName = /PROJCS\["([^"]+)"/.exec(wkt)?.[1];
  const geogName = /GEOGCS\["([^"]+)"/.exec(wkt)?.[1];
  const units = Array.from(wkt.matchAll(/UNIT\["([^"]+)"/g)).pop()?.[1];
  const label = projName
    ? `${projName}${units ? ` (${units})` : ''}`
    : (geogName ?? 'Unknown');
  return { wkt, label, isGeographic: !projName };
}

function mapPositions(g: Geometry, fn: (p: Position) => Position): Geometry {
  switch (g.type) {
    case 'Point':
      return { ...g, coordinates: fn(g.coordinates) };
    case 'MultiPoint':
    case 'LineString':
      return { ...g, coordinates: g.coordinates.map(fn) };
    case 'MultiLineString':
    case 'Polygon':
      return { ...g, coordinates: g.coordinates.map((r) => r.map(fn)) };
    case 'MultiPolygon':
      return { ...g, coordinates: g.coordinates.map((p) => p.map((r) => r.map(fn))) };
    case 'GeometryCollection':
      return { ...g, geometries: g.geometries.map((sub) => mapPositions(sub, fn)) };
    default:
      return g;
  }
}

/**
 * Reproject a feature into WGS84. Z values are preserved: shapefiles here are PolygonZ,
 * and while KML elevation is garbage (CAD z=0 exports produce -2.35e-05), shapefile Z is
 * real survey data worth keeping for later contour work.
 */
export function toWgs84(feature: Feature, sourceWkt: string | null): Feature {
  if (!sourceWkt) return feature;
  const info = describeCrs(sourceWkt);
  if (info.isGeographic) return feature;
  if (!feature.geometry) return feature;

  const transform = proj4(sourceWkt, WGS84);
  const geometry = mapPositions(feature.geometry, (p) => {
    const [x, y] = transform.forward([p[0]!, p[1]!]);
    return p.length > 2 ? [x!, y!, p[2]!] : [x!, y!];
  });

  return { ...feature, geometry };
}

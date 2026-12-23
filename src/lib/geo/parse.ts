import { DOMParser } from '@xmldom/xmldom';
import { kml as kmlToGeoJson } from '@tmcw/togeojson';
import { unzipSync, strFromU8 } from 'fflate';
import type { Feature, FeatureCollection } from 'geojson';

/**
 * Ingest client geospatial files into a normalized WGS84 FeatureCollection.
 *
 * Everything downstream assumes EPSG:4326, so reprojection happens here and only here.
 */

export type SourceKind = 'kml' | 'kmz' | 'shapefile' | 'geojson' | 'dxf' | 'pdf' | 'spreadsheet' | 'document';

export type ParsedLayer = {
  /** Layer name as found in the file. */
  name: string;
  /**
   * The originating file name. Load-bearing for classification: real client KMLs often
   * carry a useless feature <name>. "Sweet Spring Property.kml" holds a parcel exported
   * from county GIS whose name is "Orange" (the county). The filename is the only
   * reliable signal there, so it is preserved rather than used only as a fallback.
   */
  sourceFile: string;
  /**
   * The CAD layer name carried in KML ExtendedData as <SimpleData name="Layer">.
   * These files are ogr2ogr exports from CAD, so this survives and is by far the
   * highest-signal field for auto-mapping a layer to a scope. Most parsers throw it away.
   */
  cadLayer: string | null;
  folderPath: string | null;
  features: Feature[];
};

export type ParseResult = {
  kind: SourceKind;
  layers: ParsedLayer[];
  warnings: string[];
  sourceCrs: string | null;
};

/**
 * Turn a real client filename into something readable.
 * "2. Site Information_2.3 KMZs_Anticipated Tree Clearing.kml" -> "Anticipated Tree Clearing".
 * These files arrive named after their position in the RFP folder tree, and showing that
 * raw next to a bid quantity looks broken.
 */
export function prettyLayerName(fileName: string): string {
  const withoutExt = fileName.replace(/\.[A-Za-z0-9]+$/, '');
  const lastSegment = withoutExt.split('_').pop() ?? withoutExt;
  return (lastSegment.trim() || withoutExt).replace(/\s+/g, ' ');
}

function extractCadLayer(f: Feature): string | null {
  const p = (f.properties ?? {}) as Record<string, unknown>;
  for (const key of ['Layer', 'layer', 'LAYER']) {
    const v = p[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

function featureName(f: Feature, fallback: string): string {
  const p = (f.properties ?? {}) as Record<string, unknown>;
  for (const key of ['name', 'Name', 'NAME']) {
    const v = p[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return fallback;
}

/**
 * Group features into layers by CAD layer first, then by name. Grouping by CAD layer is
 * what makes remembered mappings stable across revisions of the same client's package -
 * "Fence R1" becomes "Fence R2" next round, but the CAD layer stays `Fence`.
 */
function groupIntoLayers(features: Feature[], fallbackName: string): ParsedLayer[] {
  const groups = new Map<string, ParsedLayer>();

  for (const f of features) {
    const cadLayer = extractCadLayer(f);
    const name = cadLayer ?? featureName(f, fallbackName);
    const key = `${cadLayer ?? ''}::${name}`;

    let layer = groups.get(key);
    if (!layer) {
      layer = { name, cadLayer, sourceFile: fallbackName, folderPath: null, features: [] };
      groups.set(key, layer);
    }
    layer.features.push(f);
  }

  return Array.from(groups.values());
}

export function parseKml(xml: string, fallbackName: string): ParseResult {
  const warnings: string[] = [];
  const doc = new DOMParser({
    onError: (level, msg) => {
      if (level === 'error' || level === 'fatalError') warnings.push(`XML ${level}: ${msg}`);
    },
  }).parseFromString(xml, 'text/xml');

  // togeojson types expect a browser Document; @xmldom/xmldom is API-compatible for the
  // subset it uses, so the cast is deliberate rather than a workaround for a real mismatch.
  const fc = kmlToGeoJson(doc as unknown as Document) as FeatureCollection;

  const nullGeom = fc.features.filter((f) => !f.geometry).length;
  if (nullGeom > 0) {
    warnings.push(
      `${nullGeom} placemark${nullGeom === 1 ? '' : 's'} had no geometry and will be skipped.`,
    );
  }

  return {
    kind: 'kml',
    layers: groupIntoLayers(fc.features, fallbackName),
    warnings,
    sourceCrs: 'EPSG:4326',
  };
}

export function parseKmz(buf: Uint8Array, fallbackName: string): ParseResult {
  const files = unzipSync(buf);
  const kmlEntry = Object.keys(files).find((n) => n.toLowerCase().endsWith('.kml'));
  if (!kmlEntry) {
    return { kind: 'kmz', layers: [], warnings: ['KMZ contains no .kml entry.'], sourceCrs: null };
  }
  const result = parseKml(strFromU8(files[kmlEntry]!), fallbackName);
  return { ...result, kind: 'kmz' };
}

export function parseGeoJson(text: string, fallbackName: string): ParseResult {
  const warnings: string[] = [];
  let fc: FeatureCollection;
  try {
    fc = JSON.parse(text) as FeatureCollection;
  } catch (err) {
    return {
      kind: 'geojson',
      layers: [],
      warnings: [`Invalid JSON: ${err instanceof Error ? err.message : 'parse failed'}`],
      sourceCrs: null,
    };
  }
  if (fc.type !== 'FeatureCollection' || !Array.isArray(fc.features)) {
    return { kind: 'geojson', layers: [], warnings: ['Not a GeoJSON FeatureCollection.'], sourceCrs: null };
  }
  // RFC 7946 mandates 4326. A legacy `crs` member is a warning, not a silent reprojection.
  const legacyCrs = (fc as unknown as { crs?: unknown }).crs;
  if (legacyCrs) warnings.push('File declares a legacy CRS member; assuming EPSG:4326.');

  return {
    kind: 'geojson',
    layers: groupIntoLayers(fc.features, fallbackName),
    warnings,
    sourceCrs: 'EPSG:4326',
  };
}

/**
 * Group shapefile sidecars into sets.
 *
 * Real filenames in this corpus contain spaces, commas, parentheses AND periods, e.g.
 * "4. Survey and Studies_4.3 Surveys_Archive_Contracts - ALTA _ Topo (Merestone)_Sweet
 * Spring Topo Boundary.shp". Splitting on "." to find the basename produces garbage, so
 * strip only a recognized trailing GIS extension.
 */
const SIDECAR_EXTS = ['shp', 'shx', 'dbf', 'prj', 'cpg', 'qpj', 'sbn', 'sbx', 'xml'];

export function shapefileBasename(filename: string): string {
  const lower = filename.toLowerCase();
  for (const ext of SIDECAR_EXTS) {
    if (lower.endsWith(`.${ext}`)) return filename.slice(0, -(ext.length + 1));
  }
  return filename;
}

export function groupShapefileSidecars(filenames: string[]): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const name of filenames) {
    const base = shapefileBasename(name);
    const list = groups.get(base) ?? [];
    list.push(name);
    groups.set(base, list);
  }
  return groups;
}

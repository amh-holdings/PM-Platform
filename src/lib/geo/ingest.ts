import { createHash } from 'node:crypto';
import type { Feature } from 'geojson';
import {
  parseKml,
  parseKmz,
  parseGeoJson,
  prettyLayerName,
  type ParseResult,
  type SourceKind,
} from './parse';
import { parseShapefile } from './shapefile';
import { parseDxfTakeoff } from './dxf';
import { dedupeFeatures, type ValidationIssue } from './dedupe';
import { measureFeature } from './measure';
import { classifyLayer, quantityFor, type Scope } from './scopes';

/**
 * The full takeoff pipeline: parse -> classify -> dedupe -> measure -> quantity.
 *
 * Dedupe runs before measurement because on real client data the topology errors are the
 * expensive ones. Sweet Springs overstates its survey area by 100% through a duplicated
 * polygon, while geodesic-vs-planar math is a 0.073% correction.
 */

export type ReviewRow = {
  layerName: string;
  cadLayer: string | null;
  geometryType: string | null;
  featureCount: number;
  scope: Scope | null;
  confidence: 'high' | 'medium' | 'none';
  unit: string | null;
  quantity: number;
  isPayItem: boolean;
  issues: ValidationIssue[];
  /** What a naive sum would have produced, so the UI can show what was avoided. */
  naiveQuantity: number | null;
  features: Feature[];
};

export type IngestResult = {
  kind: SourceKind;
  fileName: string;
  sha256: string;
  sourceCrs: string | null;
  warnings: string[];
  rows: ReviewRow[];
};

export const PARSER_VERSION = '1.0.0';

function extOf(name: string): string {
  return name.slice(name.lastIndexOf('.') + 1).toLowerCase();
}

export function isSupportedGeoFile(name: string): boolean {
  return ['kml', 'kmz', 'geojson', 'json', 'shp', 'zip', 'dxf'].includes(extOf(name));
}

async function parseByKind(
  fileName: string,
  bytes: Uint8Array,
  sidecars?: { dbf?: ArrayBuffer; prj?: string },
): Promise<ParseResult> {
  const ext = extOf(fileName);
  const text = () => new TextDecoder().decode(bytes);
  const ab = () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

  switch (ext) {
    case 'kml':
      return parseKml(text(), fileName);
    case 'kmz':
      return parseKmz(bytes, fileName);
    case 'geojson':
    case 'json':
      return parseGeoJson(text(), fileName);
    case 'shp':
      return parseShapefile(ab(), sidecars?.dbf ?? null, sidecars?.prj ?? null, fileName);
    default:
      return {
        kind: 'kml',
        layers: [],
        warnings: [`Unsupported file type: .${ext}`],
        sourceCrs: null,
      };
  }
}

export async function ingestGeoFile(
  fileName: string,
  bytes: Uint8Array,
  sidecars?: { dbf?: ArrayBuffer; prj?: string },
): Promise<IngestResult> {
  const sha256 = createHash('sha256').update(bytes).digest('hex');

  // CAD is measured in drawing feet with its own site and legend handling (dxf.ts),
  // so it skips the WGS84 parse -> dedupe -> geodesic path below.
  if (extOf(fileName) === 'dxf') {
    const dxf = parseDxfTakeoff(new TextDecoder().decode(bytes));
    return {
      kind: 'dxf',
      fileName,
      sha256,
      sourceCrs: `Drawing units: ${dxf.unitsLabel}`,
      warnings: dxf.warnings,
      rows: dxf.rows,
    };
  }

  const parsed = await parseByKind(fileName, bytes, sidecars);

  const rows: ReviewRow[] = parsed.layers.map((layer) => {
    const geometryType = layer.features.find((f) => f.geometry)?.geometry?.type ?? null;
    const { scope, confidence } = classifyLayer(
      layer.name,
      layer.cadLayer,
      geometryType,
      layer.sourceFile,
    );

    const { kept, issues, naive } = dedupeFeatures(layer.features);

    const measured = kept.reduce(
      (acc, f) => {
        const m = measureFeature(f);
        return {
          lengthFt: acc.lengthFt + m.lengthFt,
          areaAcres: acc.areaAcres + m.areaAcres,
          areaSqFt: acc.areaSqFt + m.areaSqFt,
          count: acc.count + m.count,
        };
      },
      { lengthFt: 0, areaAcres: 0, areaSqFt: 0, count: 0 },
    );

    const unit = scope?.unit ?? null;
    const naiveQuantity =
      unit === 'LF' ? naive.lengthFt : unit === 'AC' ? naive.areaAcres : null;

    return {
      layerName: layer.cadLayer ?? prettyLayerName(layer.sourceFile),
      cadLayer: layer.cadLayer,
      geometryType,
      featureCount: kept.length,
      scope,
      confidence,
      unit,
      quantity: unit ? quantityFor(scope!.unit, measured) : 0,
      isPayItem: scope?.isPayItem ?? false,
      issues,
      naiveQuantity,
      features: kept,
    };
  });

  return {
    kind: parsed.kind,
    fileName,
    sha256,
    sourceCrs: parsed.sourceCrs,
    warnings: parsed.warnings,
    rows,
  };
}

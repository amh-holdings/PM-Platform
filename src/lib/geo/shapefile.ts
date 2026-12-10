import { open } from 'shapefile';
import type { Feature } from 'geojson';
import { toWgs84, describeCrs } from './reproject';
import type { ParseResult } from './parse';

/**
 * Shapefile ingest.
 *
 * The Sweet Springs set is shape type 15 (PolygonZ), not type 5. Parsers that only handle
 * type 5 return nothing at all, silently. The `shapefile` package handles Z/M variants.
 *
 * A companion trap lives in the .dbf: it carries CalcAcre = 23.5056 while the actual
 * geometry measures 25.769 AC, because the attribute was copied from a different file
 * ("Jennings Site.shp"). Trusting precomputed attributes costs 9.6% here. We always
 * measure the geometry and surface any file attribute only as a cross-check.
 */
export async function parseShapefile(
  shp: ArrayBuffer,
  dbf: ArrayBuffer | null,
  prjWkt: string | null,
  fileName: string,
): Promise<ParseResult> {
  const warnings: string[] = [];
  const crs = describeCrs(prjWkt);

  if (!prjWkt) {
    warnings.push(
      'No .prj file was provided, so the coordinate system is unknown. Coordinates are being treated as WGS84, which will be wrong if the file is state plane. Upload the .prj alongside the .shp.',
    );
  }

  const features: Feature[] = [];
  const source = await open(shp, dbf ?? undefined);

  for (;;) {
    const next = await source.read();
    if (next.done) break;
    const feature = next.value as Feature;
    if (!feature?.geometry) continue;
    features.push(toWgs84(feature, prjWkt));
  }

  // Flag stale precomputed area/length attributes so the review UI can show the conflict.
  const attrKeys = ['CalcAcre', 'Shape_Area', 'Shape_Leng', 'ACRES', 'Acres'];
  const hasPrecomputed = features.some((f) =>
    attrKeys.some((k) => (f.properties ?? {})[k] != null),
  );
  if (hasPrecomputed) {
    warnings.push(
      'This file carries precomputed area or length attributes. Quantities below are measured from the geometry, which is authoritative. Compare them if they differ.',
    );
  }

  return {
    kind: 'shapefile',
    layers: [
      {
        name: fileName,
        cadLayer: null,
        sourceFile: fileName,
        folderPath: null,
        features,
      },
    ],
    warnings,
    sourceCrs: crs.label,
  };
}

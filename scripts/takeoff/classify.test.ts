import { describe, it, expect } from './mini-test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseKml } from '@/lib/geo/parse';
import { dedupeFeatures } from '@/lib/geo/dedupe';
import { measureFeature } from '@/lib/geo/measure';
import { classifyLayer, quantityFor } from '@/lib/geo/scopes';

import { CORPUS } from './corpus';
const P = '2. Site Information_2.3 KMZs_';

/** The whole pipeline: parse -> classify -> dedupe -> measure -> quantity. */
function takeoff(file: string) {
  const parsed = parseKml(readFileSync(join(CORPUS, file), 'utf8'), file);
  return parsed.layers.map((layer) => {
    const geometryType = layer.features.find((f) => f.geometry)?.geometry?.type ?? null;
    const { scope, confidence } = classifyLayer(layer.name, layer.cadLayer, geometryType, layer.sourceFile);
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
    return {
      layer: layer.name,
      cadLayer: layer.cadLayer,
      scope,
      confidence,
      quantity: scope ? quantityFor(scope.unit, measured) : 0,
      unit: scope?.unit ?? null,
      isPayItem: scope?.isPayItem ?? false,
      issues,
      naive,
    };
  });
}

describe('layer classification against the real RFP package', () => {
  it('classifies the fenceline as a billable FENCE item in LF', () => {
    const [row] = takeoff(`${P}Sweet Spring_Fenceline.kml`);
    expect(row!.scope?.code).toBe('FENCE');
    expect(row!.unit).toBe('LF');
    expect(row!.isPayItem).toBe(true);
    expect(row!.quantity).toBeGreaterThan(3_180);
    expect(row!.quantity).toBeLessThan(3_220);
  });

  it('uses the CAD layer name from ExtendedData, not just the display name', () => {
    const [row] = takeoff(`${P}Sweet Spring_Fenceline.kml`);
    // These are ogr2ogr CAD exports; the CAD layer is the stable cross-revision key.
    expect(row!.cadLayer).toBeTruthy();
    expect(row!.confidence).toBe('high');
  });

  it('classifies tree clearing as billable CLEAR in acres', () => {
    const [row] = takeoff(`${P}Anticipated Tree Clearing.kml`);
    expect(row!.scope?.code).toBe('CLEAR');
    expect(row!.unit).toBe('AC');
    expect(row!.isPayItem).toBe(true);
    expect(row!.quantity).toBeGreaterThan(16.0);
    expect(row!.quantity).toBeLessThan(16.3);
  });

  it('marks the property boundary as reference, NOT a pay item', () => {
    const [row] = takeoff(`${P}Sweet Spring Property.kml`);
    expect(row!.scope?.code).toBe('BOUNDARY');
    expect(row!.isPayItem).toBe(false);
  });

  it('marks the survey area as reference and still dedupes it', () => {
    const [row] = takeoff(`${P}Sweet Spring_Survey Area.kml`);
    expect(row!.isPayItem).toBe(false);
    expect(row!.quantity).toBeLessThan(65);
    expect(row!.naive.areaAcres).toBeGreaterThan(127);
    expect(row!.issues.some((i) => i.kind === 'exact_duplicate')).toBe(true);
  });

  it('marks the easement as reference', () => {
    const [row] = takeoff(`${P}Easement.kml`);
    expect(row!.scope?.code).toBe('EASEMENT');
    expect(row!.isPayItem).toBe(false);
  });

  it('produces exactly two billable items across the whole package', () => {
    const files = [
      'Sweet Spring_Fenceline.kml',
      'Anticipated Tree Clearing.kml',
      'Sweet Spring Property.kml',
      'Sweet Spring_Survey Area.kml',
      'Easement.kml',
      'Jennings Property.kml',
    ];
    const rows = files.flatMap((f) => takeoff(`${P}${f}`));
    const billable = rows.filter((r) => r.isPayItem);

    // Only fence and clearing are work. Everything else is reference geometry, which is
    // the difference between a useful takeoff and 300 acres of nonsense on a bid.
    expect(billable.map((r) => r.scope?.code).sort()).toEqual(['CLEAR', 'FENCE']);
  });
});

describe('independent cross-checks found in the source data', () => {
  it('agrees with the CAD Shape_Leng attribute to within 0.1%', () => {
    const parsed = parseKml(
      readFileSync(join(CORPUS, `${P}Sweet Spring_Fenceline.kml`), 'utf8'),
      'fenceline',
    );
    const feature = parsed.layers[0]!.features[0]!;

    // The surveyor's own CAD-computed length rides along in the attributes. Our geodesic
    // result is derived independently from the coordinates, so this is a genuine
    // third-party check on the measurement engine rather than a self-consistency test.
    const cadLength = Number((feature.properties ?? {})['Shape_Leng']);
    expect(cadLength).toBeGreaterThan(0);

    const measured = measureFeature(feature).lengthFt;
    expect(Math.abs(measured - cadLength) / cadLength).toBeLessThan(0.001);
  });

  it('confirms Property and Jennings are one parcel via the county GIS OBJECTID', () => {
    const read = (f: string) =>
      parseKml(readFileSync(join(CORPUS, `${P}${f}`), 'utf8'), f).layers[0]!.features[0]!;

    const a = read('Sweet Spring Property.kml');
    const b = read('Jennings Property.kml');

    // Same county parcel record. The near-duplicate detector infers this geometrically;
    // the attributes prove it outright.
    expect((a.properties ?? {})['OBJECTID']).toBe((b.properties ?? {})['OBJECTID']);
    expect((a.properties ?? {})['OWNER']).toBe((b.properties ?? {})['OWNER']);
  });
});

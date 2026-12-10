import { describe, it, expect } from './mini-test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseKml, parseKmz } from '@/lib/geo/parse';
import { dedupeFeatures } from '@/lib/geo/dedupe';
import { measureFeature } from '@/lib/geo/measure';

/**
 * Regression suite pinned to the real Sweet Springs RFP package.
 *
 * This corpus is unusually valuable test data because it contains five distinct
 * real-world defects: a byte-identical duplicate polygon, the same parcel exported twice
 * under two names with different vertices, a stale precomputed area attribute, an empty
 * MultiGeometry, and a PolygonZ shapefile. Every one is a bug class that silently
 * corrupts a bid.
 */

import { CORPUS } from './corpus';

const KMZ_PREFIX = '2. Site Information_2.3 KMZs_';

function loadKml(file: string) {
  return readFileSync(join(CORPUS, file), 'utf8');
}

function totals(features: ReturnType<typeof dedupeFeatures>['kept']) {
  return features.reduce(
    (acc, f) => {
      const m = measureFeature(f);
      return {
        lengthFt: acc.lengthFt + m.lengthFt,
        areaAcres: acc.areaAcres + m.areaAcres,
      };
    },
    { lengthFt: 0, areaAcres: 0 },
  );
}

function pipeline(file: string) {
  const parsed = parseKml(loadKml(file), file);
  const features = parsed.layers.flatMap((l) => l.features);
  const deduped = dedupeFeatures(features);
  return { parsed, deduped, ...totals(deduped.kept) };
}

describe('Sweet Springs takeoff pipeline', () => {
  it('derives fence length matching the human bid within 5%', () => {
    const { lengthFt } = pipeline(`${KMZ_PREFIX}Sweet Spring_Fenceline.kml`);

    // Geodesic on WGS84. The bid workbook says 3,085 LF; we read 3,202 LF (+3.8%),
    // which is the safe direction and plausibly gate openings.
    expect(lengthFt).toBeGreaterThan(3_180);
    expect(lengthFt).toBeLessThan(3_220);

    const BID_QUANTITY = 3_085;
    expect(Math.abs(lengthFt - BID_QUANTITY) / BID_QUANTITY).toBeLessThan(0.05);
  });

  it('derives clearing acreage matching the human bid within 10%', () => {
    const { areaAcres } = pipeline(`${KMZ_PREFIX}Anticipated Tree Clearing.kml`);

    expect(areaAcres).toBeGreaterThan(16.0);
    expect(areaAcres).toBeLessThan(16.3);

    const BID_QUANTITY = 15; // "Clear, chip 15 Acres"
    expect(Math.abs(areaAcres - BID_QUANTITY) / BID_QUANTITY).toBeLessThan(0.1);
  });

  /**
   * The single most important test in the suite. Without dedupe this layer reads
   * 128.09 AC when the truth is 64.04 AC - a 100% overstatement that would go straight
   * onto a bid.
   */
  it('catches the duplicated Survey Area polygon', () => {
    const { deduped, areaAcres } = pipeline(`${KMZ_PREFIX}Sweet Spring_Survey Area.kml`);

    expect(areaAcres).toBeGreaterThan(63.9);
    expect(areaAcres).toBeLessThan(64.2);

    const dupes = deduped.issues.filter((i) => i.kind === 'exact_duplicate');
    expect(dupes).toHaveLength(1);

    // And the naive figure is retained so the UI can show what was avoided.
    expect(deduped.naive.areaAcres).toBeGreaterThan(127.9);
    expect(deduped.naive.areaAcres).toBeLessThan(128.3);
  });

  it('flags Property and Jennings as the same parcel despite different vertices', () => {
    const property = parseKml(
      loadKml(`${KMZ_PREFIX}Sweet Spring Property.kml`),
      'property',
    ).layers.flatMap((l) => l.features);
    const jennings = parseKml(
      loadKml(`${KMZ_PREFIX}Jennings Property.kml`),
      'jennings',
    ).layers.flatMap((l) => l.features);

    // Different vertex sets, so exact hashing must NOT match them.
    const combined = dedupeFeatures([...property, ...jennings]);
    expect(combined.issues.some((i) => i.kind === 'exact_duplicate')).toBe(false);

    // But geometric comparison must flag them for review.
    expect(combined.issues.some((i) => i.kind === 'near_duplicate')).toBe(true);
  });

  it('skips the empty-geometry placemark in Easement.kml without throwing', () => {
    const { deduped, areaAcres } = pipeline(`${KMZ_PREFIX}Easement.kml`);
    expect(deduped.kept.length).toBeGreaterThan(0);
    expect(areaAcres).toBeGreaterThan(0.9);
    expect(areaAcres).toBeLessThan(1.1);
  });

  it('reads a KMZ by unwrapping the inner doc.kml', () => {
    const buf = readFileSync(
      join(
        CORPUS,
        '4. Survey and Studies_4.4 Community Impact Reports_Glare Study_Sweet Spring Fence R1.kmz',
      ),
    );
    const parsed = parseKmz(new Uint8Array(buf), 'glare-fence');
    expect(parsed.kind).toBe('kmz');
    expect(parsed.layers.flatMap((l) => l.features).length).toBeGreaterThan(0);
  });
});

describe('production rate math from the intake call', () => {
  it("reproduces Russ's own fence example from derived quantity", () => {
    const { lengthFt } = pipeline(`${KMZ_PREFIX}Sweet Spring_Fenceline.kml`);

    // "Normally with a six-man crew we can put up close to a thousand foot of fence a day."
    const CREW_SIZE = 6;
    const RATE_LF_PER_DAY = 1_000;
    const HOURS_PER_DAY = 8;

    const crewDays = lengthFt / RATE_LF_PER_DAY;
    const manHours = crewDays * CREW_SIZE * HOURS_PER_DAY;

    expect(crewDays).toBeCloseTo(3.2, 1);
    expect(manHours).toBeGreaterThan(150);
    expect(manHours).toBeLessThan(158);
  });
});

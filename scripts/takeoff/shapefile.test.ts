import { describe, it, expect } from './mini-test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseShapefile } from '@/lib/geo/shapefile';
import { describeCrs } from '@/lib/geo/reproject';
import { measureFeature } from '@/lib/geo/measure';
import { groupShapefileSidecars, shapefileBasename } from '@/lib/geo/parse';

import { CORPUS } from './corpus';
const BASE =
  '4. Survey and Studies_4.3 Surveys_Archive_Contracts - ALTA _ Topo (Merestone)_Sweet Spring Topo Boundary';

const buf = (ext: string) => {
  const b = readFileSync(join(CORPUS, `${BASE}.${ext}`));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

describe('shapefile ingest', () => {
  it('reads the .prj as Virginia South in US survey feet', () => {
    const wkt = readFileSync(join(CORPUS, `${BASE}.prj`), 'utf8');
    const crs = describeCrs(wkt);
    expect(crs.isGeographic).toBe(false);
    expect(crs.label).toContain('Virginia_South');
    expect(crs.label).toContain('Foot_US');
  });

  it('reprojects PolygonZ state-plane coordinates into WGS84 over Orange County VA', async () => {
    const wkt = readFileSync(join(CORPUS, `${BASE}.prj`), 'utf8');
    const result = await parseShapefile(buf('shp'), buf('dbf'), wkt, 'topo-boundary');

    const features = result.layers.flatMap((l) => l.features);
    expect(features.length).toBeGreaterThan(0);

    // Source coordinates are ~11.6M easting / ~3.97M northing in ftUS. If reprojection
    // silently no-ops, these land far off the map instead of in Virginia.
    const [lon, lat] = (features[0]!.geometry as { coordinates: number[][][] })
      .coordinates[0]![0]!;
    expect(lon).toBeGreaterThan(-79);
    expect(lon).toBeLessThan(-77);
    expect(lat).toBeGreaterThan(37.5);
    expect(lat).toBeLessThan(38.5);
  });

  it('measures geometry rather than trusting the stale .dbf attribute', async () => {
    const wkt = readFileSync(join(CORPUS, `${BASE}.prj`), 'utf8');
    const result = await parseShapefile(buf('shp'), buf('dbf'), wkt, 'topo-boundary');
    const features = result.layers.flatMap((l) => l.features);

    const measured = features.reduce((s, f) => s + measureFeature(f).areaAcres, 0);

    // Geometry measures ~25.77 AC. The .dbf says CalcAcre = 23.5056, copied from a
    // different file. Trusting the attribute would understate by 9.6%.
    expect(measured).toBeGreaterThan(25.6);
    expect(measured).toBeLessThan(25.9);

    const stale = Number((features[0]!.properties ?? {})['CalcAcre']);
    if (Number.isFinite(stale)) {
      expect(Math.abs(measured - stale) / measured).toBeGreaterThan(0.05);
      expect(result.warnings.join(' ')).toMatch(/precomputed/i);
    }
  });

  it('warns loudly when the .prj is missing instead of silently mis-locating', async () => {
    const result = await parseShapefile(buf('shp'), buf('dbf'), null, 'topo-boundary');
    expect(result.warnings.join(' ')).toMatch(/\.prj/);
    expect(result.warnings.join(' ')).toMatch(/state plane/i);
  });
});

describe('sidecar grouping', () => {
  it('does not split real filenames containing periods and parentheses', () => {
    expect(shapefileBasename(`${BASE}.shp`)).toBe(BASE);
    expect(shapefileBasename(`${BASE}.dbf`)).toBe(BASE);
  });

  it('groups a full sidecar set under one basename', () => {
    const names = ['shp', 'shx', 'dbf', 'prj', 'cpg', 'qpj'].map((e) => `${BASE}.${e}`);
    const groups = groupShapefileSidecars(names);
    expect(groups.size).toBe(1);
    expect(groups.get(BASE)).toHaveLength(6);
  });
});

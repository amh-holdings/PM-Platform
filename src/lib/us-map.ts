import "server-only";

import { geoAlbersUsa, geoPath } from "d3-geo";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import atlas from "us-atlas/counties-10m.json";

// Real US map for the BD dashboard: Census state and county outlines from
// us-atlas, projected on the server with Albers USA. The page ships plain SVG.

export const STATE_FIPS: Record<string, string> = {
  AL: "01", AK: "02", AZ: "04", AR: "05", CA: "06", CO: "08", CT: "09", DE: "10", DC: "11", FL: "12",
  GA: "13", HI: "15", ID: "16", IL: "17", IN: "18", IA: "19", KS: "20", KY: "21", LA: "22", ME: "23",
  MD: "24", MA: "25", MI: "26", MN: "27", MS: "28", MO: "29", MT: "30", NE: "31", NV: "32", NH: "33",
  NJ: "34", NM: "35", NY: "36", NC: "37", ND: "38", OH: "39", OK: "40", OR: "41", PA: "42", RI: "44",
  SC: "45", SD: "46", TN: "47", TX: "48", UT: "49", VT: "50", VA: "51", WA: "53", WV: "54", WI: "55", WY: "56",
};
const ABBR_BY_FIPS = new Map(Object.entries(STATE_FIPS).map(([a, f]) => [f, a]));

type Props = { name: string };
type Shapes = { states: Feature<Geometry, Props>[]; counties: Feature<Geometry, Props>[] };

let cached: Shapes | null = null;
function shapes(): Shapes {
  if (cached) return cached;
  const topo = atlas as unknown as Topology<{
    states: GeometryCollection<Props>;
    counties: GeometryCollection<Props>;
  }>;
  cached = {
    states: (feature(topo, topo.objects.states) as FeatureCollection<Geometry, Props>).features,
    counties: (feature(topo, topo.objects.counties) as FeatureCollection<Geometry, Props>).features,
  };
  return cached;
}

/** "Prince George's County" -> "prince georges"; matches us-atlas names. */
export function countyKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(county|parish|borough|city and borough|census area)\b/g, "")
    .replace(/^st\.?\s/, "saint ")
    .replace(/[^a-z]/g, "");
}

export type MapState = { abbr: string; d: string; labelX: number; labelY: number; inFocus: boolean };
export type MapPin = { key: string; x: number; y: number; jobIds: string[] };

export type UsMap = {
  width: number;
  height: number;
  states: MapState[];
  pins: MapPin[];
  /** Jobs whose county could not be placed (none recorded, or no match). */
  unplaced: string[];
};

/**
 * Project the US, zoomed to `focus` states (or the whole country when empty),
 * and place one pin per county holding the given jobs.
 */
export function buildUsMap({
  focus,
  jobs,
  width = 760,
  height = 470,
}: {
  focus: string[];
  jobs: { id: string; state: string | null; county: string | null }[];
  width?: number;
  height?: number;
}): UsMap {
  const { states, counties } = shapes();
  const focusFips = new Set(focus.map((a) => STATE_FIPS[a]).filter(Boolean));
  const target = focusFips.size ? states.filter((s) => focusFips.has(String(s.id))) : states;
  const pad = focusFips.size ? 36 : 8;
  const projection = geoAlbersUsa().fitExtent(
    [
      [pad, pad],
      [width - pad, height - pad],
    ],
    { type: "FeatureCollection", features: target },
  );
  const path = geoPath(projection);

  const outStates: MapState[] = [];
  for (const s of states) {
    const abbr = ABBR_BY_FIPS.get(String(s.id));
    const d = path(s);
    if (!abbr || !d) continue;
    const [labelX, labelY] = path.centroid(s);
    outStates.push({ abbr, d, labelX, labelY, inFocus: !focusFips.size || focusFips.has(String(s.id)) });
  }

  const countyIndex = new Map<string, Feature<Geometry, Props>>();
  for (const c of counties) countyIndex.set(`${String(c.id).slice(0, 2)}|${countyKey(c.properties.name)}`, c);

  const pins = new Map<string, MapPin>();
  const unplaced: string[] = [];
  for (const j of jobs) {
    const fips = j.state ? STATE_FIPS[j.state.trim().toUpperCase()] : undefined;
    const c = fips && j.county ? countyIndex.get(`${fips}|${countyKey(j.county)}`) : undefined;
    const pt = c ? path.centroid(c) : null;
    if (!c || !pt || Number.isNaN(pt[0])) {
      unplaced.push(j.id);
      continue;
    }
    const key = String(c.id);
    const pin = pins.get(key) ?? { key, x: pt[0], y: pt[1], jobIds: [] };
    pin.jobIds.push(j.id);
    pins.set(key, pin);
  }

  return { width, height, states: outStates, pins: Array.from(pins.values()), unplaced };
}

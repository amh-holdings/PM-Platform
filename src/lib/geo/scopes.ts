/**
 * Scope catalog and layer classification.
 *
 * The scope list and its regexes are grounded in the actual bid line items from the
 * Sweet Springs estimate workbook, not invented: "Permanent Fencing & Gate(s) - 3,085LF
 * 6'+1' Barb Wire", "Clear, chip 15 Acres - De-stump 10 Acres", "Site Access Road -
 * 1,900'", "E&S - Includes construction entrance, silt fence, silt basin etc."
 *
 * isPayItem is the important flag. A property boundary or survey area is reference
 * geometry, not work. Without it the tool cheerfully proposes bidding 117 acres of
 * "property line", which is exactly the kind of confident wrong answer that destroys
 * trust on first use.
 */

export type Unit = 'LF' | 'SF' | 'AC' | 'EA' | 'CY';

export type Scope = {
  code: string;
  label: string;
  unit: Unit;
  patterns: RegExp[];
  isPayItem: boolean;
  /** Geometry kinds this scope can legitimately come from. */
  accepts: Array<'line' | 'area' | 'point'>;
};

export const SCOPES: Scope[] = [
  {
    code: 'FENCE',
    label: 'Permanent fencing and gates',
    unit: 'LF',
    patterns: [/fenc/i, /chain.?link/i, /perimeter/i, /barb/i],
    isPayItem: true,
    accepts: ['line', 'area'],
  },
  {
    code: 'CLEAR',
    label: 'Clearing and grubbing',
    unit: 'AC',
    patterns: [/clear/i, /\btree/i, /timber/i, /grub/i, /chip/i, /de.?stump/i],
    isPayItem: true,
    accepts: ['area'],
  },
  {
    code: 'ROAD',
    label: 'Site access road',
    unit: 'LF',
    patterns: [/access/i, /\broad/i, /\bdrive/i, /entrance/i, /haul.?route/i],
    isPayItem: true,
    accepts: ['line'],
  },
  {
    code: 'LAYDOWN',
    label: 'Laydown and parking area',
    unit: 'AC',
    patterns: [/laydown/i, /lay.?down/i, /staging/i, /parking/i],
    isPayItem: true,
    accepts: ['area'],
  },
  {
    code: 'ES',
    label: 'Erosion and sediment control',
    unit: 'LF',
    patterns: [/silt/i, /swppp/i, /e&s/i, /erosion/i, /\bbmp/i, /sediment/i],
    isPayItem: true,
    accepts: ['line', 'area'],
  },
  {
    code: 'BASIN',
    label: 'Storm water basins',
    unit: 'EA',
    patterns: [/basin/i, /\bpond/i, /\bswm/i, /storm/i, /detention/i],
    isPayItem: true,
    accepts: ['area', 'point'],
  },
  {
    code: 'PILE',
    label: 'Array foundations / piles',
    unit: 'EA',
    patterns: [/\bpile/i, /\bpier/i, /foundation/i, /\bpost\b/i],
    isPayItem: true,
    accepts: ['point'],
  },
  {
    code: 'PAD',
    label: 'Equipment pads',
    unit: 'EA',
    patterns: [/\bpad\b/i, /xfmr/i, /transformer/i, /inverter/i, /skid/i],
    isPayItem: true,
    accepts: ['point', 'area'],
  },
  {
    code: 'TRENCH',
    label: 'Trenching',
    unit: 'LF',
    patterns: [/trench/i, /\bduct/i, /dc.?collect/i, /\bmv\b/i, /conduit/i],
    isPayItem: true,
    accepts: ['line'],
  },
  {
    code: 'GRADE',
    label: 'Grading / earthwork limits',
    unit: 'AC',
    patterns: [/grad/i, /earthwork/i, /\bcut\b/i, /\bfill\b/i, /disturb/i, /\blod\b/i],
    isPayItem: true,
    accepts: ['area'],
  },
  // Reference geometry. Measured and shown, never bid.
  {
    code: 'BOUNDARY',
    label: 'Property / survey boundary',
    unit: 'AC',
    patterns: [/propert/i, /\bparcel/i, /boundar/i, /survey/i, /\balta/i, /\btopo/i],
    isPayItem: false,
    accepts: ['area'],
  },
  {
    code: 'EASEMENT',
    label: 'Easement / right of way',
    unit: 'AC',
    patterns: [/easement/i, /\brow\b/i, /right.?of.?way/i, /ingress/i],
    isPayItem: false,
    accepts: ['area', 'line'],
  },
  {
    code: 'CONSTRAINT',
    label: 'Environmental constraint',
    unit: 'AC',
    patterns: [/wetland/i, /stream/i, /buffer/i, /\brpa\b/i, /karst/i, /floodplain/i],
    isPayItem: false,
    accepts: ['area'],
  },
];

export const SCOPE_BY_CODE = new Map(SCOPES.map((s) => [s.code, s]));

export type Classification = {
  scope: Scope | null;
  confidence: 'high' | 'medium' | 'none';
  matchedOn: string | null;
};

function geometryKind(geometryType: string | null): 'line' | 'area' | 'point' | null {
  if (!geometryType) return null;
  if (/point/i.test(geometryType)) return 'point';
  if (/polygon/i.test(geometryType)) return 'area';
  if (/line/i.test(geometryType)) return 'line';
  return null;
}

/**
 * Classify a layer against three signals, most trustworthy first:
 *
 *  1. CAD layer name from KML ExtendedData ("Fence"). Stable across package revisions.
 *  2. Source file name ("Sweet Spring Property.kml"). Chosen by a human who knew what
 *     the file was.
 *  3. Feature <name>. Least reliable - a parcel exported from county GIS carries the
 *     county name ("Orange"), which matches nothing and would leave a real boundary
 *     layer unclassified and therefore treated as billable.
 */
export function classifyLayer(
  layerName: string,
  cadLayer: string | null,
  geometryType: string | null,
  sourceFile?: string | null,
): Classification {
  const kind = geometryKind(geometryType);

  const tryMatch = (text: string, confidence: 'high' | 'medium'): Classification | null => {
    for (const scope of SCOPES) {
      if (kind && !scope.accepts.includes(kind)) continue;
      for (const pattern of scope.patterns) {
        if (pattern.test(text)) {
          return { scope, confidence, matchedOn: text };
        }
      }
    }
    return null;
  };

  if (cadLayer) {
    const hit = tryMatch(cadLayer, 'high');
    if (hit) return hit;
  }
  if (sourceFile) {
    const hit = tryMatch(sourceFile, 'medium');
    if (hit) return hit;
  }
  const hit = tryMatch(layerName, 'medium');
  if (hit) return hit;

  return { scope: null, confidence: 'none', matchedOn: null };
}

/** Which measurement a scope's unit needs from a feature. */
export function quantityFor(
  unit: Unit,
  m: { lengthFt: number; areaAcres: number; areaSqFt: number; count: number },
): number {
  switch (unit) {
    case 'LF':
      return m.lengthFt;
    case 'AC':
      return m.areaAcres;
    case 'SF':
      return m.areaSqFt;
    case 'EA':
      return m.count;
    case 'CY':
      return 0; // Volume needs surfaces; entered manually from the grading plan.
    default:
      return 0;
  }
}

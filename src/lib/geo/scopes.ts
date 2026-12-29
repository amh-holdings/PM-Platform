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

/** Units on the AHC bid sheet. LS lines still get a measured basis (E&S is LS, silt fence is LF). */
export type BidUnit = Unit | 'LS';

export type Scope = {
  code: string;
  label: string;
  unit: Unit;
  /**
   * The line on the AHC RFP Bid Leveling template this quantity prices (C Civil tab,
   * 2026-12-10). Null = not a bid line: reference geometry, or a scope that belongs to a
   * section a later round covers (piles are E-3, trenching is Section F).
   */
  bidCode: string | null;
  /** The bid sheet's UOM for that line. When it is LS, `unit` is the measured basis. */
  bidUnit: BidUnit | null;
  patterns: RegExp[];
  isPayItem: boolean;
  /** Geometry kinds this scope can legitimately come from. */
  accepts: Array<'line' | 'area' | 'point'>;
};

export const SCOPES: Scope[] = [
  {
    code: 'DEMO',
    label: 'Building and structure demolition',
    unit: 'EA',
    bidCode: 'C-4',
    bidUnit: 'LS',
    patterns: [/demo(lition)?\b/i, /to.?be.?removed/i, /existing.?(building|structure|barn|house|shed)/i],
    isPayItem: true,
    accepts: ['point', 'area'],
  },
  {
    // CAD layers for what is already there: C-VEGE-BUFFER_EXISTING, C-BLDG-EXST, V-* survey.
    code: 'EXISTING',
    label: 'Existing feature',
    unit: 'AC',
    bidCode: null,
    bidUnit: null,
    patterns: [/existing/i, /\bexst\b/i, /(^|[-_\s])exst?([-_\s]|$)/i, /^v-/i],
    isPayItem: false,
    accepts: ['area', 'line', 'point'],
  },
  // ---- Ahead of the general patterns below, which would otherwise claim them:
  //      "tree protection" is not clearing, a DOT entrance is not the access road,
  //      a planted buffer is work while a wetland buffer is a constraint.
  {
    code: 'PROTECT',
    label: 'Sensitive area / wetland and tree protection',
    unit: 'LF',
    bidCode: 'C-16',
    bidUnit: 'LS',
    patterns: [/tree.?protect/i, /protect(ion)?.?fenc/i, /orange.?fenc/i, /sensitive.?area/i, /wetland.?fenc/i, /tree.?prot/i, /prot.?fnce/i],
    isPayItem: true,
    accepts: ['line', 'area'],
  },
  {
    code: 'DOT_ENTRANCE',
    label: 'State DOT commercial entrance',
    unit: 'EA',
    bidCode: 'C-8',
    bidUnit: 'LS',
    patterns: [/commercial.?entrance/i, /[a-z]?dot.?entrance/i, /vdot/i, /penndot/i, /deldot/i],
    isPayItem: true,
    accepts: ['point', 'line', 'area'],
  },
  {
    code: 'SCREEN',
    label: 'Vegetative screening / buffer planting',
    unit: 'LF',
    bidCode: 'C-14',
    bidUnit: 'LS',
    patterns: [/screen/i, /landscap/i, /planting/i, /vegetat(ive|ion).?buffer/i, /buffer.?plant/i, /vege.?buffer/i],
    isPayItem: true,
    accepts: ['line', 'area'],
  },
  {
    code: 'SEED',
    label: 'Seeding / site restoration / final stabilization',
    unit: 'AC',
    bidCode: 'C-17',
    bidUnit: 'AC',
    patterns: [/seed/i, /stabiliz/i, /restor/i, /turf/i, /pollinator/i, /revegetat/i],
    isPayItem: true,
    accepts: ['area'],
  },
  {
    code: 'WASHOUT',
    label: 'Concrete washout station',
    unit: 'EA',
    bidCode: 'C-15',
    bidUnit: 'LS',
    patterns: [/washout/i],
    isPayItem: true,
    accepts: ['point', 'area'],
  },
  {
    code: 'FENCE',
    label: 'Permanent fencing and gates',
    unit: 'LF',
    bidCode: 'C-13',
    bidUnit: 'LF',
    patterns: [/^(?!.*(silt|sslt|super|tree|protect|orange|wetland|snow)).*fenc/i, /chain.?link/i, /perimeter/i, /barb/i],
    isPayItem: true,
    accepts: ['line', 'area'],
  },
  {
    code: 'CLEAR',
    label: 'Clearing and grubbing',
    unit: 'AC',
    bidCode: 'C-3',
    bidUnit: 'AC',
    patterns: [/clear/i, /\btree/i, /timber/i, /grub/i, /chip/i, /de.?stump/i],
    isPayItem: true,
    accepts: ['area'],
  },
  {
    code: 'ROAD',
    // Laydown and the construction entrance are gravel too, so they price on C-7.
    label: 'Gravel access road and construction entrance',
    unit: 'LF',
    bidCode: 'C-7',
    bidUnit: 'LF',
    patterns: [/access/i, /\broad/i, /\bdrive/i, /entrance/i, /haul.?route/i],
    isPayItem: true,
    accepts: ['line', 'area'],
  },
  {
    code: 'LAYDOWN',
    label: 'Laydown and parking area',
    unit: 'AC',
    bidCode: 'C-7',
    bidUnit: 'LF',
    patterns: [/laydown/i, /lay.?down/i, /staging/i, /parking/i],
    isPayItem: true,
    accepts: ['area'],
  },
  {
    code: 'GRADE',
    label: 'Grading / earthwork limits',
    unit: 'AC',
    bidCode: 'C-6',
    bidUnit: 'LS',
    patterns: [/grad/i, /earthwork/i, /\bcut\b/i, /\bfill\b/i, /disturb/i, /\blod\b/i],
    isPayItem: true,
    accepts: ['area'],
  },
  {
    code: 'ES',
    label: 'Erosion and sediment control',
    unit: 'LF',
    bidCode: 'C-10',
    bidUnit: 'LS',
    patterns: [/silt/i, /swppp/i, /e&s/i, /erosion/i, /\bbmp/i, /sediment/i, /\beros/i, /\bsslt\b/i, /\bddiv\b/i, /\bbaff/i, /check.?dam/i, /\bbmat\b/i, /flexamat/i],
    isPayItem: true,
    accepts: ['line', 'area'],
  },
  {
    code: 'STORM_PIPE',
    label: 'Storm pipe and culverts',
    unit: 'LF',
    bidCode: 'C-9',
    bidUnit: 'LS',
    patterns: [/strm.?pipe/i, /storm.?pipe/i, /culvert/i, /\brcp\b/i, /\bhdpe\b/i],
    isPayItem: true,
    accepts: ['line', 'point', 'area'],
  },
  {
    code: 'BASIN',
    label: 'Storm water basins',
    unit: 'EA',
    bidCode: 'C-9',
    bidUnit: 'LS',
    patterns: [/basin/i, /\bpond/i, /\bswm/i, /storm/i, /detention/i],
    isPayItem: true,
    accepts: ['area', 'point'],
  },
  {
    code: 'PILE',
    label: 'Array foundations / piles',
    unit: 'EA',
    bidCode: 'E-3',
    bidUnit: 'EA',
    patterns: [/\bpile/i, /\bpier/i, /foundation/i, /\bpost\b/i],
    isPayItem: true,
    accepts: ['point'],
  },
  {
    code: 'INV_PAD',
    label: 'Concrete inverter pads',
    unit: 'EA',
    bidCode: 'C-12',
    bidUnit: 'LS',
    patterns: [/inverter/i, /\bskid/i, /\bpcs\b/i],
    isPayItem: true,
    accepts: ['point', 'area'],
  },
  {
    code: 'PAD',
    label: 'Concrete equipment pads',
    unit: 'EA',
    bidCode: 'C-11',
    bidUnit: 'LS',
    patterns: [/\bpad\b/i, /xfmr/i, /transformer/i, /switchgear/i, /\bmet.?station/i, /\beqpt\b/i],
    isPayItem: true,
    accepts: ['point', 'area'],
  },
  {
    code: 'TRENCH',
    label: 'Trenching',
    unit: 'LF',
    bidCode: null,
    bidUnit: null,
    patterns: [/trench/i, /\bduct/i, /dc.?collect/i, /\bmv\b/i, /conduit/i],
    isPayItem: true,
    accepts: ['line'],
  },
  {
    // One shape per module on a layout layer ("Modules"). Counted, for the E section
    // and for checking against the PVsyst report; not a civil bid line.
    code: 'MODULE',
    label: 'PV modules',
    unit: 'EA',
    bidCode: null,
    bidUnit: null,
    patterns: [/(^|[-_\s|])modules?([-_\s]|$)/i, /\bpv.?mod/i, /(^|[-_\s])e-?pv-?modu?/i],
    isPayItem: true,
    accepts: ['area', 'point'],
  },
  // Reference geometry. Measured and shown, never bid.
  {
    code: 'ARRAY',
    label: 'Solar array area',
    unit: 'AC',
    bidCode: null,
    bidUnit: null,
    patterns: [/\bpanl\b/i, /\barray/i, /\bpv.?(area|block)/i, /tracker/i],
    isPayItem: false,
    accepts: ['area', 'point'],
  },
  {
    code: 'BOUNDARY',
    label: 'Property / survey boundary',
    unit: 'AC',
    bidCode: null,
    bidUnit: null,
    patterns: [/propert/i, /\bparcel/i, /boundar/i, /survey/i, /\balta/i, /\btopo/i, /setback/i, /\bsbck\b/i, /lease/i, /site.?area/i, /project.?area/i],
    isPayItem: false,
    accepts: ['area'],
  },
  {
    code: 'EASEMENT',
    label: 'Easement / right of way',
    unit: 'AC',
    bidCode: null,
    bidUnit: null,
    patterns: [/easement/i, /\brow\b/i, /right.?of.?way/i, /ingress/i, /\besmt\b/i],
    isPayItem: false,
    accepts: ['area', 'line'],
  },
  {
    code: 'CONSTRAINT',
    label: 'Environmental constraint',
    unit: 'AC',
    bidCode: null,
    bidUnit: null,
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

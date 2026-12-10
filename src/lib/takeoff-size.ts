// Civil quantities from system size, for a bid that has a MW number and no drawing yet.
// Pure: the action and the tests share one definition.
//
// The rules follow the site's geometry rather than flat per-MW rates, because geometry
// carries between sites and flat rates do not: fence is the perimeter of the fenced
// area, E&S runs along the disturbed boundary, seeding covers the disturbed area. Only
// the fenced area itself, the road and the pad counts scale with MW directly.
//
// Every starting value was measured off the Kimley-Horn Sweet Spring civil base (IFP R0,
// 1.282 MW DC / 1.0 MW AC, single-axis tracker) on 2026-12-10. One job is a start, not a
// calibration: each rule says where its number came from, Phil approves or edits them,
// and the list of jobs behind each grows as more takeoffs are measured.

export type SizeInputs = {
  mwDc: number;
  /** Defaults to MW DC / 1.25 when unknown. */
  mwAc?: number | null;
  racking?: "tracker" | "fixed";
  /** From a site file when there is one; otherwise estimated from MW. */
  fencedAcres?: number | null;
  disturbedAcres?: number | null;
};

export type SizeRules = {
  fencedAcPerMwDcTracker: number;
  fencedAcPerMwDcFixed: number;
  fenceShapeFactor: number;
  disturbedOverFenced: number;
  disturbedShapeFactor: number;
  siltOverDisturbedPerimeter: number;
  roadLfPerMwDc: number;
  laydownAc: number;
  seedOverDisturbed: number;
  invPadsPerMwAc: number;
  equipPadsPerMwAc: number;
  dotEntrancesPerJob: number;
  washoutsPerJob: number;
};

export type RuleMeta = { label: string; unit: string; source: string };

export const DEFAULT_SIZE_RULES: SizeRules = {
  fencedAcPerMwDcTracker: 7.96,
  fencedAcPerMwDcFixed: 7.96,
  fenceShapeFactor: 1.19,
  disturbedOverFenced: 1.27,
  disturbedShapeFactor: 1.35,
  siltOverDisturbedPerimeter: 0.66,
  roadLfPerMwDc: 678,
  laydownAc: 0.28,
  seedOverDisturbed: 0.94,
  invPadsPerMwAc: 2,
  equipPadsPerMwAc: 0.5,
  dotEntrancesPerJob: 1,
  washoutsPerJob: 1,
};

const SS = "Sweet Springs (1.282 MW DC), measured off the KH civil base";
const NO_DATA = "No job measured yet; a placeholder to approve or edit";

export const RULE_META: Record<keyof SizeRules, RuleMeta> = {
  fencedAcPerMwDcTracker: { label: "Fenced area per MW DC, tracker", unit: "AC/MW", source: `${SS}: 10.20 AC fenced` },
  fencedAcPerMwDcFixed: { label: "Fenced area per MW DC, fixed tilt", unit: "AC/MW", source: `${NO_DATA}; set to the tracker value` },
  fenceShapeFactor: { label: "Fence length vs. a square of the same area", unit: "x", source: `${SS}: 3,177 LF around 10.20 AC` },
  disturbedOverFenced: { label: "Disturbed area vs. fenced area", unit: "x", source: `${SS}: 12.96 AC disturbed (matches the cover sheet)` },
  disturbedShapeFactor: { label: "Disturbed boundary vs. a square of the same area", unit: "x", source: `${SS}: 4,065 LF around 12.96 AC` },
  siltOverDisturbedPerimeter: { label: "Silt fence vs. the disturbed boundary", unit: "x", source: `${SS}: 2,675 LF silt + super silt` },
  roadLfPerMwDc: { label: "Gravel road per MW DC", unit: "LF/MW", source: `${SS}: 714 LF access + 155 LF temporary, both estimated from outlines` },
  laydownAc: { label: "Laydown yard", unit: "AC", source: `${SS}: 0.28 AC` },
  seedOverDisturbed: { label: "Seeded share of the disturbed area", unit: "x", source: `${SS}: disturbed less road and laydown` },
  invPadsPerMwAc: { label: "Inverter pads per MW AC", unit: "EA/MW", source: `${SS}: 2 pads at 1.0 MW AC` },
  equipPadsPerMwAc: { label: "Transformer / switchgear pads per MW AC", unit: "EA/MW", source: NO_DATA },
  dotEntrancesPerJob: { label: "State DOT entrances per job", unit: "EA", source: NO_DATA },
  washoutsPerJob: { label: "Concrete washout stations per job", unit: "EA", source: NO_DATA },
};

export type SizeLine = {
  scopeCode: string;
  quantity: number;
  /** How the number was made, in words, so it can be checked. */
  formula: string;
  rules: (keyof SizeRules)[];
};

const SQFT_PER_AC = 43_560;
const squarePerimeterLf = (acres: number) => 4 * Math.sqrt(acres * SQFT_PER_AC);
const r0 = (n: number) => Math.round(n);
const r2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number, d = 0) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

/** Scopes the size engine will not guess: they depend on the site, not the system. */
export const NOT_SIZED: Record<string, string> = {
  CLEAR: "Clearing depends on where the trees are. Needs the site file.",
  PROTECT: "Tree and wetland protection depends on the site. Needs the site file.",
  BASIN: "Basins come from the stormwater design.",
  SCREEN: "Screening is set by the county approval.",
  DEMO: "Demolition depends on what is on the site.",
};

export function estimateFromSize(input: SizeInputs, rules: SizeRules = DEFAULT_SIZE_RULES): SizeLine[] {
  const mwDc = input.mwDc;
  if (!(mwDc > 0)) throw new Error("Enter the system size in MW DC.");
  const mwAc = input.mwAc && input.mwAc > 0 ? input.mwAc : mwDc / 1.25;
  const perMw = input.racking === "fixed" ? rules.fencedAcPerMwDcFixed : rules.fencedAcPerMwDcTracker;

  const fenced = input.fencedAcres && input.fencedAcres > 0 ? input.fencedAcres : mwDc * perMw;
  const fencedFrom = input.fencedAcres && input.fencedAcres > 0 ? "from the site file" : `${fmt(mwDc, 3)} MW DC x ${perMw} AC/MW`;
  const disturbed = input.disturbedAcres && input.disturbedAcres > 0 ? input.disturbedAcres : fenced * rules.disturbedOverFenced;
  const disturbedFrom =
    input.disturbedAcres && input.disturbedAcres > 0 ? "from the site file" : `${fmt(fenced, 2)} AC fenced x ${rules.disturbedOverFenced}`;
  const disturbedPerimeter = squarePerimeterLf(disturbed) * rules.disturbedShapeFactor;

  const lines: SizeLine[] = [
    {
      scopeCode: "FENCE",
      quantity: r0(squarePerimeterLf(fenced) * rules.fenceShapeFactor),
      formula: `Perimeter of ${fmt(fenced, 2)} AC fenced (${fencedFrom}) x ${rules.fenceShapeFactor} for shape`,
      rules: ["fencedAcPerMwDcTracker", "fencedAcPerMwDcFixed", "fenceShapeFactor"],
    },
    {
      scopeCode: "GRADE",
      quantity: r2(disturbed),
      formula: `Disturbed area: ${disturbedFrom}`,
      rules: ["disturbedOverFenced"],
    },
    {
      scopeCode: "SEED",
      quantity: r2(disturbed * rules.seedOverDisturbed),
      formula: `${fmt(disturbed, 2)} AC disturbed x ${rules.seedOverDisturbed} seeded`,
      rules: ["seedOverDisturbed"],
    },
    {
      scopeCode: "ES",
      quantity: r0(disturbedPerimeter * rules.siltOverDisturbedPerimeter),
      formula: `Silt fence along ${fmt(r0(disturbedPerimeter))} LF of disturbed boundary x ${rules.siltOverDisturbedPerimeter}`,
      rules: ["disturbedShapeFactor", "siltOverDisturbedPerimeter"],
    },
    {
      scopeCode: "ROAD",
      quantity: r0(mwDc * rules.roadLfPerMwDc),
      formula: `${fmt(mwDc, 3)} MW DC x ${rules.roadLfPerMwDc} LF/MW`,
      rules: ["roadLfPerMwDc"],
    },
    {
      scopeCode: "LAYDOWN",
      quantity: rules.laydownAc,
      formula: `One laydown yard, ${rules.laydownAc} AC`,
      rules: ["laydownAc"],
    },
    {
      scopeCode: "INV_PAD",
      quantity: Math.max(1, Math.ceil(mwAc * rules.invPadsPerMwAc - 1e-9)),
      formula: `${fmt(mwAc, 2)} MW AC x ${rules.invPadsPerMwAc} per MW, rounded up`,
      rules: ["invPadsPerMwAc"],
    },
    {
      scopeCode: "PAD",
      quantity: Math.max(1, Math.ceil(mwAc * rules.equipPadsPerMwAc - 1e-9)),
      formula: `${fmt(mwAc, 2)} MW AC x ${rules.equipPadsPerMwAc} per MW, rounded up`,
      rules: ["equipPadsPerMwAc"],
    },
    {
      scopeCode: "DOT_ENTRANCE",
      quantity: rules.dotEntrancesPerJob,
      formula: `${rules.dotEntrancesPerJob} per job`,
      rules: ["dotEntrancesPerJob"],
    },
    {
      scopeCode: "WASHOUT",
      quantity: rules.washoutsPerJob,
      formula: `${rules.washoutsPerJob} per job`,
      rules: ["washoutsPerJob"],
    },
  ];
  return lines.filter((l) => l.quantity > 0);
}

/**
 * The rules in force: the approved defaults with any saved changes laid over them
 * (takeoff_size_rules, 0098). Anything saved that is not a known rule or not a
 * non-negative number is ignored, so a bad row can never break an estimate.
 */
export function mergeRules(stored: unknown): SizeRules {
  const out = { ...DEFAULT_SIZE_RULES };
  if (!stored || typeof stored !== "object") return out;
  for (const [k, v] of Object.entries(stored as Record<string, unknown>)) {
    if (!(k in out)) continue;
    const n = typeof v === "number" ? v : Number(v);
    if (Number.isFinite(n) && n >= 0) out[k as keyof SizeRules] = n;
  }
  return out;
}

/** Only the rules that differ from the defaults: what gets saved. */
export function changedRules(rules: SizeRules): Partial<SizeRules> {
  const out: Partial<SizeRules> = {};
  for (const k of Object.keys(DEFAULT_SIZE_RULES) as (keyof SizeRules)[]) {
    if (rules[k] !== DEFAULT_SIZE_RULES[k]) out[k] = rules[k];
  }
  return out;
}

/** The match key a size line uses, so a re-estimate updates it in place. */
export const SIZE_LAYER = "From size";

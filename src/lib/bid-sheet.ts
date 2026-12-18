// The bid sheet: AHC's RFP Bid Leveling template, priced in the platform. Pure: pages,
// actions and the test script share one definition of every number.
//
// Phase 1 (2026-12-10) prices subcontracted work. Each line is carried from its bidders'
// prices (low / average / high) or AHC's own estimate, exactly as the template's Carry
// Basis does. Section A is the template's "A GC Build". Self-performed lines are stored
// (install = 'self') but priced in phase 2; until then they show as unpriced.

export type Section = "A" | "B" | "C" | "D" | "E" | "F" | "G";
export const SECTIONS: { code: Section; name: string }[] = [
  { code: "A", name: "General conditions" },
  { code: "B", name: "Engineering" },
  { code: "C", name: "Civil" },
  { code: "D", name: "Equipment" },
  { code: "E", name: "Mechanical" },
  { code: "F", name: "Electrical" },
  { code: "G", name: "Commissioning" },
];
export const SECTION_NAME = Object.fromEntries(SECTIONS.map((s) => [s.code, s.name])) as Record<Section, string>;

export type CatalogLine = { section: Exclude<Section, "A">; code: string; name: string; uom: string };

const subGc = (s: "C" | "E" | "F" | "G"): CatalogLine[] => [
  { section: s, code: `${s}-GC1`, name: "Sub GC - Supervision / Project Management", uom: "LS" },
  { section: s, code: `${s}-GC2`, name: "Sub GC - Temporary Facilities / Utilities", uom: "LS" },
  { section: s, code: `${s}-GC3`, name: "Sub GC - Safety", uom: "LS" },
  { section: s, code: `${s}-GC4`, name: "Sub GC - Waste / Cleanup", uom: "LS" },
  { section: s, code: `${s}-GC5`, name: "Sub GC - Equipment Receiving / Closeout", uom: "LS" },
  { section: s, code: `${s}-INS`, name: "Sub Insurance and Payment & Performance Bond", uom: "LS" },
];
const L = (section: CatalogLine["section"], code: string, name: string, uom: string): CatalogLine => ({ section, code, name, uom });

/** The template's lines, in its order (RFP Bid Leveling - TEMPLATE.xlsx, 2026-12-10). */
export const CATALOG: CatalogLine[] = [
  L("B", "B-1", "Engineering Management / Project Support", "LS"),
  L("B", "B-2.1", "Civil 30% Design", "LS"),
  L("B", "B-2.2", "Civil 90% Design", "LS"),
  L("B", "B-2.3", "Civil Issued for Permit Design", "LS"),
  L("B", "B-2.4", "Civil Issued for Construction Design", "LS"),
  L("B", "B-2.5", "Stormwater Management Analysis (Quantity)", "LS"),
  L("B", "B-2.6", "Stormwater Quality Design / Nutrient Credit Support", "LS"),
  L("B", "B-2.7", "Stormwater Pollution Prevention Plan Preparation", "LS"),
  L("B", "B-3.1", "Electrical 30% Design", "LS"),
  L("B", "B-3.2", "Electrical 90% Design", "LS"),
  L("B", "B-3.3", "Electrical Issued for Permit Design", "LS"),
  L("B", "B-3.4", "Electrical Issued for Construction Design", "LS"),
  L("B", "B-3.5", "Power Studies (Short Circuit, Coordination, Arc Flash)", "LS"),
  L("B", "B-3.6", "Duct Bank Thermal / Ampacity Study", "LS"),
  L("B", "B-3.7", "Grounding Study", "LS"),
  L("B", "B-3.8", "Reactive Power Study", "LS"),
  L("B", "B-3.9", "AC Loading Study", "LS"),
  L("B", "B-3.10", "Electrical Pole Line Design (per pole)", "EA"),
  L("B", "B-4.1", "Equipment Pad Foundation Design", "LS"),
  L("B", "B-4.2", "Equipment Rack Foundation Design", "LS"),
  L("B", "B-4.3", "Structural Pole Line Design (per pole)", "EA"),
  L("B", "B-4.4", "Racking & Pile Foundation Review (vendor calcs vs geotechnical report)", "LS"),
  L("B", "B-5.1", "Geotechnical Investigation & Report", "LS"),
  L("B", "B-5.2", "Pile Load Testing", "LS"),
  L("B", "B-5.3", "Soil Thermal Resistivity Testing", "LS"),
  L("B", "B-5.4", "Soil Electrical Resistivity Testing", "LS"),
  L("B", "B-6", "Permitting / Authority Having Jurisdiction Support", "LS"),
  L("B", "B-8", "Interconnection / Utility Coordination", "LS"),
  L("B", "B-9", "Construction Support / As-Builts", "LS"),
  L("B", "B-10", "Decommissioning Plan & Surety / Bond Support", "LS"),
  ...subGc("C"),
  L("C", "C-1", "Mobilization / Demobilization (Civil)", "LS"),
  L("C", "C-2", "Civil Layout / Staking", "LS"),
  L("C", "C-3", "Clearing / Grubbing", "AC"),
  L("C", "C-4", "Building & Structure Demolition", "LS"),
  L("C", "C-5", "Trailer / Debris Removal & Disposal", "LS"),
  L("C", "C-6", "Earthwork / Grading (mass + fine)", "LS"),
  L("C", "C-7", "Gravel Access Roads & Construction Entrance", "LF"),
  L("C", "C-8", "State DOT Commercial Entrance Construction", "LS"),
  L("C", "C-9", "Drainage / Stormwater Systems", "LS"),
  L("C", "C-10", "Erosion & Sediment Controls", "LS"),
  L("C", "C-11", "Concrete Equipment Pads", "LS"),
  L("C", "C-12", "Concrete Inverter Pads", "LS"),
  L("C", "C-13", "Fencing / Gates", "LF"),
  L("C", "C-14", "Vegetative Screening / Buffer Planting", "LS"),
  L("C", "C-15", "Concrete Washout Station", "LS"),
  L("C", "C-16", "Sensitive Area / Wetland & Tree Protection", "LS"),
  L("C", "C-17", "Seeding / Site Restoration / Final Stabilization", "AC"),
  L("D", "D-1", "PV Modules", "EA"),
  L("D", "D-2", "Inverters", "EA"),
  L("D", "D-3", "Racking / Trackers", "LS"),
  L("D", "D-4", "Tracker Foundation Piles", "LS"),
  L("D", "D-5", "Spare Modules & Spare Inverters", "LS"),
  L("D", "D-6", "DC Collection Package", "LS"),
  L("D", "D-7", "AC Collection Package (LV)", "LS"),
  L("D", "D-8", "LV Switchboards / Main Breakers", "LS"),
  L("D", "D-9", "MV Collection Package", "LS"),
  L("D", "D-10", "Step-Up Transformers", "EA"),
  L("D", "D-11", "MV Switchgear / Reclosers / GOAB Switches", "EA"),
  L("D", "D-12", "Utility Poles & Overhead Line Materials", "LS"),
  L("D", "D-13", "Revenue & MV Metering (CTs / PTs / Meters)", "LS"),
  L("D", "D-14", "SCADA / Controls / DAS Package", "LS"),
  L("D", "D-15", "Weather Station / Met Station Package", "LS"),
  L("D", "D-16", "Freight / Logistics / Warehousing", "LS"),
  L("D", "D-17", "BOS Spares / Special Tools / Consumables", "LS"),
  ...subGc("E"),
  L("E", "E-1", "Mobilization / Demobilization (Mechanical)", "LS"),
  L("E", "E-2", "Mechanical Layout / Staking", "LS"),
  L("E", "E-3", "Pile Installation", "EA"),
  L("E", "E-4", "Racking / Tracker Assembly", "EA"),
  L("E", "E-5", "Module Installation", "EA"),
  L("E", "E-6", "Tracker Motor / Drive / Controller Install & Hail-Stow Configuration", "LS"),
  L("E", "E-7", "Mechanical Quality Control / Completion", "LS"),
  ...subGc("F"),
  L("F", "F-1", "Mobilization / Demobilization (Electrical)", "LS"),
  L("F", "F-2", "Electrical Layout / Staking", "LS"),
  L("F", "F-3", "DC Installation", "LF"),
  L("F", "F-4", "AC Collection Installation (LV)", "LF"),
  L("F", "F-5", "MV Installation - Underground", "LF"),
  L("F", "F-6", "MV Installation - Overhead / Pole Line", "LF"),
  L("F", "F-7", "Existing 1-Phase to 3-Phase Line Upgrade", "LS"),
  L("F", "F-8", "Inverter & Switchboard Equipment Setting", "LS"),
  L("F", "F-9", "Transformer Setting & Termination", "LS"),
  L("F", "F-10", "Grounding / Lightning Protection Installation", "LS"),
  L("F", "F-11", "SCADA / Controls Installation", "LS"),
  L("F", "F-12", "Revenue / MV Metering Installation", "LS"),
  L("F", "F-13", "Weather Station Installation", "LS"),
  ...subGc("G"),
  L("G", "G-1", "Completion / Pre-Functional Testing", "LS"),
  L("G", "G-2", "MV Cable Testing (VLF / Tan Delta)", "LS"),
  L("G", "G-3", "Commissioning / Functional Testing", "LS"),
  L("G", "G-4", "Performance / Acceptance Testing", "LS"),
  L("G", "G-5", "Energization Support / Utility Witness Testing", "LS"),
  L("G", "G-6", "OEM Startup / Vendor Services", "LS"),
  L("G", "G-7", "Punchlist / Substantial & Final Completion / Turnover", "LS"),
];

/** Sub GC and sub insurance lines: the sub's own overhead, carried inside a subcontract. */
export const isSubOverhead = (code: string) => /-(GC\d|INS)$/.test(code);

/**
 * A bidder column that is a price borrowed from past bids ("Past Bids - VA ref rate (...)"),
 * not a live bid on this project. It still counts toward low / average / high, as in the
 * workbook; the sheet only labels it so a line priced on references alone stands out.
 */
export const isReferenceBidder = (name: string) => /^past bids?\b/i.test(name.trim());
const isCrewScenario = (name: string) => /^crew scenario\s*-/i.test(name.trim());

/** "Lumina (Farmcrest 12/1/26 REV01)" -> { who: "Lumina", detail: "Farmcrest 12/1/26 REV01" }. */
export function bidderLabel(name: string): { who: string; detail: string; reference: boolean } {
  const reference = isReferenceBidder(name);
  const m = /^(.*?)\s*\((.*)\)\s*$/.exec(name.trim());
  let who = m ? m[1] : name.trim();
  if (reference) who = who.replace(/^past bids?\s*-?\s*/i, "Past bids: ");
  return { who: who || name, detail: m ? m[2] : "", reference };
}

/** How well a line is covered: two or more live bids, one, or none (priced from references or AHC's estimate). */
export type Coverage = "solid" | "thin" | "none";
export const coverage = (liveBids: number): Coverage => (liveBids >= 2 ? "solid" : liveBids === 1 ? "thin" : "none");

// ------------------------------------------------------------------ A GC Build (template)

export type GcRowSeed = {
  kind: "staff" | "facility";
  code: string;
  item: string;
  weekly_rate?: number;
  pct_precon?: number;
  pct_construction?: number;
  pct_closeout?: number;
  monthly_rate?: number;
  one_time?: number;
  notes?: string;
};

/** The template's starter rows and rates ("Starter rate, confirm"). Percents are 0-100. */
export const GC_SEED: GcRowSeed[] = [
  { kind: "staff", code: "A-1", item: "Project Manager", weekly_rate: 4500, pct_precon: 25, pct_construction: 25, pct_closeout: 25, notes: "Starter rate, confirm" },
  { kind: "staff", code: "A-2", item: "Superintendent", weekly_rate: 4200, pct_precon: 0, pct_construction: 100, pct_closeout: 50, notes: "Starter rate, confirm" },
  { kind: "staff", code: "A-2", item: "Superintendent per diem and lodging", weekly_rate: 1400, pct_precon: 0, pct_construction: 100, pct_closeout: 50, notes: "Starter rate, confirm" },
  { kind: "staff", code: "A-2", item: "Superintendent truck and fuel", weekly_rate: 450, pct_precon: 0, pct_construction: 100, pct_closeout: 50, notes: "Starter rate, confirm" },
  { kind: "staff", code: "A-3", item: "Site Safety Manager", weekly_rate: 2280, pct_precon: 0, pct_construction: 50, pct_closeout: 0, notes: "Part time on site. Starter rate, confirm" },
  { kind: "staff", code: "A-4", item: "Quality Control Inspector", weekly_rate: 2280, pct_precon: 0, pct_construction: 50, pct_closeout: 25, notes: "Part time on site. Starter rate, confirm" },
  { kind: "staff", code: "A-5", item: "Scheduler (CPM and updates)", weekly_rate: 1800, pct_precon: 25, pct_construction: 15, pct_closeout: 0, notes: "Baseline in precon, monthly updates. Starter rate, confirm" },
  { kind: "staff", code: "A-11", item: "Document Control / Closeout Admin", weekly_rate: 1200, pct_precon: 0, pct_construction: 10, pct_closeout: 50, notes: "Starter rate, confirm" },
  { kind: "facility", code: "A-6", item: "Office trailer rental", monthly_rate: 1200, one_time: 3500, notes: "One-time: delivery, setup, removal" },
  { kind: "facility", code: "A-6", item: "Office furniture and equipment", monthly_rate: 300, one_time: 0 },
  { kind: "facility", code: "A-6", item: "Storage container", monthly_rate: 250, one_time: 800 },
  { kind: "facility", code: "A-7", item: "Temporary power (generator and fuel or temp service)", monthly_rate: 1500, one_time: 2500 },
  { kind: "facility", code: "A-7", item: "Temporary water", monthly_rate: 300, one_time: 0 },
  { kind: "facility", code: "A-7", item: "Internet and phones", monthly_rate: 250, one_time: 500 },
  { kind: "facility", code: "A-8", item: "Site security (cameras and monitoring)", monthly_rate: 2500, one_time: 2500 },
  { kind: "facility", code: "A-9", item: "AHC trailer cleaning and trash", monthly_rate: 300, one_time: 0, notes: "Subs carry their own dumpsters and toilets" },
  { kind: "facility", code: "A-10", item: "Owner-furnished equipment receiving", monthly_rate: 0, one_time: 0, notes: "Enter if AHC receives and stores Owner equipment" },
  { kind: "facility", code: "A-12", item: "Survey control and as-built survey", monthly_rate: 0, one_time: 40000, notes: "Lump sum, surveyor quote needed" },
];

export const WEEKS_PER_MONTH = 4.333;

export type GcRow = {
  kind: string;
  weekly_rate: number | string | null;
  pct_precon: number | string | null;
  pct_construction: number | string | null;
  pct_closeout: number | string | null;
  monthly_rate: number | string | null;
  one_time: number | string | null;
};
export type Schedule = { precon_weeks: number | string; construction_weeks: number | string; closeout_weeks: number | string };

const n = (v: number | string | null | undefined) => (v == null || v === "" ? 0 : Number(v) || 0);

/** Template: staff = weekly rate x weeks charged (% in each phase x that phase's weeks); facility = monthly x months on site + one-time. */
export function gcRowCost(r: GcRow, s: Schedule): { weeks: number; months: number; cost: number } {
  if (r.kind === "staff") {
    const weeks =
      (n(r.pct_precon) / 100) * n(s.precon_weeks) +
      (n(r.pct_construction) / 100) * n(s.construction_weeks) +
      (n(r.pct_closeout) / 100) * n(s.closeout_weeks);
    return { weeks, months: 0, cost: n(r.weekly_rate) * weeks };
  }
  const months = n(s.construction_weeks) / WEEKS_PER_MONTH;
  return { weeks: 0, months, cost: n(r.monthly_rate) * months + n(r.one_time) };
}

// ------------------------------------------------------------------ carrying a line

export type Carry = "low" | "avg" | "high" | "ahc";
export const CARRY_LABEL: Record<Carry, string> = { low: "Low bid", avg: "Average of bids", high: "High bid", ahc: "AHC estimate" };

export type LineLite = {
  id: string;
  section: string;
  code: string;
  install: string;
  material: string;
  carry: string | null;
  ahc_estimate: number | string | null;
  epc_material_amount: number | string | null;
  /** 0105: this line carries one bidder's price, whatever the section carries. */
  carry_bidder_id?: string | null;
};

// ------------------------------------------------------------------ leveling (0105)

/**
 * What a bidder's price on a line covers. A blank cell says nothing, so leveling asks:
 *   included  - the price covers this line
 *   excluded  - the bidder left it out; AHC levels it with a plug (its own number)
 *   elsewhere - the bidder covers it inside another line's price, so it adds $0 here
 */
export type BidScope = "included" | "excluded" | "elsewhere";
export const BID_SCOPES: BidScope[] = ["included", "excluded", "elsewhere"];
export const BID_SCOPE_LABEL: Record<BidScope, string> = { included: "Included", excluded: "Excluded", elsewhere: "In another line" };

export type BidEntry = { amount: number | string | null; scope?: string | null; plug?: number | string | null };

/**
 * What taking this bidder would cost on this line, leveled: their price, $0 when they
 * carry it in another line, the plug when they excluded it. null = a hole: no price, or
 * an exclusion with no plug yet.
 */
export function leveledAmount(e: BidEntry | undefined | null): number | null {
  if (!e) return null;
  const scope = (e.scope ?? "included") as BidScope;
  if (scope === "elsewhere") return 0;
  if (scope === "excluded") {
    const plug = e.plug == null || String(e.plug).trim() === "" ? NaN : Number(e.plug);
    return Number.isFinite(plug) && plug >= 0 ? plug : null;
  }
  const a = Number(e.amount);
  return Number.isFinite(a) && a > 0 ? a : null;
}

/** The bidder a line is carried on: its own pick first, then its section's. */
export type CarriedBidder = { id: string; who: string; entry: BidEntry | null; fromLine: boolean };

export type LinePrice = {
  /** null = no price yet: the line is in scope but nothing to carry. */
  amount: number | null;
  basis: string;
  bidCount: number;
  low: number | null;
  high: number | null;
  avg: number | null;
  status: "priced" | "missing" | "excluded" | "self_pending";
};

/**
 * Template Carry Basis, per line. Owner-furnished equipment and lines not in scope carry
 * $0. A subcontracted line carries its bidders' low / average / high or AHC's estimate;
 * with no bids it falls back to AHC's estimate, and with neither it is flagged missing.
 * EPC-furnished material is added on top of the sub's (labor) price.
 */
export function linePrice(l: LineLite, bidAmounts: number[], defaultCarry: Carry, carried?: CarriedBidder | null): LinePrice {
  const bids = bidAmounts.filter((a) => Number.isFinite(a) && a > 0);
  const low = bids.length ? Math.min(...bids) : null;
  const high = bids.length ? Math.max(...bids) : null;
  const avg = bids.length ? bids.reduce((s, a) => s + a, 0) / bids.length : null;
  const base = { bidCount: bids.length, low, high, avg };
  if (l.install === "ns") return { ...base, amount: 0, basis: "Not in scope", status: "excluded" };
  if (carried?.fromLine && isCrewScenario(carried.who)) {
    const amount = leveledAmount(carried.entry);
    return {...base, amount, basis: carried.who, status: amount===null?"missing":"priced"};
  }
  if (l.material === "owner" && l.section === "D") return { ...base, amount: 0, basis: "Owner furnished", status: "excluded" };
  if (l.install === "self") return { ...base, amount: null, basis: "Self-perform (priced in phase 2)", status: "self_pending" };

  const rawAhc = l.ahc_estimate == null || String(l.ahc_estimate).trim() === "" ? NaN : Number(l.ahc_estimate);
  const ahc = Number.isFinite(rawAhc) && rawAhc >= 0 ? rawAhc : null;
  let amount: number | null;
  let basis: string;
  // A bidder is carried when the line picks one, or when the line has no carry of its own
  // and its section carries one. A line's own low / average / high / AHC still wins over
  // the section's bidder.
  const useBidder = carried && (carried.fromLine || !l.carry) ? carried : null;
  const carry = (l.carry as Carry | null) ?? defaultCarry;
  if (useBidder) {
    const e = useBidder.entry;
    const scope = (e?.scope ?? "included") as BidScope;
    amount = leveledAmount(e);
    basis =
      scope === "elsewhere"
        ? `${useBidder.who}: in another line`
        : scope === "excluded"
          ? amount == null
            ? `${useBidder.who} excludes it, no plug yet`
            : `${useBidder.who} excludes it, plugged`
          : amount == null
            ? `${useBidder.who} has no price here`
            : useBidder.who;
  } else if (carry === "ahc" || !bids.length) {
    amount = ahc;
    basis = carry === "ahc" ? "AHC estimate" : ahc != null ? "AHC estimate (no bids yet)" : "No price yet";
  } else {
    amount = carry === "low" ? low : carry === "high" ? high : avg;
    basis = `${CARRY_LABEL[carry]} of ${bids.length} bid${bids.length === 1 ? "" : "s"}`;
  }
  if (amount != null && l.material === "epc" && l.section !== "D") {
    const material = l.epc_material_amount == null || String(l.epc_material_amount).trim() === "" ? 0 : Number(l.epc_material_amount);
    if (!Number.isFinite(material) || material < 0) return {...base,amount:null,basis:"Invalid EPC material amount",status:"missing"};
    amount += material;
    basis += " + EPC material";
  }
  if(amount!==null&&(!Number.isFinite(amount)||amount<0))return {...base,amount:null,basis:"Invalid price",status:"missing"};
  return { ...base, amount, basis, status: amount == null ? "missing" : "priced" };
}

/**
 * Prices every line the one way the page, the save and the tests all use. bidders carry
 * their section; carried marks the one bidder a section is carried on (0105).
 */
export function priceLines<L extends LineLite>(
  lines: L[],
  bidders: { id: string; section: string; name: string; carried?: boolean | null }[],
  entryOf: (lineId: string, bidderId: string) => BidEntry | undefined,
  defaultCarry: Carry,
): Map<string, LinePrice> {
  const out = new Map<string, LinePrice>();
  const sectionCarried = new Map<string, { id: string; name: string }>();
  for (const b of bidders) if (b.carried && !isCrewScenario(b.name)) sectionCarried.set(b.section, b);
  const byId = new Map(bidders.map((b) => [b.id, b]));
  for (const l of lines) {
    const candidates = bidders.filter(b=>b.section===l.section&&!isCrewScenario(b.name)).map(b=>({reference:isReferenceBidder(b.name),amount:leveledAmount(entryOf(l.id,b.id))??0}));
    // A current-project price replaces historical comparison candidates for this line.
    // Explicit carry decisions remain visible and are never silently changed.
    const live=candidates.filter(b=>!b.reference&&b.amount>0);
    const amounts=(live.length?live:candidates).map(b=>b.amount);
    const pick = l.carry_bidder_id ? byId.get(l.carry_bidder_id) : undefined;
    const b = pick ?? sectionCarried.get(l.section);
    const carried: CarriedBidder | null = b
      ? { id: b.id, who: bidderLabel(b.name).who, entry: entryOf(l.id, b.id) ?? null, fromLine: !!pick }
      : null;
    out.set(l.id, linePrice(l, amounts, defaultCarry, carried));
  }
  return out;
}

/** One bidder across a section, leveled: what they quoted, what AHC plugged, and the holes left. */
export type BidderLevel = { quoted: number; plugs: number; total: number; covered: number; gaps: number; lines: number };
export function levelBidder(lineIds: string[], entryOf: (lineId: string) => BidEntry | undefined): BidderLevel {
  const r: BidderLevel = { quoted: 0, plugs: 0, total: 0, covered: 0, gaps: 0, lines: lineIds.length };
  for (const id of lineIds) {
    const e = entryOf(id);
    const v = leveledAmount(e);
    if (v == null) {
      r.gaps++;
      continue;
    }
    r.covered++;
    if ((e?.scope ?? "included") === "excluded") r.plugs += v;
    else r.quoted += v;
    r.total += v;
  }
  return r;
}

// ------------------------------------------------------------------ the sheet

export type SheetLite = Schedule & {
  default_carry: string;
  insurance_pct: number | string;
  bond_pct: number | string;
  contingency_pct: number | string;
  overhead_pct: number | string;
  profit_pct: number | string;
  sales_tax_pct: number | string;
  escalation_pct: number | string;
  allowances: number | string;
  /** 0100. Optional so a sheet read before the migration still prices. */
  state_tax_pct?: number | string | null;
  prevailing_wage?: number | string | null;
  risk_escalation?: number | string | null;
};

export type Rollup = {
  sections: Record<Section, number>;
  missing: number;
  selfPending: number;
  direct: number;
  insurance: number;
  bond: number;
  prevailingWage: number;
  salesTax: number;
  stateTax: number;
  /** Escalation % of direct cost plus the Risk tab's price-risk allowances. */
  escalation: number;
  allowances: number;
  /** H: insurance + bond + prevailing wage + sales tax + state tax + escalation + allowances. */
  commercial: number;
  /** Direct + commercial (template "Base Cost (A to H)"). */
  base: number;
  contingency: number;
  overhead: number;
  profit: number;
  sell: number;
};

/**
 * The template's Summary price build, exactly (RFP Bid Leveling, Summary B38:B52):
 *   direct     = A (GC build) + B..G carried lines
 *   H          = insurance (% of direct) + bond + prevailing wage ($) + sales tax (% of D)
 *                + state contractor tax (% of direct) + escalation (% of direct + Risk tab $)
 *                + allowances ($)
 *   base       = direct + H
 *   contingency, overhead = % of base
 *   sell       = (base + contingency + overhead) / (1 - profit)
 * The bond is a share of the sell price, so it is solved for: bond = b * sell.
 */
export function rollup(sheet: SheetLite, gc: GcRow[], prices: { section: string; price: LinePrice }[]): Rollup {
  const sections = { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0, G: 0 } as Record<Section, number>;
  sections.A = gc.reduce((s, r) => s + gcRowCost(r, sheet).cost, 0);
  let missing = 0;
  let selfPending = 0;
  for (const { section, price } of prices) {
    if (price.status === "missing") missing++;
    if (price.status === "self_pending") selfPending++;
    sections[section as Section] += price.amount ?? 0;
  }
  const direct = Object.values(sections).reduce((s, v) => s + v, 0);
  const pct = (v: number | string | null | undefined) => n(v) / 100;
  const insurance = direct * pct(sheet.insurance_pct);
  const prevailingWage = n(sheet.prevailing_wage);
  const salesTax = sections.D * pct(sheet.sales_tax_pct);
  const stateTax = direct * pct(sheet.state_tax_pct);
  const escalation = direct * pct(sheet.escalation_pct) + n(sheet.risk_escalation);
  const allowances = n(sheet.allowances);
  const other = prevailingWage + salesTax + stateTax + escalation + allowances;
  const c = pct(sheet.contingency_pct);
  const o = pct(sheet.overhead_pct);
  const p = pct(sheet.profit_pct);
  const b = pct(sheet.bond_pct);
  const k = p < 1 ? (1 + c + o) / (1 - p) : 1 + c + o;
  const bond = b * k < 1 ? (b * (direct + insurance + other) * k) / (1 - b * k) : 0;
  const commercial = insurance + bond + other;
  const base = direct + commercial;
  const contingency = base * c;
  const overhead = base * o;
  const full = base + contingency + overhead;
  const sell = p < 1 ? full / (1 - p) : full;
  return {
    sections, missing, selfPending, direct, insurance, bond, prevailingWage, salesTax, stateTax, escalation, allowances,
    commercial, base, contingency, overhead, profit: sell - full, sell,
  };
}

export const perWatt = (sell: number, mwDc: number | null | undefined) => (mwDc && mwDc > 0 ? sell / (mwDc * 1_000_000) : null);

// ------------------------------------------------------------------ saving as a bid revision

/** BD's six breakdown categories (0081). Equipment splits by what it is. */
const MECH_EQUIPMENT = new Set(["D-1", "D-3", "D-4", "D-5"]);
export type BreakdownLine = { category: "gc" | "civil" | "mechanical" | "electrical" | "ohp" | "bonds_insurance"; label: string; amount: number };

/** The rollup as BD price breakdown lines. They add up to the sell price to the cent. */
export function breakdown(r: Rollup, dLines: { code: string; amount: number }[]): BreakdownLine[] {
  const dMech = dLines.filter((d) => MECH_EQUIPMENT.has(d.code)).reduce((s, d) => s + d.amount, 0);
  const dElec = r.sections.D - dMech;
  const lines: BreakdownLine[] = [
    { category: "gc", label: "A General conditions", amount: r.sections.A },
    { category: "gc", label: "B Engineering", amount: r.sections.B },
    { category: "civil", label: "C Civil", amount: r.sections.C },
    { category: "mechanical", label: "D Equipment: modules, racking, piles, spares", amount: dMech },
    { category: "electrical", label: "D Equipment: electrical", amount: dElec },
    { category: "mechanical", label: "E Mechanical", amount: r.sections.E },
    { category: "electrical", label: "F Electrical", amount: r.sections.F },
    { category: "electrical", label: "G Commissioning", amount: r.sections.G },
    { category: "gc", label: "Prevailing wage, taxes, escalation and allowances", amount: r.prevailingWage + r.salesTax + r.stateTax + r.escalation + r.allowances },
    { category: "ohp", label: "Contingency, overhead and profit", amount: r.contingency + r.overhead + r.profit },
    { category: "bonds_insurance", label: "Insurance and bond", amount: r.insurance + r.bond },
  ];
  const rounded = lines.map((l) => ({ ...l, amount: Math.round(l.amount * 100) / 100 }));
  // Any rounding cent goes on the computed markup line, never on a priced scope, so the
  // breakdown ties to the price exactly and every quoted line stays as quoted.
  const diff = Math.round((Math.round(r.sell * 100) / 100 - rounded.reduce((s, l) => s + l.amount, 0)) * 100) / 100;
  if (diff) {
    const ohp = rounded.find((l) => l.category === "ohp")!;
    ohp.amount = Math.round((ohp.amount + diff) * 100) / 100;
  }
  return rounded.filter((l) => l.amount !== 0);
}

// ------------------------------------------------------------------ quantities from takeoff

export type TakeoffLite = { scope_code: string; quantity: number | string | null; unit: string; is_pay_item: boolean; label: string };

/**
 * Takeoff -> bid sheet quantities. A line priced in the scope's own unit (C-13 LF, C-3 AC)
 * takes the measured quantity; an LS line keeps qty 1 and carries what was measured
 * behind it as its basis note. bidCodeOf maps a takeoff scope to its template code.
 */
export function quantitiesFromTakeoff(
  items: TakeoffLite[],
  bidCodeOf: (scope: string) => { code: string | null; unit: string | null },
): Map<string, { qty: number | null; note: string | null }> {
  const by = new Map<string,{sum:number;perUnit:Map<string,{sum:number;count:number}>;lineUnit:string;issues:Set<string>}>();
  const convert=(q:number,have:string,want:string):number|null=>have===want?q:have==="SF"&&want==="AC"?q/43560:have==="AC"&&want==="SF"?q*43560:null;
  for(const i of items){
    if(!i.is_pay_item)continue;
    const {code,unit}=bidCodeOf(i.scope_code);
    if(!code)continue;
    const want=(unit??"").trim().toUpperCase(),have=i.unit.trim().toUpperCase();
    const e=by.get(code)??{sum:0,perUnit:new Map<string,{sum:number;count:number}>(),lineUnit:want,issues:new Set<string>()};
    by.set(code,e);
    if(e.lineUnit!==want)e.issues.add("conflicting target units");
    const q=i.quantity==null||String(i.quantity).trim()===""?NaN:Number(i.quantity);
    if(!Number.isFinite(q)||q<0){e.issues.add("missing or invalid quantity: "+i.label);continue;}
    if(!have||!want){e.issues.add("missing unit: "+i.label);continue;}
    if(want==="LS"){
      const part=e.perUnit.get(have)??{sum:0,count:0};
      part.sum+=q;part.count++;e.perUnit.set(have,part);
    }else{
      const converted=convert(q,have,want);
      if(converted===null)e.issues.add("incompatible units "+have+" / "+want+": "+i.label);
      else e.sum+=converted;
    }
  }
  const fmtQ=(v:number)=>v.toLocaleString("en-US",{maximumFractionDigits:2});
  const out=new Map<string,{qty:number|null;note:string|null}>();
  for(const [code,e] of Array.from(by.entries())){
    if(e.issues.size){out.set(code,{qty:null,note:"Review required - "+Array.from(e.issues).join("; ")});continue;}
    if(e.lineUnit==="LS"){
      const parts=Array.from(e.perUnit.entries()).map(([u,x])=>fmtQ(x.sum)+" "+u+(x.count>1?" over "+x.count+" takeoff lines":""));
      out.set(code,{qty:1,note:"Measured: "+parts.join(", ")});
    }else out.set(code,{qty:Math.round(e.sum*1000)/1000,note:null});
  }
  return out;
}

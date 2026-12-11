// Reads an AHC "RFP Bid Leveling" workbook (the template built in Claude chat) into plain
// data the bid sheet can load: project setup, rates, every line with its bidders' prices,
// the A GC Build rows and the Bidders tab. Also re-prices the workbook with the platform's
// own rules so an import can prove it reproduces the sheet's sell price before loading.
import { readFileSync } from "node:fs";
import * as XLSX from "xlsx";
import { CATALOG, type Section } from "../../src/lib/bid-sheet";

type Cell = string | number | boolean | null;
type Row = Cell[];

export type LevelingLine = {
  section: Exclude<Section, "A">;
  code: string;
  name: string;
  required: string; // Yes / Review / No
  uom: string;
  qty: number | null;
  furnish: string; // AHC / Sub / Owner
  ahcEstimate: number | null;
  bids: { bidder: string; amount: number }[];
  carry: string; // "", Low, Average, High, AHC Estimate, Not in Scope, Owner Furnished
  carried: number | "NO PRICE";
  notes: string;
  inCatalog: boolean;
};
export type LevelingGcRow =
  | { kind: "staff"; code: string; item: string; weekly: number; precon: number; construction: number; closeout: number; cost: number; notes: string }
  | { kind: "facility"; code: string; item: string; monthly: number; oneTime: number; cost: number; notes: string };
export type LevelingBidder = { name: string; packages: string; status: string; contact: string; email: string; notes: string; declared: number | null };
export type Leveling = {
  file: string;
  project: Record<string, Cell>;
  rates: { insurance: number; bond: number; contingency: number; overhead: number; profit: number; carry: string; salesTax: number; escalationPct: number; stateTax: number; prevailingWage: number; allowances: number };
  riskEscalation: number; // H-6 less the escalation % (the Risk tab's price-risk allowances)
  sheetTotals: Record<string, number>; // A..G, direct, sell as the workbook computed them
  schedule: { precon: number; construction: number; closeout: number };
  lines: LevelingLine[];
  gc: LevelingGcRow[];
  bidders: LevelingBidder[];
  warnings: string[];
};

const num = (v: Cell): number | null => (typeof v === "number" ? v : v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const str = (v: Cell) => (v == null ? "" : String(v).trim());
const rows = (wb: XLSX.WorkBook, tab: string): Row[] =>
  wb.Sheets[tab] ? XLSX.utils.sheet_to_json<Row>(wb.Sheets[tab], { header: 1, raw: true, defval: null }) : [];
const catalogCodes = new Set(CATALOG.map((c) => c.code));

export function readLeveling(path: string): Leveling {
  const wb = XLSX.read(readFileSync(path));
  const warnings: string[] = [];

  // Summary: label in A, value in B.
  const summary = new Map<string, Cell>();
  for (const r of rows(wb, "Summary")) if (str(r[0])) summary.set(str(r[0]), r[1] ?? null);
  const pick = (re: RegExp): Cell => {
    for (const [k, v] of Array.from(summary)) if (re.test(k)) return v;
    return null;
  };
  const project = {
    projectId: pick(/^Project ID/), name: pick(/^Project Name/), owner: pick(/^Owner/), state: pick(/^State$/), county: pick(/^County/),
    mwdc: pick(/^MWdc/), mwac: pick(/^MWac/), drawings: pick(/^Drawing Revision/), bidDue: pick(/^Bid Due/), priorBid: pick(/^Prior Bid/), estimator: pick(/^Estimator/),
  };
  const rate = (re: RegExp) => num(pick(re)) ?? 0;
  const rates = {
    insurance: rate(/^AHC Insurance %/), bond: rate(/^AHC Payment & Performance Bond %/), contingency: rate(/^Contingency %/),
    overhead: rate(/^Overhead %/), profit: rate(/^Profit Margin %/), carry: str(pick(/^Carry Basis/)) || "Average",
    salesTax: rate(/^Sales Tax %/), escalationPct: rate(/^Escalation %/), stateTax: rate(/^State Contractor Bond/),
    prevailingWage: rate(/^Prevailing Wage/), allowances: rate(/^Allowances/),
  };
  const sheetTotals: Record<string, number> = {};
  for (const s of ["A", "B", "C", "D", "E", "F", "G"]) sheetTotals[s] = num(pick(new RegExp(`^${s}  `))) ?? 0;
  sheetTotals.direct = rate(/^Direct Cost/);
  sheetTotals.escalation = rate(/^H-6/);
  sheetTotals.bond = rate(/^H-2/);
  sheetTotals.sell = rate(/^EPC Sell Price/);
  const riskEscalation = sheetTotals.escalation - rates.escalationPct * sheetTotals.direct;

  // Section tabs: bidders are the columns between "AHC Estimate ($)" and "Low Bid ($)".
  const lines: LevelingLine[] = [];
  for (const tab of wb.SheetNames) {
    const m = /^([B-G]) /.exec(tab);
    if (!m) continue;
    const section = m[1] as LevelingLine["section"];
    const data = rows(wb, tab);
    const head = (data[0] ?? []).map(str);
    const col = (name: string) => head.findIndex((h) => h.toLowerCase().startsWith(name.toLowerCase()));
    const c = {
      code: col("Code"), name: col("Bid Line Item"), required: col("Required"), uom: col("UOM"), qty: col("AHC Qty"),
      furnish: col("Furnish By"), est: col("AHC Estimate"), low: col("Low Bid"), carry: col("Carry Basis"),
      carried: col("Carried Price"), notes: col("Notes"),
    };
    if (Object.values(c).some((i) => i < 0)) {
      warnings.push(`${tab}: header not on the template layout (${head.join(" | ")})`);
      continue;
    }
    const bidderCols = Array.from({ length: c.low - c.est - 1 }, (_, i) => c.est + 1 + i);
    for (const r of data.slice(1)) {
      const code = str(r[c.code]);
      if (!code || code === "TOTAL") continue;
      const carriedRaw = r[c.carried];
      lines.push({
        section, code, name: str(r[c.name]), required: str(r[c.required]), uom: str(r[c.uom]), qty: num(r[c.qty]),
        furnish: str(r[c.furnish]), ahcEstimate: num(r[c.est]),
        bids: bidderCols.map((i) => ({ bidder: head[i], amount: num(r[i]) ?? 0 })).filter((b) => b.amount > 0),
        carry: str(r[c.carry]),
        carried: str(carriedRaw) === "NO PRICE" ? "NO PRICE" : num(carriedRaw) ?? 0,
        notes: str(r[c.notes]),
        inCatalog: catalogCodes.has(code),
      });
    }
  }

  // A GC Build.
  const gcData = rows(wb, "A GC Build");
  const gcVal = (label: RegExp) => num(gcData.find((r) => label.test(str(r[0])))?.[1] ?? null) ?? 0;
  const schedule = { precon: gcVal(/^Preconstruction/), construction: gcVal(/^Construction on site/), closeout: gcVal(/^Closeout/) };
  const gc: LevelingGcRow[] = [];
  let mode: "staff" | "facility" | null = null;
  for (const r of gcData) {
    const a = str(r[0]);
    const b = str(r[1]);
    if (/^STAFFING/.test(a)) mode = "staff";
    else if (/^SITE FACILITIES/.test(a)) mode = "facility";
    else if (/subtotal|^TOTAL/i.test(b) || /^ROLLUP/.test(a)) mode = mode && /^ROLLUP/.test(a) ? null : mode;
    if (/^ROLLUP/.test(a)) break;
    if (!mode || !/^A-\d+/.test(a)) continue;
    if (mode === "staff")
      gc.push({ kind: "staff", code: a, item: b, weekly: num(r[2]) ?? 0, precon: num(r[3]) ?? 0, construction: num(r[4]) ?? 0, closeout: num(r[5]) ?? 0, cost: num(r[7]) ?? 0, notes: str(r[8]) });
    else gc.push({ kind: "facility", code: a, item: b, monthly: num(r[2]) ?? 0, oneTime: num(r[4]) ?? 0, cost: num(r[7]) ?? 0, notes: str(r[8]) });
  }

  // Bidders tab.
  const bd = rows(wb, "Bidders");
  const bh = (bd[0] ?? []).map(str);
  const bc = (name: string) => bh.findIndex((h) => h.toLowerCase().startsWith(name.toLowerCase()));
  const bidders: LevelingBidder[] = bd
    .slice(1)
    .filter((r) => str(r[bc("Subcontractor")]))
    .map((r) => ({
      name: str(r[bc("Subcontractor")]), packages: str(r[bc("Package")]), status: str(r[bc("Status")]), contact: str(r[bc("Contact")]),
      email: str(r[bc("Email")]), notes: str(r[bc("Notes")]), declared: num(r[bc("Declared Bid")]),
    }));

  return { file: path.split("/").pop()!, project, rates, riskEscalation, sheetTotals, schedule, lines, gc, bidders, warnings };
}

/** The workbook's own price build (Summary B38:B52), from section totals. */
export function templateSell(t: { A: number; B: number; C: number; D: number; E: number; F: number; G: number }, r: Leveling["rates"], riskEscalation: number) {
  const direct = t.A + t.B + t.C + t.D + t.E + t.F + t.G;
  const insurance = r.insurance * direct;
  const other = r.prevailingWage + r.salesTax * t.D + r.stateTax * direct + r.escalationPct * direct + riskEscalation + r.allowances;
  const k = (1 + r.contingency + r.overhead) / (1 - r.profit);
  const bond = (r.bond * (direct + insurance + other) * k) / (1 - r.bond * k);
  const base = direct + insurance + bond + other;
  return { direct, insurance, bond, other, base, contingency: base * r.contingency, overhead: base * r.overhead, sell: (base * (1 + r.contingency + r.overhead)) / (1 - r.profit) };
}

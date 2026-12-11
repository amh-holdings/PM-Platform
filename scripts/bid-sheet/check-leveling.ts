// Dry run: read each leveling workbook, re-price it with the platform's rules and report
// whether it reproduces the workbook's own line, section and sell prices. Writes nothing.
//   npx tsx scripts/bid-sheet/check-leveling.ts <file.xlsx> [...]
import { gcRowCost, linePrice, rollup, type Carry } from "../../src/lib/bid-sheet";
import { readLeveling, templateSell, type Leveling, type LevelingLine } from "./leveling-xlsx";

const CARRY: Record<string, Carry> = { Low: "low", Average: "avg", High: "high", "AHC Estimate": "ahc" };
export function toLine(l: LevelingLine) {
  const ownerCarry = l.carry === "Owner Furnished";
  const install = l.required === "No" || l.carry === "Not in Scope" || (ownerCarry && l.section !== "D") ? "ns" : "sub";
  const material = ownerCarry ? "owner" : l.furnish === "AHC" ? "epc" : "sub";
  return { id: l.code, section: l.section, code: l.code, install, material, carry: CARRY[l.carry] ?? null, ahc_estimate: l.ahcEstimate, epc_material_amount: 0 };
}
const money = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

function check(lv: Leveling) {
  const def = CARRY[lv.rates.carry] ?? "avg";
  const sections = { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0, G: 0 } as Record<string, number>;
  const lineMiss: string[] = [];
  const prices = lv.lines.map((l) => {
    const p = linePrice(toLine(l), l.bids.map((b) => b.amount), def);
    const want = l.carried === "NO PRICE" ? null : l.carried;
    if ((p.amount ?? null) !== want && Math.abs((p.amount ?? 0) - (want ?? 0)) > 0.005) lineMiss.push(`${l.code}: sheet ${want ?? "NO PRICE"} vs ours ${p.amount ?? "none"} (${l.carry || "default"}, req ${l.required})`);
    sections[l.section] += p.amount ?? 0;
    return { section: l.section, price: p };
  });
  const schedule = { precon_weeks: lv.schedule.precon, construction_weeks: lv.schedule.construction, closeout_weeks: lv.schedule.closeout };
  const gcRows = lv.gc.map((g) =>
    g.kind === "staff"
      ? { kind: "staff", weekly_rate: g.weekly, pct_precon: g.precon * 100, pct_construction: g.construction * 100, pct_closeout: g.closeout * 100, monthly_rate: null, one_time: null }
      : { kind: "facility", weekly_rate: null, pct_precon: null, pct_construction: null, pct_closeout: null, monthly_rate: g.monthly, one_time: g.oneTime },
  );
  sections.A = gcRows.reduce((s, r) => s + gcRowCost(r, schedule).cost, 0);
  const secMiss = Object.keys(sections).filter((s) => Math.abs(sections[s] - lv.sheetTotals[s]) > 0.01).map((s) => `${s}: sheet ${money(lv.sheetTotals[s])} vs ours ${money(sections[s])}`);
  const tmpl = templateSell(sections as never, lv.rates, lv.riskEscalation);
  const pct = (v: number) => v * 100;
  const current = rollup(
    { ...schedule, default_carry: def, insurance_pct: pct(lv.rates.insurance), bond_pct: pct(lv.rates.bond), contingency_pct: pct(lv.rates.contingency), overhead_pct: pct(lv.rates.overhead), profit_pct: pct(lv.rates.profit), sales_tax_pct: pct(lv.rates.salesTax), escalation_pct: pct(lv.rates.escalationPct), allowances: lv.rates.allowances + lv.riskEscalation + lv.rates.prevailingWage },
    gcRows, prices,
  );
  const bidderNames = new Set(lv.lines.flatMap((l) => l.bids.map((b) => b.bidder)));
  console.log(`\n===== ${lv.file}`);
  console.log(`project: ${lv.project.name} | owner ${lv.project.owner} | ${lv.project.mwdc} MWdc | ${lv.project.state} ${lv.project.county} | id ${lv.project.projectId} | prior ${lv.project.priorBid}`);
  console.log(`lines ${lv.lines.length} (not in catalog: ${lv.lines.filter((l) => !l.inCatalog).map((l) => l.code).join(", ") || "none"}) | gc rows ${lv.gc.length} | bidder columns priced ${bidderNames.size} | Bidders tab ${lv.bidders.length}`);
  console.log(`rates: ins ${lv.rates.insurance} bond ${lv.rates.bond} cont ${lv.rates.contingency} oh ${lv.rates.overhead} profit ${lv.rates.profit} carry ${lv.rates.carry} | risk escalation ${money(lv.riskEscalation)} | PW ${lv.rates.prevailingWage} allow ${lv.rates.allowances} stateTax ${lv.rates.stateTax}`);
  console.log(`line mismatches: ${lineMiss.length}`); lineMiss.forEach((m) => console.log("   ", m));
  console.log(`section mismatches: ${secMiss.length}`); secMiss.forEach((m) => console.log("   ", m));
  console.log(`sell: sheet ${money(lv.sheetTotals.sell)} | template math ${money(tmpl.sell)} | platform today ${money(current.sell)} (off ${money(current.sell - lv.sheetTotals.sell)})`);
  if (lv.warnings.length) console.log("warnings:", lv.warnings);
  console.log("bidders:", Array.from(bidderNames).join(" ; "));
}

for (const f of process.argv.slice(2)) check(readLeveling(f));

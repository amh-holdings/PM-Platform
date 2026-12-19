/**
 * Bid sheet math: the template's catalog, carry basis, A GC Build, the summary rollup,
 * the BD breakdown, and quantities from takeoff.
 *
 * Run: npx tsx scripts/bid-sheet/run-tests.ts
 */
import { describe, it, expect, run } from "../takeoff/mini-test";
import {
  CATALOG, GC_SEED, bidderLabel, breakdown, coverage, gcRowCost, isReferenceBidder, isSubOverhead, levelBidder, leveledAmount, linePrice, perWatt, priceLines, quantitiesFromTakeoff, rollup,
  type BidEntry, type GcRow, type LineLite, type SheetLite,
} from "../../src/lib/bid-sheet";

const sched = { precon_weeks: 6, construction_weeks: 16, closeout_weeks: 4 };
const sheet: SheetLite = { ...sched, default_carry: "avg", insurance_pct: 1, bond_pct: 2, contingency_pct: 5, overhead_pct: 0, profit_pct: 8, sales_tax_pct: 0, escalation_pct: 0, allowances: 0 };
const line = (o: Partial<LineLite> = {}): LineLite => ({ id: "l", section: "C", code: "C-13", install: "sub", material: "sub", carry: null, ahc_estimate: null, epc_material_amount: null, ...o });
const gcRow = (o: Partial<GcRow>): GcRow => ({ kind: "staff", weekly_rate: 0, pct_precon: 0, pct_construction: 0, pct_closeout: 0, monthly_rate: 0, one_time: 0, ...o });

describe("the template's catalog", () => {
  it("has every line in sections B to G", () => {
    const count = (s: string) => CATALOG.filter((l) => l.section === s).length;
    expect([count("B"), count("C"), count("D"), count("E"), count("F"), count("G")]).toEqual([30, 23, 17, 13, 19, 13]);
  });
  it("codes are unique", () => expect(new Set(CATALOG.map((l) => l.code)).size).toBe(CATALOG.length));
  it("knows the sub's own overhead lines", () => {
    expect(isSubOverhead("C-GC3")).toBe(true);
    expect(isSubOverhead("F-INS")).toBe(true);
    expect(isSubOverhead("C-13")).toBe(false);
  });
});

describe("reading bidder names", () => {
  it("splits the company from the bid date", () => {
    const b = bidderLabel("Lumina (Farmcrest 12/1/26 REV01)");
    expect([b.who, b.detail, b.reference]).toEqual(["Lumina", "Farmcrest 12/1/26 REV01", false]);
  });
  it("knows a past-bid reference price", () => {
    expect(isReferenceBidder("Past Bids - VA ref rate (By State 11/19/26)")).toBe(true);
    expect(isReferenceBidder("SCS (Farmcrest 12/1/26 REV4)")).toBe(false);
    expect(bidderLabel("Past Bids - VA ref rate (By State 11/19/26)").who).toBe("Past bids: VA ref rate");
  });
  it("a plain name stays as it is", () => expect(bidderLabel("Hercules").who).toBe("Hercules"));
  it("grades coverage by live bids", () => expect([coverage(3), coverage(1), coverage(0)]).toEqual(["solid", "thin", "none"]));
});

describe("A GC Build, as the template computes it", () => {
  it("staff: weekly rate x weeks charged in each phase", () => {
    // Project manager: 25% of 6 + 25% of 16 + 25% of 4 = 6.5 weeks at $4,500
    const pm = GC_SEED[0];
    expect(gcRowCost(gcRow(pm), sched).weeks).toBe(6.5);
    expect(gcRowCost(gcRow(pm), sched).cost).toBe(29250);
  });
  it("facility: monthly rate x months on site + one-time", () => {
    const trailer = GC_SEED.find((r) => r.item === "Office trailer rental")!;
    const c = gcRowCost(gcRow({ ...trailer }), sched);
    expect(c.months).toBeCloseTo(16 / 4.333, 6);
    expect(c.cost).toBeCloseTo(1200 * (16 / 4.333) + 3500, 6);
  });
});

describe("carrying a line (template Carry Basis)", () => {
  it("average, low, high of the bids", () => {
    expect(linePrice(line(), [100000, 90000], "avg").amount).toBe(95000);
    expect(linePrice(line({ carry: "low" }), [100000, 90000], "avg").amount).toBe(90000);
    expect(linePrice(line({ carry: "high" }), [100000, 90000], "avg").amount).toBe(100000);
  });
  it("a zero or blank bid is not a bid", () => expect(linePrice(line(), [100000, 0], "avg").amount).toBe(100000));
  it("AHC estimate when chosen, and as the fallback with no bids", () => {
    expect(linePrice(line({ carry: "ahc", ahc_estimate: 77000 }), [100000], "avg").amount).toBe(77000);
    const fb = linePrice(line({ ahc_estimate: "64000" }), [], "avg");
    expect(fb.amount).toBe(64000);
    expect(fb.basis).toMatch(/no bids yet/);
  });
  it("no bids and no estimate is flagged, not carried at zero", () => {
    const m = linePrice(line(), [], "avg");
    expect(m.amount).toBe(null);
    expect(m.status).toBe("missing");
  });
  it("not in scope and owner-furnished equipment carry nothing", () => {
    expect(linePrice(line({ install: "ns" }), [100000], "avg").amount).toBe(0);
    expect(linePrice(line({ section: "D", code: "D-1", material: "owner" }), [500000], "avg").amount).toBe(0);
  });
  it("EPC-furnished material is added to the sub's labor price", () => {
    expect(linePrice(line({ material: "epc", epc_material_amount: 36000 }), [60000], "avg").amount).toBe(96000);
  });
  it("self-perform waits for phase 2 and is not counted as zero", () => {
    const s = linePrice(line({ install: "self" }), [100000], "avg");
    expect(s.status).toBe("self_pending");
    expect(s.amount).toBe(null);
  });
});

describe("the summary", () => {
  const prices = [
    { section: "C", price: linePrice(line(), [100000], "avg") },
    { section: "D", price: linePrice(line({ section: "D", code: "D-1" }), [400000], "avg") },
    { section: "D", price: linePrice(line({ section: "D", code: "D-10", id: "x" }), [100000], "avg") },
    { section: "F", price: linePrice(line({ section: "F", code: "F-3" }), [], "avg") },
  ];
  const r = rollup(sheet, [], prices);

  it("template price build: contingency on base cost, bond and profit a share of sell", () => {
    expect(r.direct).toBe(600000);
    expect(r.insurance).toBe(6000);
    expect(r.bond).toBeCloseTo(r.sell * 0.02, 6);
    expect(r.base).toBeCloseTo(606000 + r.bond, 6);
    expect(r.contingency).toBeCloseTo(r.base * 0.05, 6);
    expect(r.profit).toBeCloseTo(r.sell * 0.08, 6);
    expect(r.sell).toBeCloseTo((r.base + r.contingency) / 0.92, 6);
  });
  it("reproduces the Farmcrest workbook's sell price (Summary B52)", () => {
    const at = (section: string, amount: number) => ({ section, price: { amount, basis: "", bidCount: 1, low: amount, high: amount, avg: amount, status: "priced" as const } });
    const fr = rollup(
      { ...sheet, construction_weeks: 21, precon_weeks: 30, closeout_weeks: 6, contingency_pct: 8, risk_escalation: 298878 },
      [gcRow({ kind: "facility", monthly_rate: 0, one_time: 367702.0759289176 })],
      [at("B", 295000), at("C", 1802525.52), at("D", 3144658.6566666667), at("E", 697270.75), at("F", 1044373.08), at("G", 100000)],
    );
    expect(fr.bond).toBeCloseTo(188132.6191917913, 4);
    expect(fr.contingency).toBeCloseTo(641044.4802090665, 4);
    expect(fr.sell).toBeCloseTo(9406630.959589565, 4);
  });
  it("counts lines with no price yet", () => expect(r.missing).toBe(1));
  it("sales tax applies to equipment only", () => {
    expect(rollup({ ...sheet, sales_tax_pct: 6 }, [], prices).salesTax).toBe(30000);
  });
  it("$ per watt DC", () => expect(perWatt(1_282_000, 1.282)).toBe(1));

  it("the BD breakdown adds up to the sell price to the cent", () => {
    const b = breakdown(r, [{ code: "D-1", amount: 400000 }, { code: "D-10", amount: 100000 }]);
    const total = Math.round(b.reduce((s, l) => s + l.amount, 0) * 100) / 100;
    expect(total).toBe(Math.round(r.sell * 100) / 100);
    expect(b.find((l) => l.label.startsWith("D Equipment: modules"))?.amount).toBe(400000);
    expect(b.find((l) => l.label === "D Equipment: electrical")?.amount).toBe(100000);
  });
});

describe("quantities from takeoff", () => {
  const codeOf = (s: string) =>
    ({ FENCE: { code: "C-13", unit: "LF" }, ES: { code: "C-10", unit: "LS" }, BOUNDARY: { code: null, unit: null } } as Record<string, { code: string | null; unit: string | null }>)[s] ?? { code: null, unit: null };
  const q = quantitiesFromTakeoff(
    [
      { scope_code: "FENCE", quantity: "3177.35", unit: "LF", is_pay_item: true, label: "Permanent fencing and gates" },
      { scope_code: "ES", quantity: 2038.29, unit: "LF", is_pay_item: true, label: "Erosion and sediment control" },
      { scope_code: "ES", quantity: 637.18, unit: "LF", is_pay_item: true, label: "Erosion and sediment control" },
      { scope_code: "FENCE", quantity: 3202.47, unit: "LF", is_pay_item: false, label: "Permanent fencing and gates" },
      { scope_code: "BOUNDARY", quantity: 64, unit: "AC", is_pay_item: false, label: "Survey area" },
    ],
    codeOf,
  );
  it("a line in the scope's unit takes the measured quantity, counted lines only", () => expect(q.get("C-13")?.qty).toBe(3177.35));
  it("an LS line stays 1 and shows what was measured behind it", () => {
    expect(q.get("C-10")?.qty).toBe(1);
    expect(q.get("C-10")?.note).toBe("Measured: 2,675.47 LF over 2 takeoff lines");
  });
});

describe("leveling (0105)", () => {
  // Civil: SCS bids every line, Hercules bids the fence only. Low on each line would mix them.
  const lines = [
    line({ id: "fence", code: "C-13" }),
    line({ id: "grade", code: "C-6" }),
    line({ id: "roads", code: "C-7" }),
  ];
  const bidders = [
    { id: "scs", section: "C", name: "SCS (Farmcrest 12/1/26 REV4)", carried: false },
    { id: "herc", section: "C", name: "Hercules (Farmcrest 11/16/26)", carried: false },
  ];
  const entries: Record<string, BidEntry> = {
    "fence:scs": { amount: 300000 },
    "grade:scs": { amount: 900000 },
    "roads:scs": { amount: 0, scope: "excluded", plug: 120000 },
    "fence:herc": { amount: 250000 },
  };
  const of = (l: string, b: string) => entries[`${l}:${b}`];

  it("levels each kind of entry", () => {
    expect(leveledAmount({ amount: 5 })).toBe(5);
    expect(leveledAmount({ amount: 0, scope: "elsewhere" })).toBe(0);
    expect(leveledAmount({ amount: 0, scope: "excluded", plug: 7 })).toBe(7);
    expect(leveledAmount({ amount: 9, scope: "excluded", plug: null })).toBe(null);
    expect(leveledAmount(undefined)).toBe(null);
    expect(leveledAmount({ amount: 0 })).toBe(null);
  });

  it("a plug counts toward low / average / high, as the cost of taking that sub", () => {
    const p = priceLines(lines, bidders, of, "low");
    expect(p.get("roads")!.amount).toBe(120000);
    expect(p.get("fence")!.amount).toBe(250000);
  });

  it("an existing sheet with no carried bidder prices exactly as before", () => {
    const before = linePrice(lines[0], [300000, 250000], "avg");
    expect(priceLines(lines, bidders, (l, b) => (entries[`${l}:${b}`]?.scope ? undefined : entries[`${l}:${b}`]), "avg").get("fence")).toEqual(before);
  });

  it("carrying a sub prices the section on that sub, plugs included", () => {
    const p = priceLines(lines, bidders.map((b) => ({ ...b, carried: b.id === "scs" })), of, "low");
    expect([p.get("fence")!.amount, p.get("grade")!.amount, p.get("roads")!.amount]).toEqual([300000, 900000, 120000]);
    expect(p.get("roads")!.basis).toBe("SCS excludes it, plugged");
  });

  it("reviewed crew candidates never blend into live quotes and require an explicit line carry", () => {
    const crew={id:"crew",section:"C",name:"Crew scenario - 1",carried:false};
    const values=(lineId:string,bidderId:string)=>bidderId==="crew"&&lineId==="fence"?{amount:98000}:of(lineId,bidderId);
    expect(priceLines(lines,[...bidders,crew],values,"avg").get("fence")!.amount).toBe(275000);
    const selected=lines.map(l=>l.id==="fence"?{...l,install:"self",carry_bidder_id:"crew",material:"epc",epc_material_amount:1000}:l);
    expect(priceLines(selected,[...bidders,crew],values,"avg").get("fence")!.amount).toBe(98000);
  });

  it("a line can carry its own sub over the section's", () => {
    const withPick = lines.map((l) => (l.id === "fence" ? { ...l, carry_bidder_id: "herc" } : l));
    const p = priceLines(withPick, bidders.map((b) => ({ ...b, carried: b.id === "scs" })), of, "low");
    expect(p.get("fence")!.amount).toBe(250000);
    expect(p.get("grade")!.amount).toBe(900000);
  });

  it("a line's own basis wins over the section's sub", () => {
    const own = lines.map((l) => (l.id === "fence" ? { ...l, carry: "high" } : l));
    const p = priceLines(own, bidders.map((b) => ({ ...b, carried: b.id === "scs" })), of, "low");
    expect(p.get("fence")!.amount).toBe(300000);
  });

  it("a carried sub with no price on a line leaves it missing, never $0", () => {
    const p = priceLines(lines, bidders.map((b) => ({ ...b, carried: b.id === "herc" })), of, "low");
    expect(p.get("grade")!.status).toBe("missing");
    expect(p.get("grade")!.basis).toBe("Hercules has no price here");
  });

  it("an exclusion with no plug is missing, and says so", () => {
    const e: Record<string, BidEntry> = { ...entries, "roads:scs": { amount: 0, scope: "excluded", plug: null } };
    const p = priceLines(lines, bidders.map((b) => ({ ...b, carried: b.id === "scs" })), (l, b) => e[`${l}:${b}`], "low");
    expect(p.get("roads")!.status).toBe("missing");
    expect(p.get("roads")!.basis).toBe("SCS excludes it, no plug yet");
  });

  it("in another line carries $0 and is not a missing price", () => {
    const e: Record<string, BidEntry> = { ...entries, "roads:scs": { amount: 0, scope: "elsewhere" } };
    const p = priceLines(lines, bidders.map((b) => ({ ...b, carried: b.id === "scs" })), (l, b) => e[`${l}:${b}`], "low");
    expect([p.get("roads")!.amount, p.get("roads")!.status]).toEqual([0, "priced"]);
  });

  it("levels a sub across a section: quoted, plugs, holes", () => {
    const ids = lines.map((l) => l.id);
    expect(levelBidder(ids, (id) => of(id, "scs"))).toEqual({ quoted: 1200000, plugs: 120000, total: 1320000, covered: 3, gaps: 0, lines: 3 });
    expect(levelBidder(ids, (id) => of(id, "herc"))).toEqual({ quoted: 250000, plugs: 0, total: 250000, covered: 1, gaps: 2, lines: 3 });
  });

  it("EPC material still adds on top of a carried sub", () => {
    const m = [line({ id: "fence", material: "epc", epc_material_amount: 10000 })];
    const p = priceLines(m, [{ ...bidders[0], carried: true }], of, "low");
    expect(p.get("fence")!.amount).toBe(310000);
  });
});

run().then((ok) => process.exit(ok ? 0 : 1));

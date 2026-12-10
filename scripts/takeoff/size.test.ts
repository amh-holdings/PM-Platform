import { describe, it, expect } from "./mini-test";
import { DEFAULT_SIZE_RULES, NOT_SIZED, RULE_META, estimateFromSize } from "@/lib/takeoff-size";
import { SCOPE_BY_CODE } from "@/lib/geo/scopes";

const q = (lines: ReturnType<typeof estimateFromSize>, code: string) => lines.find((l) => l.scopeCode === code)?.quantity;
const within = (actual: number | undefined, target: number, pct: number) =>
  expect(Math.abs((actual ?? 0) - target) / target).toBeLessThan(pct / 100);

describe("estimate from size", () => {
  // Measured off the KH civil base DXF, 2026-12-10.
  const ss = estimateFromSize({ mwDc: 1.282, mwAc: 1.0, racking: "tracker" });

  it("reproduces Sweet Springs from its size alone", () => {
    within(q(ss, "FENCE"), 3177, 1);
    within(q(ss, "GRADE"), 12.96, 1);
    within(q(ss, "ES"), 2675, 2);
    within(q(ss, "ROAD"), 869, 1);
    expect(q(ss, "INV_PAD")).toBe(2);
  });

  it("fence grows with the square root of size, not in a straight line", () => {
    const big = estimateFromSize({ mwDc: 5.128 });
    const ratio = (q(big, "FENCE") ?? 0) / (q(ss, "FENCE") ?? 1);
    within(ratio, 2, 1); // 4x the area, 2x the perimeter
  });

  it("a measured fenced or disturbed area from a site file replaces the MW estimate", () => {
    const withSite = estimateFromSize({ mwDc: 1.282, fencedAcres: 20, disturbedAcres: 25 });
    expect(q(withSite, "GRADE")).toBe(25);
    within(q(withSite, "FENCE"), 4 * Math.sqrt(20 * 43560) * 1.19, 0.5);
  });

  it("uses the fixed-tilt rule for fixed racking", () => {
    const rules = { ...DEFAULT_SIZE_RULES, fencedAcPerMwDcFixed: 5 };
    expect(q(estimateFromSize({ mwDc: 1, racking: "fixed" }, rules), "GRADE")).toBe(6.35);
  });

  it("refuses to estimate without a size", () => {
    let threw = false;
    try { estimateFromSize({ mwDc: 0 }); } catch { threw = true; }
    expect(threw).toBe(true);
  });

  it("every line it makes is a real civil bid line", () => {
    for (const l of ss) expect(SCOPE_BY_CODE.get(l.scopeCode)?.bidCode?.startsWith("C-")).toBe(true);
  });

  it("does not guess site-specific scopes", () => {
    for (const code of Object.keys(NOT_SIZED)) expect(q(ss, code)).toBe(undefined);
  });

  it("every rule says where its number came from", () => {
    for (const k of Object.keys(DEFAULT_SIZE_RULES)) expect(!!RULE_META[k as keyof typeof RULE_META]?.source).toBe(true);
  });
});

import { changedRules, mergeRules } from "@/lib/takeoff-size";

describe("saved rule changes", () => {
  it("lays saved changes over the approved defaults", () => {
    const r = mergeRules({ fencedAcPerMwDcTracker: 5.5, roadLfPerMwDc: "400" });
    expect(r.fencedAcPerMwDcTracker).toBe(5.5);
    expect(r.roadLfPerMwDc).toBe(400);
    expect(r.fenceShapeFactor).toBe(DEFAULT_SIZE_RULES.fenceShapeFactor);
  });
  it("ignores unknown keys, negatives and junk, so a bad row cannot break an estimate", () => {
    const r = mergeRules({ nonsense: 3, laydownAc: -1, invPadsPerMwAc: "two" });
    expect(r).toEqual(DEFAULT_SIZE_RULES);
    expect(mergeRules(null)).toEqual(DEFAULT_SIZE_RULES);
  });
  it("saves only what differs from the defaults", () => {
    expect(changedRules({ ...DEFAULT_SIZE_RULES, laydownAc: 0.5 })).toEqual({ laydownAc: 0.5 });
  });
  it("a changed rule changes the estimate", () => {
    const fewer = estimateFromSize({ mwDc: 5 }, mergeRules({ fencedAcPerMwDcTracker: 5.5 }));
    const more = estimateFromSize({ mwDc: 5 });
    expect((q(fewer, "GRADE") ?? 0) < (q(more, "GRADE") ?? 0)).toBe(true);
  });
});

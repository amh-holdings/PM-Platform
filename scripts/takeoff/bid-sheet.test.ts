import { describe, it, expect } from "./mini-test";
import { SCOPES, classifyLayer } from "@/lib/geo/scopes";

/**
 * The AHC RFP Bid Leveling template, C Civil tab (2026-12-10). The takeoff's job
 * is to fill the AHC Qty column, so every civil line that can be measured off a
 * site file must have a scope, and every scope must point at a real line.
 */
const CIVIL_TAB: Record<string, string> = {
  "C-GC1": "LS", "C-GC2": "LS", "C-GC3": "LS", "C-GC4": "LS", "C-GC5": "LS", "C-INS": "LS",
  "C-1": "LS", "C-2": "LS", "C-3": "AC", "C-4": "LS", "C-5": "LS", "C-6": "LS", "C-7": "LF",
  "C-8": "LS", "C-9": "LS", "C-10": "LS", "C-11": "LS", "C-12": "LS", "C-13": "LF",
  "C-14": "LS", "C-15": "LS", "C-16": "LS", "C-17": "AC",
};

// Priced, never measured off a drawing: the sub's own overhead, mobilization,
// layout, and trailer / debris removal.
const NOT_MEASURED = ["C-GC1", "C-GC2", "C-GC3", "C-GC4", "C-GC5", "C-INS", "C-1", "C-2", "C-5"];

describe("takeoff matches the AHC bid sheet", () => {
  it("every measurable civil line has a scope", () => {
    const covered = new Set(SCOPES.map((s) => s.bidCode));
    const missing = Object.keys(CIVIL_TAB).filter((c) => !NOT_MEASURED.includes(c) && !covered.has(c));
    expect(missing).toEqual([]);
  });

  it("every civil scope points at a real line with the sheet's unit", () => {
    for (const s of SCOPES.filter((x) => x.bidCode?.startsWith("C-"))) {
      expect(CIVIL_TAB[s.bidCode!] ?? `unknown code ${s.bidCode}`).toBe(s.bidUnit);
    }
  });

  it("reference geometry never carries a bid code", () => {
    for (const s of SCOPES.filter((x) => !x.isPayItem)) expect(s.bidCode).toBe(null);
  });
});

describe("the specific lines win over the general ones", () => {
  const scopeOf = (cad: string, geom: string) => classifyLayer(cad, cad, geom).scope?.code ?? null;
  it("tree protection fence is C-16, not clearing", () => expect(scopeOf("Tree Protection Fence", "LineString")).toBe("PROTECT"));
  it("a VDOT entrance is C-8, not the access road", () => expect(scopeOf("VDOT Commercial Entrance", "Polygon")).toBe("DOT_ENTRANCE"));
  it("a planted screen is C-14, a wetland buffer stays a constraint", () => {
    expect(scopeOf("Vegetative Buffer Planting", "Polygon")).toBe("SCREEN");
    expect(scopeOf("Wetland Buffer", "Polygon")).toBe("CONSTRAINT");
  });
  it("inverter pads are C-12, transformer pads are C-11", () => {
    expect(scopeOf("Inverter Pad", "Point")).toBe("INV_PAD");
    expect(scopeOf("Transformer Pad", "Point")).toBe("PAD");
  });
  it("seeding area is C-17", () => expect(scopeOf("Permanent Seeding", "Polygon")).toBe("SEED"));
  it("the access road and the construction entrance price on C-7", () => {
    expect(SCOPES.find((s) => s.code === scopeOf("Access Road", "LineString"))?.bidCode).toBe("C-7");
    expect(SCOPES.find((s) => s.code === scopeOf("Construction Entrance", "LineString"))?.bidCode).toBe("C-7");
  });
});

describe("fence words that are not the perimeter fence", () => {
  const scopeOf = (name: string) => classifyLayer(name, name, "LineString").scope?.code ?? null;
  it("silt fence is E&S, C-10", () => {
    expect(scopeOf("Silt Fence")).toBe("ES");
    expect(scopeOf("Super Silt Fence")).toBe("ES");
  });
  it("tree protection fence is C-16", () => expect(scopeOf("Tree Protection Fence")).toBe("PROTECT"));
  it("the perimeter fence is still C-13", () => {
    expect(scopeOf("Perimeter Fence")).toBe("FENCE");
    expect(scopeOf("Sweet Spring_Fenceline")).toBe("FENCE");
    expect(scopeOf("C-FENCE")).toBe("FENCE");
  });
});

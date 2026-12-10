import { readFileSync } from "node:fs";
import { describe, it, expect } from "./mini-test";
import { SWEET_SPRINGS_DXF } from "./corpus";
import { baseLayerName, outlineCenterline, parseDxfTakeoff, phaseBase } from "@/lib/geo/dxf";

// Pinned to the real Kimley-Horn Sweet Spring civil base (IFP R0). Every number here
// was checked by hand against the drawing on 2026-12-10.
const result = parseDxfTakeoff(readFileSync(SWEET_SPRINGS_DXF, "utf8"));
const row = (layer: string) => result.rows.find((r) => r.layerName === layer);
const pay = result.rows.filter((r) => r.isPayItem);

describe("DXF: Sweet Spring civil base", () => {
  it("reads feet when the drawing has no units, and says so", () => {
    expect(result.unitsLabel).toBe("feet (assumed)");
    expect(result.warnings.some((w) => /no units set/.test(w))).toBe(true);
  });

  it("limits of disturbance = 12.96 AC, the disturbed area on the cover sheet", () => {
    expect(row("C-EROS-LOD")?.scope?.bidCode).toBe("C-6");
    expect(row("C-EROS-LOD")!.quantity).toBeCloseTo(12.96, 2);
  });

  it("fence = the site loop only, 3,177 LF, within 1% of the KMZ's 3,202.5", () => {
    const fence = row("C-FENCE")!;
    expect(fence.scope?.bidCode).toBe("C-13");
    expect(Math.abs(fence.quantity - 3177.4)).toBeLessThan(1);
    expect(Math.abs(fence.quantity - 3202.5) / 3202.5).toBeLessThan(0.01);
  });

  it("sets the layer legend aside instead of adding it (the phantom 181 ft of fence)", () => {
    expect(result.warnings.some((w) => /Set aside \d+ objects drawn away from the site/.test(w))).toBe(true);
    expect(row("C-FENCE")!.naiveQuantity! - row("C-FENCE")!.quantity).toBeGreaterThan(180);
    expect(row("C-ESMT")).toBe(undefined); // legend-only layer
  });

  it("counts the one gate, not the legend's sample gate", () => {
    expect(row("C-FENCE")!.issues.some((i) => i.detail === "Also on this layer: 1 x Gate.")).toBe(true);
  });

  it("counts two inverter pads, one drawn as nested shapes", () => {
    expect(row("C-INVERTER")?.scope?.bidCode).toBe("C-12");
    expect(row("C-INVERTER")!.quantity).toBe(2);
  });

  it("estimates the road centerline from its outline and labels it as an estimate", () => {
    const road = row("C-ROAD")!;
    expect(road.scope?.bidCode).toBe("C-7");
    expect(road.quantity).toBeGreaterThan(650);
    expect(road.quantity).toBeLessThan(780);
    expect(road.issues.some((i) => /Centerline estimated/.test(i.detail))).toBe(true);
  });

  it("E&S controls all land on C-10, tree protection on C-16", () => {
    for (const l of ["C-EROS-SILT", "C-EROS-SSLT", "C-EROS-DDIV", "C-EROS-BAFF", "C-EROS-BMAT"]) {
      expect(row(l)?.scope?.bidCode).toBe("C-10");
    }
    expect(Math.round(row("C-EROS-SILT")!.quantity)).toBe(2038);
    expect(row("C-EROS-TREE-PROT-FNCE")?.scope?.bidCode).toBe("C-16");
  });

  it("does not turn storm pipe end sections into basins or pipe length", () => {
    expect(row("C-STRM-PIPE")?.scope?.code).toBe("STORM_PIPE");
    expect(row("C-STRM-PIPE")!.quantity).toBe(0);
  });

  it("phase copies are flagged and not added", () => {
    expect(row("C-STRM-PIPE-P1")!.isPayItem).toBe(false);
    expect(row("C-EROS-SILT-PI")!.isPayItem).toBe(false);
    expect(pay.some((r) => r.layerName === "C-EROS-SILT-PI")).toBe(false);
  });

  it("existing vegetation and the lease line are reference, never bid", () => {
    expect(row("C-VEGE-BUFFER_EXISTING")!.isPayItem).toBe(false);
    expect(row("C-LEASE-LINE-PROPOSED-SHADED")!.isPayItem).toBe(false);
  });
});

describe("DXF helpers", () => {
  it("strips bound and unbound xref prefixes", () => {
    expect(baseLayerName("xESC-SITE - 113684006$0$C-EROS-SILT")).toBe("C-EROS-SILT");
    expect(baseLayerName("SITE|C-FENCE")).toBe("C-FENCE");
  });
  it("knows phase suffixes", () => {
    expect(phaseBase("C-ROAD-TEMP-P2")).toBe("C-ROAD-TEMP");
    expect(phaseBase("C-EROS-SILT-PI")).toBe("C-EROS-SILT");
    expect(phaseBase("C-PIPE")).toBe("C-PIPE");
  });
  it("a 1,000 x 20 ft road outline has a 1,000 ft centerline", () => {
    expect(outlineCenterline(2040, 20000)).toBeCloseTo(1000, 0);
  });
});

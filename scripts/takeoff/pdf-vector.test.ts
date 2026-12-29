import { describe, it, expect } from "./mini-test";
import { manualQuantity, scaleFromKnownLength, takeoffFromPdfMeasure, type MeasuredShape, type PdfMeasure } from "@/lib/geo/pdf-vector";
import { crossChecks } from "@/lib/takeoff-checks";

// Shapes as scripts/bd/pdf_measure.py writes them: sheet feet, y down.
const rect = (layer: string, x: number, y: number, w: number, h: number): MeasuredShape => ({
  layer,
  kind: "area",
  pts: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]],
  length: 2 * (w + h),
  area: w * h,
});

function sheet(page: number, shapes: MeasuredShape[], scale = 75): PdfMeasure["pages"][number] {
  return { page, width_pt: 2592, height_pt: 1728, scale_ft_per_in: scale, scale_text: `1" = ${scale}'`, scales: [], shapes, layers: [] };
}

const modules = Array.from({ length: 30 }, (_, i) => rect("Base|Modules", 120 + (i % 10) * 4, 120 + Math.floor(i / 10) * 9, 3.4, 7.1));
const measure: PdfMeasure = {
  version: "pdf-vector-1",
  status: "measured",
  note: "",
  warnings: [],
  pages: [
    sheet(1, [
      rect("Base|Fence", 100, 100, 400, 300), // a closed fence loop: 1,400 LF
      ...modules,
      { ...rect("Base|Road", 100, 450, 600, 15), hatched: true, width_ft: 15, length: 2 * 600 + 2 * 15 },
      rect("Base|Equipment Pad", 300, 300, 27, 84),
      rect("PAGE_BORDER", 0, 0, 2700, 1800),
    ]),
    // An enlarged sheet that shows only part of the fence.
    sheet(2, [{ layer: "Base|Fence", kind: "line", pts: [[0, 0], [500, 0]], length: 500, area: 0 }], 30),
  ],
};
const result = takeoffFromPdfMeasure(measure);
const row = (code: string) => result.rows.find((r) => r.scope?.code === code);

describe("PDF drawing takeoff", () => {
  it("a closed fence loop counts its perimeter", () => {
    expect(row("FENCE")!.quantity).toBeCloseTo(1400, 1);
    expect(row("FENCE")!.scope!.bidCode).toBe("C-13");
  });

  it("a layer on two sheets is counted once, from the larger, and the other is named", () => {
    const fences = result.rows.filter((r) => r.scope?.code === "FENCE");
    expect(fences.length).toBe(1);
    expect(fences[0].page).toBe(1);
    expect(fences[0].issues.some((i) => /Also drawn on sheet 2/.test(i.detail))).toBe(true);
  });

  it("counts modules one per shape", () => {
    expect(row("MODULE")!.quantity).toBe(30);
    expect(row("MODULE")!.unit).toBe("EA");
  });

  it("a hatched road gives its centerline from area and width, and says how", () => {
    expect(Math.abs(row("ROAD")!.quantity - 600)).toBeLessThan(1);
    expect(row("ROAD")!.issues.some((i) => /hatch fill/.test(i.detail))).toBe(true);
  });

  it("pads count, the sheet border is not work", () => {
    expect(row("PAD")!.quantity).toBe(1);
    expect(result.rows.some((r) => /BORDER/.test(r.layerName))).toBe(false);
  });

  it("features carry the sheet and scale so the viewer can draw them back", () => {
    const f = row("FENCE")!.features[0];
    expect((f.properties as { page: number }).page).toBe(1);
    expect((f.properties as { ft_per_in: number }).ft_per_in).toBe(75);
  });
});

describe("Measuring by hand", () => {
  it("length in feet at the sheet scale", () => {
    // 72 pt = one paper inch = 75 ft at 1" = 75'.
    expect(manualQuantity("line", [[0, 0], [72, 0], [72, 144]], 75)!.quantity).toBeCloseTo(225, 6);
  });
  it("area in square feet", () => {
    expect(manualQuantity("area", [[0, 0], [72, 0], [72, 72], [0, 72]], 75)!.quantity).toBeCloseTo(5625, 6);
  });
  it("count needs no scale", () => {
    expect(manualQuantity("count", [[1, 1], [2, 2], [3, 3]], 0)!.quantity).toBe(3);
  });
  it("no scale, no length", () => {
    expect(manualQuantity("line", [[0, 0], [72, 0]], 0)).toBe(null);
  });
  it("scale from a known dimension", () => {
    expect(scaleFromKnownLength([0, 0], [144, 0], 150)!).toBeCloseTo(75, 6);
  });
});

describe("Cross-checks", () => {
  // Sussex CSG 1, 2026-12-29: the bid record said 4.344 MWdc; PVsyst and the site plan said 5.22.
  const checks = crossChecks({
    bidMwDc: 4.344,
    docs: [
      { file: "5.2 Energy Modeling/SussexCSG 1 LLC_PVsyst_v2025-08-12.pdf", facts: { facts: { mw_dc: 5.224, modules: 9585, module_wp: 545, inverters: 28 } } },
      { file: "7.2 SLD/Site Plan_Shore.pdf", facts: { facts: { modules: 10880, module_wp: 480, inverters: 32 } } },
    ],
    items: [
      { scope_code: "MODULE", derived_quantity: 10880, file: "7.2 SLD/Site Plan_Shore.pdf", method: "pdf_vector" },
      { scope_code: "FENCE", derived_quantity: 3480, file: "Site Plan_Shore.pdf", method: "pdf_vector" },
      { scope_code: "FENCE", derived_quantity: 3500, file: null, method: "from_size" },
    ],
  });
  const c = (k: string) => checks.find((x) => x.key === k)!;

  it("flags the bid record's size against PVsyst and the drawing", () => {
    expect(c("mw_dc").status).toBe("differ");
    expect(c("mw_dc").values.length).toBe(4);
  });
  it("module counts from two documents and the measured drawing", () => {
    expect(c("modules").values.length).toBe(3);
    expect(c("modules").status).toBe("differ");
  });
  it("fence within 10% agrees", () => {
    expect(c("fence").status).toBe("agree");
  });
  it("one source alone is not a check", () => {
    expect(checks.some((x) => x.key === "trackers")).toBe(false);
  });
});

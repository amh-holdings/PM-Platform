import { describe, it, expect } from "./mini-test";
import { normalizeUnit, quantitiesFromTable, quantitiesFromText } from "@/lib/geo/printed";

// The KH Sweet Spring IFP cover sheet as pdf.js reads it (2026-12-10), plus the
// drainage-area labels from C8.01, which are not work.
const KH_TEXT = [
  "=== Page 1 ===",
  "SWEET SPRING SOLAR, LLC  19362 CONSTITUTION HIGHWAY",
  "SITE AREA: 116.46 ACRES",
  "DISTURBED AREA: 12.96 ACRES",
  "=== Page 21 ===",
  "DA-01  4.79 AC",
  "DA-02  4.60 AC",
].join("\n");

describe("PDF: printed quantities", () => {
  const r = quantitiesFromText(KH_TEXT);
  const by = (code: string) => r.rows.find((x) => x.scope?.code === code);

  it("reads the disturbed area off the cover sheet as C-6", () => {
    expect(by("GRADE")?.scope?.bidCode).toBe("C-6");
    expect(by("GRADE")?.quantity).toBe(12.96);
    expect(by("GRADE")!.issues[0].detail).toMatch(/page 1/);
  });

  it("keeps the site area as reference, not work", () => {
    expect(by("BOUNDARY")?.quantity).toBe(116.46);
    expect(by("BOUNDARY")?.isPayItem).toBe(false);
  });

  it("does not turn drainage areas into bid lines", () => {
    expect(r.rows.length).toBe(2);
    expect(r.warnings.some((w) => /2 other printed quantities/.test(w))).toBe(true);
  });

  it("says when a set draws its quantities instead of typing them", () => {
    expect(r.warnings.some((w) => /Upload the CAD file/.test(w))).toBe(true);
  });

  it("reads notes in feet and linear feet", () => {
    const n = quantitiesFromText("PERMANENT FENCING & GATES - 3,085 LF\nSITE ACCESS ROAD - 1,900'\nSILT FENCE 2,040 FT");
    expect(n.rows.find((x) => x.scope?.code === "FENCE")?.quantity).toBe(3085);
    expect(n.rows.find((x) => x.scope?.code === "ROAD")?.quantity).toBe(1900);
    expect(n.rows.find((x) => x.scope?.code === "ES")?.quantity).toBe(2040);
  });

  it("detail dimensions are not quantities (the KH gate detail on C7.01)", () => {
    const n = quantitiesFromText("SITE FENCE TYPICAL 24'  DOUBLE GATE\n(30' PRESCRIPTIVE BUFFER)\nCONSTRUCTION ENTRANCE 70' MIN");
    expect(n.rows.length).toBe(0);
  });

  it("a title block repeated on every sheet counts once", () => {
    const n = quantitiesFromText("=== Page 1 ===\nDISTURBED AREA: 12.96 ACRES\n=== Page 2 ===\nDISTURBED AREA: 12.96 ACRES");
    expect(n.rows.length).toBe(1);
  });
});

describe("spreadsheets", () => {
  it("reads AHC's own bid template by its codes, and skips LS lines", () => {
    const r = quantitiesFromTable([
      {
        name: "C Civil",
        rows: [
          ["Code", "Bid Line Item", "Required?", "UOM", "AHC Qty"],
          ["C-3", "Clearing / Grubbing", "Yes", "AC", 15],
          ["C-6", "Earthwork / Grading (mass + fine)", "Yes", "LS", 1],
          ["C-7", "Gravel Access Roads & Construction Entrance", "Yes", "LF", "1,900"],
          ["C-13", "Fencing / Gates", "Yes", "LF", 3085],
        ],
      },
    ]);
    const by = (code: string) => r.rows.find((x) => x.scope?.bidCode === code);
    expect(by("C-3")?.quantity).toBe(15);
    expect(by("C-7")?.quantity).toBe(1900);
    expect(by("C-13")?.quantity).toBe(3085);
    expect(by("C-13")?.confidence).toBe("high");
    expect(by("C-6")).toBe(undefined);
  });

  it("reads an engineer's quantity sheet by its descriptions and converts SY", () => {
    const r = quantitiesFromTable([
      {
        name: "Quantities",
        rows: [
          ["Engineer's Estimate"],
          ["Item", "Description", "Quantity", "Unit"],
          [1, "Silt Fence", 2038, "LF"],
          [2, "Permanent Seeding", 10890, "SY"],
          [3, "Concrete Washout", 1, "EA"],
          [4, "Riprap Class I", 40, "TON"],
        ],
      },
    ]);
    expect(r.rows.find((x) => x.scope?.code === "ES")?.quantity).toBe(2038);
    expect(r.rows.find((x) => x.scope?.code === "SEED")?.quantity).toBeCloseTo(10890 * 9 / 43560, 3);
    expect(r.rows.find((x) => x.scope?.code === "WASHOUT")?.quantity).toBe(1);
    expect(r.warnings.some((w) => /Riprap/.test(w))).toBe(true);
  });

  it("asks for a header row when it cannot find one", () => {
    const r = quantitiesFromTable([{ name: "S", rows: [["a", 1], ["b", 2]] }]);
    expect(r.rows.length).toBe(0);
    expect(r.warnings[0]).toMatch(/No header row/);
  });

  it("knows the units engineers write", () => {
    expect(normalizeUnit("L.F.")?.unit).toBe("LF");
    expect(normalizeUnit("Acres")?.unit).toBe("AC");
    expect(normalizeUnit("SY")?.factor).toBe(9);
    expect(normalizeUnit("CY")).toBe(null);
  });
});

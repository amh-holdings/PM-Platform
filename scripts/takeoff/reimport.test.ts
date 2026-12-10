import { describe, it, expect } from "./mini-test";
import { itemMatchKey, planItems, takeoffStoragePath } from "@/lib/takeoff";

// The estimating app promised "re-importing a revised file updates derived and
// leaves your override standing" but inserted a second line on every upload.
// These pin the fix.

describe("re-import", () => {
  const fenceKey = itemMatchKey("FENCE", "Fence");

  it("a revised file lands on the same line", () => {
    expect(itemMatchKey("FENCE", "  fence ")).toBe(fenceKey);
    expect(itemMatchKey("FENCE", "Fence  Line")).toBe(itemMatchKey("FENCE", "fence line"));
  });

  it("a different scope on the same layer is a different line", () => {
    expect(itemMatchKey("CLEAR", "Fence") === fenceKey).toBe(false);
  });

  it("updates the existing line and reports what it was", () => {
    const plan = planItems(
      [{ id: "i1", match_key: fenceKey, derived_quantity: "3202.5" }],
      [{ matchKey: fenceKey, derivedQuantity: 3215 }],
    );
    expect(plan).toHaveLength(1);
    expect(plan[0].kind).toBe("update");
    if (plan[0].kind === "update") {
      expect(plan[0].id).toBe("i1");
      expect(plan[0].previousDerived).toBe(3202.5);
      expect(plan[0].row.derivedQuantity).toBe(3215);
    }
  });

  it("inserts a scope the bid does not have yet", () => {
    const plan = planItems([], [{ matchKey: fenceKey, derivedQuantity: 100 }]);
    expect(plan[0].kind).toBe("insert");
  });

  it("sums two layers in one upload that resolve to the same line", () => {
    const plan = planItems(
      [],
      [
        { matchKey: fenceKey, derivedQuantity: 100 },
        { matchKey: fenceKey, derivedQuantity: 50 },
      ],
    );
    expect(plan).toHaveLength(1);
    expect(plan[0].row.derivedQuantity).toBe(150);
  });

  it("never deletes a line missing from the new file", () => {
    const plan = planItems(
      [
        { id: "i1", match_key: fenceKey, derived_quantity: 10 },
        { id: "i2", match_key: itemMatchKey("CLEAR", "Trees"), derived_quantity: 5 },
      ],
      [{ matchKey: fenceKey, derivedQuantity: 11 }],
    );
    expect(plan).toHaveLength(1);
    expect(plan[0].kind).toBe("update");
  });

  it("stores files under the bid with a safe name", () => {
    expect(takeoffStoragePath("opp", "f1", "Fence R2 (final)#.kml")).toBe("opp/f1-Fence R2 _final_.kml");
  });
});

import { settleScopes } from "@/lib/takeoff";

describe("one source per scope", () => {
  const item = (id: string, scope: string, src: string, kind: string, pay = true) => ({
    id, scope_code: scope, is_pay_item: pay, source_id: src, source_kind: kind,
  });

  it("a CAD file replaces the KMZ's fence", () => {
    const r = settleScopes(
      [item("k1", "FENCE", "kmz1", "kmz"), item("d1", "FENCE", "dxf1", "dxf")],
      { id: "dxf1", kind: "dxf" }, ["FENCE"],
    );
    expect(r.retire).toEqual([{ id: "k1", by: "CAD" }]);
  });

  it("a later spreadsheet does not override a measured CAD fence", () => {
    const r = settleScopes(
      [item("d1", "FENCE", "dxf1", "dxf"), item("s1", "FENCE", "xls1", "spreadsheet")],
      { id: "xls1", kind: "spreadsheet" }, ["FENCE"],
    );
    expect(r.retire).toEqual([{ id: "s1", by: "CAD" }]);
  });

  it("between two files of the same kind, the newer one counts", () => {
    const r = settleScopes(
      [item("a", "FENCE", "kml-old", "kml"), item("b", "FENCE", "kml-new", "kml")],
      { id: "kml-new", kind: "kml" }, ["FENCE"],
    );
    expect(r.retire).toEqual([{ id: "a", by: "KML" }]);
  });

  it("lines from the same file add up: silt fence and super silt both stay", () => {
    const r = settleScopes(
      [item("s1", "ES", "dxf1", "dxf"), item("s2", "ES", "dxf1", "dxf")],
      { id: "dxf1", kind: "dxf" }, ["ES"],
    );
    expect(r.retire).toEqual([]);
  });

  it("a measured file retires the size estimate", () => {
    const r = settleScopes(
      [item("z", "FENCE", "size1", "size"), item("k", "FENCE", "kmz1", "kmz")],
      { id: "kmz1", kind: "kmz" }, ["FENCE"],
    );
    expect(r.retire).toEqual([{ id: "z", by: "KMZ" }]);
  });

  it("a scope only one file has is left alone", () => {
    const r = settleScopes(
      [item("k", "FENCE", "kmz1", "kmz"), item("d", "GRADE", "dxf1", "dxf")],
      { id: "dxf1", kind: "dxf" }, ["GRADE"],
    );
    expect(r.retire).toEqual([]);
  });
});

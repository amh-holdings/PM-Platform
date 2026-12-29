/**
 * Cross-checks between the sources on a bid. The same fact shows up in several
 * places: system size on the bid record, in the PVsyst report and in the site plan's
 * module callout; the fence in the site plan, the landscape plan and the size estimate.
 * When they disagree, one of them is out of date, and that has to be settled before
 * anything is priced. Sussex CSG 1 (2026-12-29) is the case that made this: the bid
 * record said 4.344 MWdc, PVsyst and the site plan both said 5.22.
 *
 * Pure. The design facts come from the review job (scripts/bd/intake-review.py), which
 * reads each engineering document once and stores what it states in doc_facts.
 */

export type DesignFacts = {
  mw_dc?: number;
  mw_ac?: number;
  modules?: number;
  module_wp?: number;
  module_model?: string;
  inverters?: number;
  inverter_model?: string;
  inverter_kw?: number;
  trackers?: number;
  racking?: string;
  fence_lf?: number;
  road_lf?: number;
  poi_kv?: number;
  transformers?: number;
  transformer_kva?: number;
};

export type DocFacts = {
  facts?: DesignFacts;
  evidence?: string;
  sheets?: { page: number; ft_per_in: number; scale_text: string }[];
  read_at?: string;
  error?: string;
};

export type CheckSourceDoc = { file: string; facts: DocFacts | null };
export type CheckItem = {
  scope_code: string;
  derived_quantity: number | string | null;
  file: string | null;
  method: string | null;
};

export type CheckValue = { source: string; value: number };
export type Check = {
  key: string;
  label: string;
  unit: string;
  values: CheckValue[];
  /** (largest - smallest) / largest. */
  spread: number;
  status: "agree" | "differ";
};

const base = (f: string) => f.split("/").pop() ?? f;

const METHOD_LABEL: Record<string, string> = {
  pdf_vector: "drawing",
  pdf_manual: "measured by hand",
  from_size: "size estimate",
  dxf_planar_feet: "CAD",
  geodesic_wgs84: "map file",
  printed: "printed quantity",
};

function check(key: string, label: string, unit: string, values: CheckValue[], tolerance: number): Check | null {
  const clean = values.filter((v) => Number.isFinite(v.value) && v.value > 0);
  if (clean.length < 2) return null;
  const max = Math.max(...clean.map((v) => v.value));
  const min = Math.min(...clean.map((v) => v.value));
  const spread = max > 0 ? (max - min) / max : 0;
  return { key, label, unit, values: clean, spread, status: spread <= tolerance ? "agree" : "differ" };
}

export function crossChecks(input: { bidMwDc: number | null; docs: CheckSourceDoc[]; items: CheckItem[] }): Check[] {
  const docs = input.docs.filter((d) => d.facts?.facts);
  const fact = (k: keyof DesignFacts) =>
    docs
      .map((d) => ({ source: base(d.file), value: Number(d.facts!.facts![k]) }))
      .filter((v) => Number.isFinite(v.value));
  const measured = (scope: string) =>
    input.items
      .filter((i) => i.scope_code === scope && i.derived_quantity != null && i.method !== "from_size")
      .map((i) => ({
        source: `${i.file ? base(i.file) : "takeoff"} (${METHOD_LABEL[i.method ?? ""] ?? "measured"})`,
        value: Number(i.derived_quantity),
      }));
  const sized = (scope: string) =>
    input.items
      .filter((i) => i.scope_code === scope && i.method === "from_size" && i.derived_quantity != null)
      .map((i) => ({ source: "size estimate", value: Number(i.derived_quantity) }));

  const fromModules = docs
    .filter((d) => d.facts!.facts!.modules && d.facts!.facts!.module_wp)
    .map((d) => ({
      source: `${base(d.file)} (modules x watts)`,
      value: (Number(d.facts!.facts!.modules) * Number(d.facts!.facts!.module_wp)) / 1e6,
    }));

  const checks = [
    check(
      "mw_dc",
      "System size",
      "MWdc",
      [...(input.bidMwDc ? [{ source: "bid record", value: input.bidMwDc }] : []), ...fact("mw_dc"), ...fromModules],
      0.02,
    ),
    check("mw_ac", "AC size", "MWac", fact("mw_ac"), 0.02),
    check("modules", "Module count", "EA", [...fact("modules"), ...measured("MODULE")], 0.01),
    check("module_wp", "Module rating", "W", fact("module_wp"), 0.001),
    check("inverters", "Inverter count", "EA", fact("inverters"), 0),
    check("trackers", "Tracker count", "EA", fact("trackers"), 0),
    check("fence", "Fence", "LF", [...measured("FENCE"), ...fact("fence_lf"), ...sized("FENCE")], 0.1),
    check("road", "Access road", "LF", [...measured("ROAD"), ...fact("road_lf"), ...sized("ROAD")], 0.1),
  ];
  return checks.filter((c): c is Check => !!c);
}

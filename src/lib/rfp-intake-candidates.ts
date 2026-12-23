export type RfpCandidate = { field: string; reference: string; excerpt: string };
const categories: [string, RegExp][] = [
  ["Project and owner", /\b(?:project\s+(?:name|owner)|owner|client)\s*[:=]/i],
  ["Location and parcels", /\b(?:site address|parcel(?:\s+(?:id|number|pin))?|latitude|longitude|coordinates?)\b/i],
  ["Solar configuration", /\b(?:\d[\d,.]*\s*(?:MW|kW)\s*(?:dc|ac)|MWdc|MWac|AC\/DC)\b/i],
  ["Battery capacity", /\b(?:\d[\d,.]*\s*MWh|BESS|charging load|export capacity)\b/i],
  ["Equipment", /\b(?:module|inverter|racking|transformer|enclosure|switchgear)\b/i],
  ["Scope and quantities", /\b(?:scope of work|quantity|deliverables?|services required|quantity takeoff)\b/i],
  ["Engineering and drawings", /\b(?:drawing (?:number|revision|issue)|revision|IFC|IFP|engineering requirements|design criteria)\b/i],
  ["Deadline and milestones", /\b(?:bid due|proposal due|deadline|milestone|notice to proceed|commercial operation|substantial completion)\b/i],
  ["Furnishing responsibilities", /\b(?:owner|contractor|EPC)[ -]+furnished\b|\bfurnish(?:ing|ed)? by\b/i],
  ["Permitting and interconnection", /\b(?:permit|jurisdiction|utility|interconnection|point of interconnection|hosting capacity)\b/i],
  ["Commercial requirements", /\b(?:payment terms|retainage|bonding|insurance|warranty|liquidated damages|pricing|commercial requirements)\b/i],
];

/** Retain literal source excerpts and page/sheet references; interpretation remains a review step. */
export function rfpIntakeCandidates(text: string): RfpCandidate[] {
  let reference = "Document text";
  const output: RfpCandidate[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("=== ") && line.endsWith(" ===")) {
      reference = line.slice(4, -4);
      continue;
    }
    const excerpt = line.trim();
    if (!excerpt) continue;
    for (const [field, pattern] of categories) {
      if (!pattern.test(excerpt)) continue;
      const key = `${field}/${reference}/${excerpt}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (output.filter(item => item.field === field).length < 15) output.push({field,reference,excerpt:excerpt.slice(0,500)});
    }
  }
  return output;
}

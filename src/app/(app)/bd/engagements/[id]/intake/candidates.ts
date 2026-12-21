export const intakeFields=[
  ["identity","Project and owner",/\b(project name|owner|client|developer)\b/i],
  ["site","Address, parcels and coordinates",/\b(address|parcel|latitude|longitude|coordinates|site location)\b/i],
  ["capacity","Solar and battery capacity",/\b(MWdc|MWac|MWh|kWh|BESS|battery|photovoltaic)\b/i],
  ["equipment","Equipment and furnishing",/\b(inverter|transformer|module|tracker|equipment|furnished|supply)\b/i],
  ["services","Services and engineering",/\b(scope|engineering|deliverable|design|drawing|revision)\b/i],
  ["milestones","Deadline and milestones",/\b(bid due|deadline|milestone|notice to proceed|commissioning|COD|completion)\b/i],
  ["permits","Permitting and interconnection",/\b(permit|zoning|jurisdiction|utility|interconnection|substation|hosting capacity)\b/i],
  ["commercial","Commercial requirements",/\b(contract|price|payment|retainage|bond|insurance|warranty)\b/i]
] as const;
export type IntakeCandidate={key:string;label:string;observations:{reference:string;excerpt:string}[]};
export function extractIntakeCandidates(text:string):IntakeCandidate[]{
  let reference="Document text";
  const lines=text.split(/\r?\n/).flatMap(line=>{
    if(/^=== (Page|Sheet)/.test(line)){reference=line.replaceAll("===","").trim();return [];}
    const excerpt=line.trim();
    return excerpt?[{reference,excerpt:excerpt.slice(0,450)}]:[];
  });
  return intakeFields.map(([key,label,pattern])=>({key,label,observations:lines.filter(line=>pattern.test(line.excerpt)).slice(0,4)}));
}

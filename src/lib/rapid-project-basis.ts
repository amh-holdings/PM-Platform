import type { SiteRecord } from "./engagement-engineering";

export const PROJECT_BASIS_FIELDS = {
  project_name:"Project name", owner:"Owner", address:"Site address", parcel_ids:"Parcel identifiers", latitude:"Latitude", longitude:"Longitude",
  technology:"Technology", solar_dc_mw:"Solar DC MW", solar_ac_mw:"Solar AC MW", storage_mwh:"Storage MWh", equipment:"Equipment specifications",
  services:"Required services", engineering:"Engineering requirements", drawings:"Drawing revisions", bid_deadline:"Bid deadline", milestones:"Contractual milestones",
  owner_requirements:"Owner requirements", quantities:"Scope quantities", furnishing:"Equipment furnishing", jurisdiction:"Permitting jurisdiction", utility:"Utility and interconnection",
  commercial:"Commercial requirements", missing:"Missing or conflicting information",
} as const;
export type BasisKey = keyof typeof PROJECT_BASIS_FIELDS;
export type BasisFact = { value:string; reference:string };
export type ProjectBasis = Partial<Record<BasisKey,BasisFact>>;
export const PROJECT_BASIS_TITLE="Rapid RFP project basis";
export function readProjectBasis(record: Pick<SiteRecord,"kind"|"title"|"notes"|"status">): ProjectBasis|null {
  if (record.kind!=="intake" || record.title!==PROJECT_BASIS_TITLE || record.status!=="verified") return null;
  try {
    const parsed=JSON.parse(record.notes);
    if (parsed.schema!==1 || !parsed.facts || typeof parsed.facts!=="object") return null;
    const facts:ProjectBasis={};
    for (const key of Object.keys(PROJECT_BASIS_FIELDS) as BasisKey[]) {
      const item=parsed.facts[key];
      if (typeof item?.value==="string" && typeof item?.reference==="string") facts[key]={value:item.value,reference:item.reference};
    }
    return facts;
  } catch { return null; }
}

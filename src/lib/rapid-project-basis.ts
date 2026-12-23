import type { SiteRecord } from "./engagement-engineering";

export const PROJECT_BASIS_FIELDS = {
  project_name:"Project name", owner:"Owner", address:"Site address", parcel_ids:"Parcel identifiers", mapped_geography:"Mapped geography (screening)", latitude:"Latitude", longitude:"Longitude",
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

/** Identify downstream reviews affected by an intake revision before any approval. */
const WORKSPACE_IMPACTS: Record<BasisKey, readonly string[]> = {
  project_name:["proposal","contract","delivery"],owner:["proposal","contract"],
  address:["feasibility","permits","interconnection","engineering"],mapped_geography:["feasibility","permits","interconnection"],parcel_ids:["feasibility","permits","engineering"],
  latitude:["feasibility","permits","interconnection","engineering"],longitude:["feasibility","permits","interconnection","engineering"],
  technology:["feasibility","scope","engineering","permits","interconnection","preaward-sourcing","fees","precon-schedule","handoff","proposal"],
  solar_dc_mw:["feasibility","engineering","interconnection","preaward-sourcing","fees","precon-schedule","handoff","proposal"],
  solar_ac_mw:["feasibility","engineering","interconnection","preaward-sourcing","fees","precon-schedule","handoff","proposal"],
  storage_mwh:["feasibility","engineering","interconnection","preaward-sourcing","fees","precon-schedule","handoff","proposal"],
  equipment:["engineering","interconnection","preaward-sourcing","fees","precon-schedule","handoff","proposal"],
  services:["scope","fees","engineering","precon-schedule","handoff","proposal","contract"],
  engineering:["scope","engineering","fees","precon-schedule","proposal"],
  drawings:["engineering","preaward-sourcing","fees","precon-schedule","proposal"],
  bid_deadline:["fees","preaward-sourcing","precon-schedule","proposal"],milestones:["precon-schedule","handoff","proposal","contract","delivery"],
  owner_requirements:["scope","engineering","permits","interconnection","preaward-sourcing","fees","precon-schedule","proposal","contract"],
  quantities:["preaward-sourcing","fees","engineering","precon-schedule","handoff","proposal"],furnishing:["scope","preaward-sourcing","fees","handoff","proposal"],
  jurisdiction:["feasibility","permits","engineering","precon-schedule","fees","proposal"],utility:["feasibility","interconnection","engineering","precon-schedule","fees","proposal"],
  commercial:["scope","fees","handoff","proposal","contract"],missing:["feasibility","scope","fees","engineering","permits","interconnection","preaward-sourcing","precon-schedule","handoff","proposal"],
};
export const BASIS_WORKSPACE_NAMES:Record<string,string>={feasibility:"Feasibility",scope:"Scope development",fees:"Professional fees",engineering:"Engineering",permits:"Permitting",interconnection:"Interconnection","preaward-sourcing":"Procurement and EPC","precon-schedule":"Integrated schedule",handoff:"Finance and handoff",proposal:"Proposal",contract:"Contracted scope",delivery:"Delivery"};
export function projectBasisChanges(previous:ProjectBasis|null,current:ProjectBasis){
  return (Object.keys(PROJECT_BASIS_FIELDS) as BasisKey[]).flatMap(key=>{
    const before=previous?.[key],after=current[key];
    if((before?.value??"")===(after?.value??"")&&(before?.reference??"")===(after?.reference??""))return [];
    return [{key,before,after,workspaces:WORKSPACE_IMPACTS[key]}];
  });
}

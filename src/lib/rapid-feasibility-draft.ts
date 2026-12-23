import type { SiteRecord } from "./engagement-engineering";
import { SCORECARD_FACTORS, type FeasibilityReview, type ScorecardItem } from "./feasibility-review";
import { readProjectBasis } from "./rapid-project-basis";

/** A conservative preliminary draft based on a retained intake revision. Source observations
 * are included only from the latest matching coordinate screening, and remain unreviewed. */
export function prepareRapidFeasibility(basisRecord: SiteRecord, records: SiteRecord[], now: string): FeasibilityReview | null {
  const basis=readProjectBasis(basisRecord);
  if(!basis)return null;
  const latitude=basis.latitude?.value?Number(basis.latitude.value):null;
  const longitude=basis.longitude?.value?Number(basis.longitude.value):null;
  const position=latitude!==null&&longitude!==null?` at ${latitude}, ${longitude}. `:null;
  const matching=position?records.filter(row=>row.kind==="constraint"&&row.notes.startsWith("Public screening retrieved ")&&row.notes.includes(position)&&["open","verified","resolved"].includes(row.status)).sort((a,b)=>b.created_at.localeCompare(a.created_at)):[];
  const latest=matching[0]?.revision;
  const batch=matching.filter(row=>row.revision===latest);
  const priority=["US Census mapped jurisdiction candidates","FEMA flood hazard screening","USFWS mapped wetlands","OpenStreetMap nearby utility assets","FEMA base flood elevation screening","USGS elevation sample","USDA soil screening"];
  const relevant=Array.from(new Map(batch.map(row=>[row.title,row])).values()).sort((a,b)=>{const rank=(title:string)=>priority.includes(title)?priority.indexOf(title):priority.length;return rank(a.title)-rank(b.title);}).slice(0,7);
  const tech=(basis.technology?.value??"").toLowerCase();
  const solar=Number(basis.solar_dc_mw?.value??0)>0||Number(basis.solar_ac_mw?.value??0)>0||/\b(solar|pv)\b/.test(tech);
  const storage=Number(basis.storage_mwh?.value??0)>0||/\b(bess|battery|storage)\b/.test(tech);
  const technology:FeasibilityReview["technology"]=solar&&storage?"other":storage?"bess_screening":solar&&/roof/.test(tech)?"rooftop":solar&&/ground/.test(tech)?"ground_mount":"other";
  const capacity=[basis.solar_dc_mw&&`${basis.solar_dc_mw.value} MWdc`,basis.solar_ac_mw&&`${basis.solar_ac_mw.value} MWac`,basis.storage_mwh&&`${basis.storage_mwh.value} MWh`].filter(Boolean).join(" / ");
  const lookup=(pattern:RegExp)=>relevant.find(row=>pattern.test(row.title));
  const observations=(pattern:RegExp,fallback:string)=>{
    const record=lookup(pattern);
    if(!record)return fallback;
    const excerpt=record.notes.split(position??"\n").at(-1)?.trim()??"";
    return (record.status==="open"?"Screening, review pending: ":"Retained observation: ")+excerpt.slice(0,90);
  };
  const reasons:Record<keyof typeof SCORECARD_FACTORS,string>={
    size_fit:capacity?`RFP target ${capacity}. Confirm developable area and layout.`:"Target and developable footprint need confirmation.",
    incentive:"Eligibility, current program terms and economics need authoritative confirmation.",
    environmental:observations(/wetland|environment|soil/i,"Environmental and site constraints need source review."),
    interconnection:storage?"Confirm utility, charging demand, export capacity and required studies.":"Confirm utility, export capacity and required studies.",
    site_control:"Verify parcel boundary, ownership, access and property status.",
    zoning:basis.jurisdiction?`RFP jurisdiction: ${basis.jurisdiction.value.slice(0,70)}. Confirm zoning and permitting.`:basis.mapped_geography?`Mapped geography: ${basis.mapped_geography.value.slice(0,75)}. Confirm permitting and zoning authority.`:observations(/Census mapped jurisdiction/i,"Identify jurisdiction and applicable zoning requirements."),
    community:"Confirm adjacent receptors, emergency access and local requirements.",
    floodplain:observations(/FEMA flood hazard/i,"Retrieve FEMA floodplain and BFE sources for this location."),
  };
  const scorecard=(Object.keys(SCORECARD_FACTORS) as ScorecardItem["factor"][]).map(factor=>({factor,rating:"unknown" as const,reason:reasons[factor].slice(0,150)}));
  const sources=[basisRecord,...relevant];
  const findings=relevant.filter(row=>/elevation|wetlands|soil|utility/i.test(row.title)).slice(0,3).map(row=>`${row.title}: ${(row.notes.split(position??"\n").at(-1)??"Evidence pending").slice(0,85)}`).join(" | ");
  const planningNote=[findings&&`Preliminary observations, review required: ${findings}.`,"Financial projections, permitting durations and incentives remain unverified. Verify local requirements, timeline, ownership, access, receptors and utility constraints."].filter(Boolean).join(" ").slice(0,600);
  return {
    id:`draft-${basisRecord.id}`,engagement_id:basisRecord.engagement_id,revision:`Draft from ${basisRecord.revision}`.slice(0,50),
    address:(basis.address?.value??(basis.project_name?.value?`${basis.project_name.value.slice(0,200)} (site address pending review)`:"Site address pending review")).slice(0,250),latitude,longitude,
    parcel_ids:(basis.parcel_ids?.value??"Unknown").slice(0,300),technology,size_basis:capacity?`${capacity} (reviewed RFP target)`:"Target and capacity pending",
    decision:"hold",rationale:"Preliminary screening prepared from reviewed intake. Feasibility decision remains open pending technical and authority evidence.",
    layout_note:"Developable acreage, setbacks, surveyed boundaries and layout assumptions require review. A reviewed aerial and conceptual layout must be retained.",
    planning_note:planningNote,
    utility_capacity:"unknown",source_ids:sources.map(row=>row.id),source_snapshot:sources.map(({id,kind,title,revision,status,source_url,reviewed_on})=>({id,kind,title,revision,status,source_url,reviewed_on})),
    review_url:basisRecord.source_url,recipient:basis.owner?.value?.slice(0,150)??null,public_data_as_of:relevant.length?relevant[0].created_at.slice(0,10):null,
    scorecard,next_steps:"Review public source observations, confirm site-specific requirements and developable area, then retain the reviewed decision, layout, economics, schedule and sources.",
    layout_evidence_id:null,reviewed_by:"",reviewed_at:now,
  };
}

import type { ProjectBasis } from "./rapid-project-basis";
import type { EngineeringDiscipline } from "./engagement-engineering";

export type ProposedDrawing = {code:string;title:string;discipline:EngineeringDiscipline;dependency:string};
/** Planning candidates from solar and storage service categories; the reviewed RFP and authority determine actual requirements. */
export function proposedDrawings(basis:ProjectBasis):ProposedDrawing[] {
  const technology=(basis.technology?.value??"").toLowerCase();
  const solar=Number(basis.solar_dc_mw?.value??0)>0||Number(basis.solar_ac_mw?.value??0)>0||/\b(solar|pv)\b/.test(technology);
  const storage=Number(basis.storage_mwh?.value??0)>0||/\b(bess|battery|storage)\b/.test(technology);
  if(!solar&&!storage)return [];
  const rows:ProposedDrawing[]=[
    {code:"C-001",title:"Existing conditions and overall site plan",discipline:"civil",dependency:"Reviewed boundary and topographic survey"},
    {code:"C-002",title:"Grading and drainage concept",discipline:"civil",dependency:"Survey, flood and stormwater criteria"},
    {code:"C-003",title:"Access and erosion control concept",discipline:"civil",dependency:"Local authority requirements and survey"},
    {code:"E-001",title:"Electrical single-line diagram",discipline:"electrical",dependency:"Equipment and utility requirements"},
    {code:"E-002",title:"Electrical site and grounding plan",discipline:"electrical",dependency:"Site layout, electrical criteria"},
    {code:"G-001",title:"Geotechnical investigation and design recommendations",discipline:"geotechnical",dependency:"Investigation scope and field data"},
    {code:"S-001",title:"Foundation and structural design basis",discipline:"structural",dependency:"Geotechnical recommendations and vendor loads"},
  ];
  if(solar)rows.push({code:"C-004",title:"PV array and equipment layout",discipline:"civil",dependency:"Module, racking, setbacks and developable area"},{code:"E-003",title:"PV stringing, DC and AC collection concept",discipline:"electrical",dependency:"Module, inverter and interconnection criteria"});
  if(storage)rows.push({code:"C-005",title:"Storage yard and emergency access layout",discipline:"civil",dependency:"Equipment footprints and reviewed fire/access requirements"},{code:"E-004",title:"BESS export and charging electrical concept",discipline:"electrical",dependency:"Storage architecture, protection and utility charging/export criteria"});
  return rows;
}

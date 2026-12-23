"use client";

import {useState} from "react";
import SourceReview from "./source-review";
import { PROJECT_BASIS_FIELDS, BASIS_WORKSPACE_NAMES, projectBasisChanges, type BasisKey, type ProjectBasis } from "@/lib/rapid-project-basis";
import { ActionForm } from "../../../_components/action-form";
import type {SiteLocationCandidate} from "@/lib/rapid-site-location";
import { confirmProjectBasis, prepareSiteLocation } from "./actions";

export default function BasisForm({id,current,revision,source,sources}:{id:string;current:ProjectBasis|null;revision?:string;source?:string;sources:{id:string;file_name:string}[]}) {
  const [facts,setFacts]=useState<ProjectBasis>(current??{});
  const update=(key:BasisKey,field:"value"|"reference",value:string)=>setFacts(prev=>({...prev,[key]:{value:"",reference:"",...prev[key],[field]:value}}));
  const changes=projectBasisChanges(current,facts);
  const [locations,setLocations]=useState<SiteLocationCandidate[]>([]);
  const [locationMessage,setLocationMessage]=useState("");
  const [locationLoading,setLocationLoading]=useState(false);
  async function lookupLocation(){
    setLocationLoading(true);setLocations([]);setLocationMessage("");
    try{const result=await prepareSiteLocation(id,facts.address?.value??"");setLocations(result.candidates);setLocationMessage(result.error??(result.candidates.length?"Review the address match before using its coordinates.":"No address match. Retain verified parcel or coordinates separately."));}
    catch{setLocationMessage("Address screening unavailable. Review the site source manually.");}
    finally{setLocationLoading(false);}
  }
  function selectLocation(candidate:SiteLocationCandidate){
    const reference=candidate.sourceUrl.length<=300?candidate.sourceUrl:`US Census Geocoder / ${candidate.address} / Current benchmark`;
    setFacts(previous=>({...previous,latitude:{value:String(candidate.latitude),reference},longitude:{value:String(candidate.longitude),reference}}));
  }
  const control="mt-1 block w-full rounded-md border bg-background p-2 text-sm";
  return <div className="space-y-3">{current&&<p className="text-sm text-muted-foreground">Current reviewed basis: {revision}. A new review retains the prior revision.</p>}<details className="rounded-lg border p-3" open={!current}><summary className="cursor-pointer font-semibold text-sm">Review and retain project basis</summary><div className="mt-3 space-y-4"><SourceReview engagementId={id} sources={sources} onCandidate={(key,value,reference)=>setFacts(prev=>({...prev,[key]:{value,reference}}))}/><ActionForm action={confirmProjectBasis.bind(null,id)} submitLabel="Confirm reviewed basis"><div className="grid gap-2 sm:grid-cols-2"><label className="text-sm">New revision<input required name="revision" className={control} maxLength={50}/></label><label className="text-sm">Primary supporting source URL<input name="source_url" type="url" required defaultValue={source} className={control}/></label></div><div className="rounded border p-3 text-sm"><div className="flex flex-wrap items-center gap-2"><button className="rounded border bg-background px-3 py-2 font-semibold disabled:opacity-50" type="button" onClick={lookupLocation} disabled={locationLoading||!facts.address?.value}>{locationLoading?"Searching…":"Find site address and jurisdiction candidates"}</button><span className="text-xs text-muted-foreground">Uses the public US Census geocoder.</span></div>{locationMessage&&<p role="status" className="mt-2 text-sm">{locationMessage}</p>}{locations.map(candidate=><article key={`${candidate.latitude},${candidate.longitude},${candidate.address}`} className="mt-3 rounded border p-3"><p className="font-medium">{candidate.address}</p><p>{candidate.latitude}, {candidate.longitude}</p>{candidate.geography&&<p>Mapped geography: {candidate.geography}</p>}<p className="text-xs text-muted-foreground">Verify the site location and applicable authority; geocoding is preliminary.</p><div className="mt-2 flex flex-wrap gap-3"><a href={candidate.sourceUrl} target="_blank" rel="noreferrer" className="underline">Census source</a><button type="button" className="font-semibold underline" onClick={()=>selectLocation(candidate)}>Use coordinates in proposed basis</button></div></article>)}</div><div className="divide-y">{(Object.keys(PROJECT_BASIS_FIELDS) as BasisKey[]).map(key=><div key={key} className="grid gap-2 py-3 sm:grid-cols-2"><label className="text-sm">{PROJECT_BASIS_FIELDS[key]}<input name={key} value={facts[key]?.value??""} onChange={event=>update(key,"value",event.target.value)} maxLength={500} className={control}/></label><label className="text-sm text-muted-foreground">Document / page / sheet / revision<input name={key+"_source"} value={facts[key]?.reference??""} onChange={event=>update(key,"reference",event.target.value)} maxLength={300} className={control}/></label></div>)}</div>{changes.length>0&&<div className="rounded-lg border bg-muted/20 p-3"><h3 className="text-sm font-semibold">Proposed changes and affected reviews</h3><p className="mt-1 text-xs text-muted-foreground">Confirm the new revision, then review the affected workspaces before relying on previous approvals.</p><ul className="mt-2 divide-y text-sm">{changes.map(change=><li key={change.key} className="py-2"><p className="font-medium">{PROJECT_BASIS_FIELDS[change.key]}</p><p className="break-words">{change.before?.value??"Unknown"} → {change.after?.value||"Unknown"}</p><p className="text-xs text-muted-foreground">{change.workspaces.map(key=>BASIS_WORKSPACE_NAMES[key]).join(", ")}</p></li>)}</ul></div>}<label className="flex items-start gap-2 text-sm"><input type="checkbox" name="confirm" required/>I reviewed each recorded value and its source. Blank items remain unknown.</label></ActionForm></div></details></div>;
}

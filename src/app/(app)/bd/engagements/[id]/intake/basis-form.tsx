"use client";

import {useState} from "react";
import SourceReview from "./source-review";
import { PROJECT_BASIS_FIELDS, type BasisKey, type ProjectBasis } from "@/lib/rapid-project-basis";
import { ActionForm } from "../../../_components/action-form";
import { confirmProjectBasis } from "./actions";

export default function BasisForm({id,current,revision,source,sources}:{id:string;current:ProjectBasis|null;revision?:string;source?:string;sources:{id:string;file_name:string}[]}) {
  const [facts,setFacts]=useState<ProjectBasis>(current??{});
  const update=(key:BasisKey,field:"value"|"reference",value:string)=>setFacts(prev=>({...prev,[key]:{value:"",reference:"",...prev[key],[field]:value}}));
  const control="mt-1 block w-full rounded-md border bg-background p-2 text-sm";
  return <div className="space-y-3">{current&&<p className="text-sm text-muted-foreground">Current reviewed basis: {revision}. A new review retains the prior revision.</p>}<details className="rounded-lg border p-3" open={!current}><summary className="cursor-pointer font-semibold text-sm">Review and retain project basis</summary><div className="mt-3 space-y-4"><SourceReview engagementId={id} sources={sources} onCandidate={(key,value,reference)=>setFacts(prev=>({...prev,[key]:{value,reference}}))}/><ActionForm action={confirmProjectBasis.bind(null,id)} submitLabel="Confirm reviewed basis"><div className="grid gap-2 sm:grid-cols-2"><label className="text-sm">New revision<input required name="revision" className={control} maxLength={50}/></label><label className="text-sm">Primary supporting source URL<input name="source_url" type="url" required defaultValue={source} className={control}/></label></div><div className="divide-y">{(Object.keys(PROJECT_BASIS_FIELDS) as BasisKey[]).map(key=><div key={key} className="grid gap-2 py-3 sm:grid-cols-2"><label className="text-sm">{PROJECT_BASIS_FIELDS[key]}<input name={key} value={facts[key]?.value??""} onChange={event=>update(key,"value",event.target.value)} maxLength={500} className={control}/></label><label className="text-sm text-muted-foreground">Document / page / sheet / revision<input name={key+"_source"} value={facts[key]?.reference??""} onChange={event=>update(key,"reference",event.target.value)} maxLength={300} className={control}/></label></div>)}</div><label className="flex items-start gap-2 text-sm"><input type="checkbox" name="confirm" required/>I reviewed each recorded value and its source. Blank items remain unknown.</label></ActionForm></div></details></div>;
}

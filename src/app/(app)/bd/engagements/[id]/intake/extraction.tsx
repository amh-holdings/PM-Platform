"use client";
import {useFormState,useFormStatus} from "react-dom";
import {extractRfp,retainIntake} from "./actions";

function Submit({label}:{label:string}){
  const {pending}=useFormStatus();
  return <button type="submit" disabled={pending} className="rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background disabled:opacity-50">{pending?"Working…":label}</button>;
}
export function IntakeExtraction({id,sources}:{id:string;sources:{id:string;file_name:string}[]}){
  const [state,extract]=useFormState(extractRfp.bind(null,id),{});
  const [saved,retain]=useFormState(retainIntake.bind(null,id),{});
  return <section className="rounded-xl border bg-card p-4 space-y-4"><div><h2 className="font-semibold">Extract review candidates</h2><p className="text-sm text-muted-foreground">Find exact source passages by page or worksheet. Review conflicts and missing facts before saving an approved intake revision.</p></div>
  {sources.length?<form action={extract} className="flex flex-wrap gap-2 items-end"><label className="grow text-sm">Uploaded document<select name="source" className="block w-full rounded border bg-background p-2" required><option value="">Select a PDF or workbook</option>{sources.map(s=><option key={s.id} value={s.id}>{s.file_name}</option>)}</select></label><Submit label="Extract candidates"/></form>:<p className="text-sm text-muted-foreground">Upload a readable PDF or workbook in the document library below.</p>}
  {state.error&&<p role="alert" className="text-sm text-destructive">{state.error}</p>}
  {state.candidates&&<div key={state.sourceId}><div className="grid gap-2 sm:grid-cols-2">{state.candidates.map(field=><details className="rounded-lg border p-3" key={field.key}><summary className="cursor-pointer text-sm font-semibold">{field.label} <span className="text-xs text-muted-foreground">({field.observations.length})</span></summary>{field.observations.length?field.observations.map((o,i)=><p key={i} className="text-xs border-t mt-2 pt-2"><strong>{o.reference}</strong><br/>{o.excerpt}</p>):<p className="text-xs text-muted-foreground mt-2">No matching passage. Verify manually.</p>}</details>)}</div>
    <form action={retain} className="space-y-3 mt-4"><input type="hidden" name="source_id" value={state.sourceId}/><div className="grid gap-3 sm:grid-cols-2"><label className="text-sm">Reviewed revision<input name="revision" required className="block w-full rounded border bg-background p-2" maxLength={50}/></label><label className="text-sm">Original source or document reference URL<input type="url" name="source_url" required className="block w-full rounded border bg-background p-2"/></label></div><label className="text-sm">Reviewed facts, page references, unknowns and conflicts<textarea name="notes" required maxLength={5500} className="block w-full rounded border bg-background p-2 min-h-48" defaultValue={state.candidates.map(c=>c.label+": "+(c.observations[0]?c.observations[0].reference+" — "+c.observations[0].excerpt:"Unverified")).join("\n")}/></label><label className="flex gap-2 items-start text-sm"><input name="confirmed" type="checkbox" required/> I reviewed the original evidence and corrected the candidate facts. This saves a new intake revision.</label><Submit label="Retain reviewed project basis"/>{saved.error&&<p role="alert" className="text-sm text-destructive">{saved.error}</p>}{saved.saved&&<p role="status" className="text-sm text-emerald-700">Reviewed intake revision saved.</p>}</form></div>}
  </section>;
}

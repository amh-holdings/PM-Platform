"use client";
import { useFormState, useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { previewRateObservations, type RatePreviewState } from "../rates-actions";
function PreviewButton(){
 const {pending}=useFormStatus();
 return <Button type="submit" variant="outline" disabled={pending}>{pending?"Checking file...":"Check file (no import)"}</Button>;
}
function dollars(cents:string){
 const digits=cents.padStart(3,"0");
 return "$"+digits.slice(0,-2).replace(/\B(?=(\d{3})+(?!\d))/g,",")+"."+digits.slice(-2);
}
export function RateImportPreview(){
 const [state,action]=useFormState<RatePreviewState,FormData>(previewRateObservations,{});
 const report=state.report;
 return <form action={action} className="space-y-3 rounded-lg border p-4">
  <div><h3 className="font-semibold">Read-only import check</h3><p className="text-xs text-muted-foreground">Check the normalized source export before importing. The original Master Bid Sheet needs a reviewed mapping; it is not safe to import its summary tab as quote data.</p></div>
  <label htmlFor="preview-rate-file" className="block text-sm font-medium">Source workbook or CSV</label>
  <Input id="preview-rate-file" name="file" type="file" accept=".csv,.xlsx" required/>
  <PreviewButton/>
  {state.error&&<p role="alert" className="text-sm text-destructive">{state.error}</p>}
  {report&&<div role="status" className="space-y-3 text-sm" aria-live="polite">
   <p className="text-xs text-muted-foreground">Workbook tabs: {state.tabs?.join(", ")}. Checked: {state.sheet}.</p>
   <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[{label:"Rows",value:report.rows},{label:"Valid",value:report.valid},{label:"Eligible",value:report.eligible},{label:"Excluded",value:report.excluded}].map(m=><div key={m.label} className="rounded-md bg-muted p-2"><span className="block text-xs text-muted-foreground">{m.label}</span><strong>{m.value}</strong></div>)}</div>
   <p>Valid source row total: <strong>{dollars(report.totalCents)}</strong>. This is the raw observation sum, not an EPC bid or deduplicated project total.</p>
   {report.issueCount?<div className="rounded-md border border-destructive/50 p-3"><p className="font-medium text-destructive">{report.issueCount} issues. Nothing imported.</p><ul className="mt-2 list-disc space-y-1 pl-5">{report.issues.map((issue,i)=><li key={i}>{issue}</li>)}</ul>{report.issueCount>report.issues.length&&<p>Additional issues omitted from this display.</p>}</div>:<p className="font-medium">File structure passes. Compare source totals and scope against the actual Master Bid Sheet, then select the same file below to import. Existing duplicate records are still checked by the database.</p>}
  </div>}
 </form>;
}

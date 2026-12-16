"use client";
import {useFormState,useFormStatus} from "react-dom";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {previewMaster,type MasterState} from "../master-actions";
function Submit(){const {pending}=useFormStatus();return <Button type="submit" variant="outline" disabled={pending}>{pending?"Checking workbook...":"Reconcile original workbook"}</Button>;}
function dollars(cents:string){const digits=cents.padStart(3,"0");return "$"+digits.slice(0,-2).replace(/\B(?=(\d{3})+(?!\d))/g,",")+"."+digits.slice(-2);}
export function MasterPreview(){
 const [state,action]=useFormState<MasterState,FormData>(previewMaster,{});
 const r=state.report;
 return <form action={action} className="space-y-3"><label className="block text-sm font-medium" htmlFor="master-check">AHC Master Bid Sheet (all four tabs)</label><Input id="master-check" name="file" type="file" accept=".xlsx" required/><Submit/>
 {state.error&&<p role="alert" className="text-sm text-destructive">{state.error}</p>}
 {r&&<div role="status" className="space-y-3 rounded-md border p-4 text-sm"><p>{r.rowCount} bid lines / {r.projectCount} projects / {r.stateCount} states. Original In Stats: {r.eligibleCount} eligible and {r.referenceOnlyCount} reference-only.</p><p>{r.reconciledCount} of {r.summaryCount} state reference rates reconcile. Raw observation sum: <strong>{dollars(r.totalCents)}</strong> (not a contract total).</p><p className="break-all text-xs text-muted-foreground">SHA-256 {state.fingerprint}</p>{r.issues.length?<p className="text-destructive">{r.issues.length} errors; archive blocked.</p>:<p className="font-medium">Reconciliation passed. Source can be archived without applying pricing.</p>}{[...r.issues,...r.warnings].slice(0,30).map((w,i)=><p key={i} className="text-xs">{w}</p>)}</div>}
 </form>;
}
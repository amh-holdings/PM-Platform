import Link from "next/link";
import {createClient} from "@/lib/supabase/server";
import {takeoffClient} from "@/lib/takeoff-db";
import {formatDate} from "@/lib/format";
import {SourceViewer} from "./source-viewer";
import {ReviewButton} from "./review-button";
import {DrawingImport} from "./drawing-import";
import {intakeGroup} from "@/lib/intake-categories";
export async function SourceLibrary({opportunityId,measure=false}:{opportunityId:string;measure?:boolean}){
 const supabase=createClient(),{data,error}=await takeoffClient(supabase).from("takeoff_sources").select("*").eq("opportunity_id",opportunityId).order("created_at",{ascending:false});
 if(error)return <p role="alert" className="rounded-lg border p-4 text-sm">Uploaded source files unavailable.</p>;
 const all=(data??[]).filter(s=>s.storage_path&&s.storage_path.startsWith(opportunityId+"/")&&s.kind!=="size");
 // Identical files uploaded twice show once. The copy kept is the one with the folder
 // path in its name; the others are listed under it.
 const byContent=new Map<string,typeof all>();
 for(const s of all){const key=s.content_sha256??s.id;byContent.set(key,[...(byContent.get(key)??[]),s]);}
 const rows=Array.from(byContent.values()).map(copies=>{const keep=[...copies].sort((a,b)=>b.file_name.length-a.file_name.length)[0];
  return {id:keep.id,name:keep.file_name,kind:keep.kind,date:formatDate(keep.created_at.slice(0,10)),warnings:Array.isArray(keep.warnings)?keep.warnings.map(String):[],group:intakeGroup(keep.doc_review_status,keep.doc_category),note:keep.doc_review_note,copies:copies.filter(c=>c.id!==keep.id).map(c=>c.file_name),supersededBy:keep.doc_superseded_by?(all.find(c=>c.id===keep.doc_superseded_by)?.file_name??"a newer file"):null,revisionNote:keep.doc_revision_note,measureStatus:keep.measure_status??null,measureNote:keep.measure_note??null};});
 const measured=all.filter(s=>s.measure_status==="measured").length;
 const duplicates=all.length-rows.length;
 const count=(g:string)=>rows.filter(r=>r.group===g).length,pending=count("Review pending"),inProgress=count("Review in progress"),look=count("Needs a look");
 return <section className="rounded-xl border bg-card p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-semibold">Uploaded bid sources</h2><p className="text-xs text-muted-foreground">Upload the whole package. Document review sorts each file into its category; extraction is not verification.</p>{rows.length>0&&<p className="mt-1 text-xs" role="status">{[pending&&`${pending} awaiting review`,inProgress&&`${inProgress} being reviewed`,look&&`${look} to be re-reviewed`].filter(Boolean).join(", ")||"All files reviewed"}</p>}</div><ReviewButton opportunityId={opportunityId} pending={pending}/><Link className="text-sm text-blue-700 underline dark:text-blue-300" href={"/bd/opportunities/"+opportunityId+"/takeoff"}>Review quantities</Link></div><DrawingImport opportunityId={opportunityId} pending={measured}/>{duplicates>0&&<p className="mt-2 text-xs text-muted-foreground">{duplicates} duplicate upload{duplicates===1?"":"s"} shown once.</p>}<SourceViewer rows={rows} opportunityId={opportunityId} initialMeasure={measure}/></section>;
}

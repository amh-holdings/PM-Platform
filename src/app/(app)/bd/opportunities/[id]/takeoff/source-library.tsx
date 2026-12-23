import Link from "next/link";
import {createClient} from "@/lib/supabase/server";
import {takeoffClient} from "@/lib/takeoff-db";
import {TAKEOFF_BUCKET} from "@/lib/takeoff";
import {formatDate} from "@/lib/format";
import {SourceViewer} from "./source-viewer";
import {ReviewButton} from "./review-button";
import {intakeGroup} from "@/lib/intake-categories";
export async function SourceLibrary({opportunityId}:{opportunityId:string}){
 const supabase=createClient(),{data,error}=await takeoffClient(supabase).from("takeoff_sources").select("id,kind,file_name,storage_path,created_at,warnings,doc_category,doc_review_status,doc_review_note").eq("opportunity_id",opportunityId).order("created_at",{ascending:false});
 if(error)return <p role="alert" className="rounded-lg border p-4 text-sm">Uploaded source files unavailable.</p>;
 const rows=await Promise.all((data??[]).filter(s=>s.storage_path&&s.storage_path.startsWith(opportunityId+"/")&&s.kind!=="size").map(async s=>{const signed=await supabase.storage.from(TAKEOFF_BUCKET).createSignedUrl(s.storage_path!,900);return {id:s.id,name:s.file_name,kind:s.kind,date:formatDate(s.created_at.slice(0,10)),url:signed.data?.signedUrl??null,warnings:Array.isArray(s.warnings)?s.warnings.map(String):[],group:intakeGroup(s.doc_review_status,s.doc_category),note:s.doc_review_note}}));
 const count=(g:string)=>rows.filter(r=>r.group===g).length,pending=count("Review pending"),inProgress=count("Review in progress"),look=count("Needs a look");
 return <section className="rounded-xl border bg-card p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-semibold">Uploaded bid sources</h2><p className="text-xs text-muted-foreground">Upload the whole package. Document review sorts each file into its category; extraction is not verification.</p>{rows.length>0&&<p className="mt-1 text-xs" role="status">{[pending&&`${pending} awaiting review`,inProgress&&`${inProgress} being reviewed`,look&&`${look} need a look`].filter(Boolean).join(", ")||"All files reviewed"}</p>}</div><ReviewButton opportunityId={opportunityId} pending={pending}/><Link className="text-sm text-blue-700 underline dark:text-blue-300" href={"/bd/opportunities/"+opportunityId+"/takeoff"}>Review quantities</Link></div><SourceViewer rows={rows} opportunityId={opportunityId}/></section>;
}

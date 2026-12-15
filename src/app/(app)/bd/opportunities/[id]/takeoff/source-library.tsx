import Link from "next/link";
import {createClient} from "@/lib/supabase/server";
import {takeoffClient} from "@/lib/takeoff-db";
import {TAKEOFF_BUCKET} from "@/lib/takeoff";
import {formatDate} from "@/lib/format";
import {SourceViewer} from "./source-viewer";
export async function SourceLibrary({opportunityId}:{opportunityId:string}){
 const supabase=createClient(),{data,error}=await takeoffClient(supabase).from("takeoff_sources").select("id,kind,file_name,storage_path,created_at,warnings").eq("opportunity_id",opportunityId).order("created_at",{ascending:false});
 if(error)return <p role="alert" className="rounded-lg border p-4 text-sm">Uploaded source files unavailable.</p>;
 const rows=await Promise.all((data??[]).filter(s=>s.storage_path&&s.storage_path.startsWith(opportunityId+"/")&&s.kind!=="size").map(async s=>{const signed=await supabase.storage.from(TAKEOFF_BUCKET).createSignedUrl(s.storage_path!,900);return {id:s.id,name:s.file_name,kind:s.kind,date:formatDate(s.created_at.slice(0,10)),url:signed.data?.signedUrl??null,warnings:Array.isArray(s.warnings)?s.warnings.map(String):[]}}));
 return <section className="rounded-xl border bg-card p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-semibold">Uploaded bid sources</h2><p className="text-xs text-muted-foreground">Shared with takeoff. Review each revision in the document register; extraction is not verification.</p></div><Link className="text-sm text-blue-700 underline dark:text-blue-300" href={"/bd/opportunities/"+opportunityId+"/takeoff"}>Review quantities</Link></div><SourceViewer rows={rows}/></section>;
}

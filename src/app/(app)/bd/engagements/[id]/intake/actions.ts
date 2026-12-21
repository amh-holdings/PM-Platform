"use server";

import {createClient} from "@/lib/supabase/server";
import {readDbRole} from "@/lib/roles-server";
import {takeoffClient} from "@/lib/takeoff-db";
import {TAKEOFF_BUCKET} from "@/lib/takeoff";
import {bidFileText} from "@/lib/bid-file-text";
import {rapidEngagement} from "../rapid-context";
import {extractIntakeCandidates,type IntakeCandidate} from "./candidates";
import {revalidatePath} from "next/cache";

type State={error?:string;sourceId?:string;file?:string;sha?:string|null;candidates?:IntakeCandidate[]};
export async function extractRfp(id:string,_previous:State,form:FormData):Promise<State>{
  if(await readDbRole()!=="phil")return {error:"Not authorized."};
  const {opportunity}=await rapidEngagement(id);
  if(!opportunity)return {error:"This engagement does not have a linked opportunity."};
  const client=createClient();
  const {data:source}=await takeoffClient(client).from("takeoff_sources").select("*").eq("opportunity_id",opportunity).eq("id",String(form.get("source"))).maybeSingle();
  if(!source||!source.storage_path?.startsWith(opportunity+"/")||!["pdf","spreadsheet"].includes(source.kind))return {error:"Select an uploaded PDF or spreadsheet from this opportunity."};
  if(source.size_bytes&&source.size_bytes>10_000_000)return {error:"File exceeds the 10 MB intake extraction limit. Review its content in the document viewer."};
  const {data:file,error}=await client.storage.from(TAKEOFF_BUCKET).download(source.storage_path);
  if(error||!file)return {error:"The retained file is unavailable."};
  if(file.size>10_000_000)return {error:"File exceeds the intake extraction limit."};
  const result=await bidFileText(source.file_name,new Uint8Array(await file.arrayBuffer()));
  if(!result.ok)return {error:result.error+" Review the source manually."};
  return {sourceId:source.id,file:source.file_name,sha:source.content_sha256,candidates:extractIntakeCandidates(result.text)};
}
export async function retainIntake(id:string,_previous:{error?:string;saved?:number},form:FormData):Promise<{error?:string;saved?:number}>{
  if(await readDbRole()!=="phil")return {error:"Not authorized."};
  const {db,opportunity,engagement}=await rapidEngagement(id);
  const val=(key:string)=>String(form.get(key)??"").trim();
  const source=val("source_url"),notes=val("notes"),revision=val("revision");
  if(!opportunity||!engagement.service_codes.some(code=>["feasibility","engineering","production"].includes(code)))return {error:"Enable feasibility or engineering to retain reviewed intake evidence."};
  if(!/^https?:\/\/\S+$/.test(source)||!notes||notes.length>5500||!revision||revision.length>50||form.get("confirmed")!=="on")return {error:"Confirm the reviewed information, source and revision."};
  const {data:file}=await takeoffClient(createClient()).from("takeoff_sources").select("id,file_name,content_sha256").eq("id",val("source_id")).eq("opportunity_id",opportunity).maybeSingle();
  if(!file)return {error:"The source document is no longer available for this opportunity."};
  const {error}=await db.from("engineering_site_records").insert({engagement_id:id,kind:"intake",title:"RFP project basis",revision,
    notes:"Source file: "+file.file_name+" | Source ID: "+file.id+" | SHA-256: "+(file.content_sha256??"not recorded")+"\n"+notes,source_url:source,
    reviewed_on:new Date().toISOString().slice(0,10),status:"verified"});
  if(error)return {error:error.message};
  revalidatePath("/bd/engagements/"+id,"layout");
  return {saved:Date.now()};
}

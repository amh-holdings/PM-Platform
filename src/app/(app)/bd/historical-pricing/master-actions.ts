"use server";
import {createHash} from "node:crypto";
import {revalidatePath} from "next/cache";
import * as XLSX from "xlsx";
import {createClient} from "@/lib/supabase/server";
import {bdClient} from "@/lib/bd-db";
import {readDbRole} from "@/lib/roles-server";
import {todayIso} from "@/lib/bd";
import {CATALOG} from "@/lib/bid-sheet";
import {analyzeMaster,MASTER_TABS,type MasterSheets,type MasterReport,type Cell} from "@/lib/bd-master-history";
import type {Json} from "@/lib/database.types";
import type {BdFormState} from "../form-state";
export type MasterState=BdFormState&{report?:MasterReport;fingerprint?:string};
async function readMaster(f:FormData){
 const file=f.get("file");
 if(!(file instanceof File)||!file.size||file.size>4_000_000)throw Error("Choose the complete XLSX workbook (up to 4 MB).");
 const bytes=new Uint8Array(await file.arrayBuffer()),fingerprint=createHash("sha256").update(bytes).digest("hex");
 const book=XLSX.read(bytes,{type:"array",cellDates:false,raw:true});
 const sheets={} as MasterSheets;
 for(const name of MASTER_TABS){
  const sheet=book.Sheets[name];
  if(!sheet)throw Error("Missing worksheet: "+name);
  const range=XLSX.utils.decode_range(sheet["!ref"]??"A1");
  if(range.e.r>10001||range.e.c>100)throw Error("Worksheet exceeds archive limits: "+name);
  sheets[name]=XLSX.utils.sheet_to_json<Cell[]>(sheet,{header:1,raw:true,defval:null,blankrows:true});
 }
 return {filename:file.name,fingerprint,sheets,...analyzeMaster(sheets,CATALOG.map(c=>c.code),todayIso())};
}
export async function previewMaster(_prev:MasterState,f:FormData):Promise<MasterState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 try{const {report,fingerprint}=await readMaster(f);return {report,fingerprint};}catch(e){return {error:e instanceof Error?e.message:"Unable to read workbook."};}
}
export async function archiveMaster(_prev:BdFormState,f:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 if(f.get("confirm")!=="on")return {error:"Confirm archival only. Unverified source rates cannot become estimate inputs."};
 try{
  const {filename,fingerprint,sheets,report}=await readMaster(f);
  if(report.issues.length)return {error:report.issues.slice(0,10).join(" / ")+" No records archived."};
  const {error}=await bdClient(createClient()).from("bd_master_history_imports").insert({filename,sha256:fingerprint,source_sheets:sheets as unknown as Json,report:report as unknown as Json});
  if(error)return {error:error.message};
  revalidatePath("/bd/historical-pricing/rates");revalidatePath("/bd/historical-pricing/master");
  return {saved:Date.now()};
 }catch(e){return {error:e instanceof Error?e.message:"Unable to archive workbook."};}
}

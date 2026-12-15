"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { bdClient } from "@/lib/bd-db";
import { readDbRole } from "@/lib/roles-server";
import { todayIso } from "@/lib/bd";
import { isIsoDate } from "@/lib/preconstruction";
import { SCALE_BASES } from "@/lib/bd-benchmarks";
import { CATALOG } from "@/lib/bid-sheet";
import * as XLSX from "xlsx";
import type { BdFormState } from "../form-state";
const val=(f:FormData,k:string)=>String(f.get(k)??"").trim();
export async function addRate(_prev:BdFormState,f:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 const state=val(f,"state").toUpperCase(),line_code=val(f,"line_code"),scope=val(f,"scope"),firm=val(f,"firm"),source_project=val(f,"source_project"),bid_date=val(f,"bid_date"),scale_basis=val(f,"scale_basis"),scale_quantity=Number(val(f,"scale_quantity")),amount=Number(val(f,"amount")),wage_basis=val(f,"wage_basis"),source_url=val(f,"source_url"),source_ref=val(f,"source_ref");
 if(!/^[A-Z]{2}$/.test(state)||!CATALOG.some(l=>l.code===line_code)||!scope||!firm||!source_project||!isIsoDate(bid_date)||bid_date>todayIso()||!SCALE_BASES.some(b=>b.value===scale_basis)||!(scale_quantity>0)||!Number.isFinite(scale_quantity)||(scale_basis==="site"&&scale_quantity!==1)||!val(f,"amount")||!Number.isFinite(amount)||amount<0||!wage_basis||!/^https?:\/\/[^\s]+$/i.test(source_url)||!source_ref)return {error:"Enter the verified source, code, dates, scope, labor basis and scaling quantity."};
 const {error}=await bdClient(createClient()).from("bd_reference_rates").insert({state,line_code,scope,firm,source_project,bid_date,scale_basis,scale_quantity,amount,wage_basis,source_url,source_ref,in_stats:f.get("in_stats")==="on",notes:val(f,"notes")||null});
 if(error)return {error:error.message};revalidatePath("/bd/historical-pricing/rates");return {saved:Date.now()};
}
export async function setRateEligibility(id:string,eligible:boolean,_prev:BdFormState,f:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 if(f.get("confirm")!=="on")return {error:"Confirm the scope and benchmark eligibility."};
 const {error}=await bdClient(createClient()).from("bd_reference_rates").update({in_stats:eligible}).eq("id",id).select("id").single();
 if(error)return {error:error.message};revalidatePath("/bd/historical-pricing/rates");return {saved:Date.now()};
}

export async function importRateObservations(_prev:BdFormState,f:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 const file=f.get("file");if(!(file instanceof File)||!file.size||file.size>4_000_000)return {error:"Choose a CSV or XLSX file of up to 4 MB."};
 if(f.get("confirm")!=="on")return {error:"Confirm source mapping and benchmark eligibility before importing."};
 let rows:Record<string,unknown>[];
 try{
  const workbook=XLSX.read(new Uint8Array(await file.arrayBuffer()),{type:"array",raw:true});
  const tab=workbook.Sheets[workbook.SheetNames[0]];
  if(!tab)return {error:"No worksheet found."};
  rows=XLSX.utils.sheet_to_json<Record<string,unknown>>(tab,{raw:false,defval:""});
 }catch{return {error:"Could not read the source file."};}
 if(!rows.length||rows.length>1000)return {error:"Use 1 to 1,000 source rows per import."};
 const text=(r:Record<string,unknown>,k:string)=>String(r[k]??"").trim();
 const inserts=[];
 for(let i=0;i<rows.length;i++){
  const r=rows[i],state=text(r,"state").toUpperCase(),line_code=text(r,"line_code"),scope=text(r,"scope"),firm=text(r,"firm"),source_project=text(r,"source_project"),bid_date=text(r,"bid_date"),scale_basis=text(r,"scale_basis"),scale_quantity=Number(text(r,"scale_quantity").replaceAll(",","")),amount=Number(text(r,"amount").replace(/[$,]/g,"")),wage_basis=text(r,"wage_basis"),source_url=text(r,"source_url"),source_ref=text(r,"source_ref"),eligibility=text(r,"in_stats").toLowerCase();
  if(!/^[A-Z]{2}$/.test(state)||!CATALOG.some(l=>l.code===line_code)||!scope||!firm||!source_project||!isIsoDate(bid_date)||bid_date>todayIso()||!SCALE_BASES.some(b=>b.value===scale_basis)||!(scale_quantity>0)||!Number.isFinite(scale_quantity)||(scale_basis==="site"&&scale_quantity!==1)||!text(r,"amount")||!Number.isFinite(amount)||amount<0||!wage_basis||!/^https?:\/\/[^\s]+$/i.test(source_url)||!source_ref||!["yes","no","true","false","1","0",""].includes(eligibility))return {error:`Source row ${i+2} is invalid. Correct it before importing; nothing was saved.`};
  inserts.push({state,line_code,scope,firm,source_project,bid_date,scale_basis,scale_quantity,amount,wage_basis,source_url,source_ref,in_stats:["yes","true","1"].includes(eligibility),notes:text(r,"notes")||null});
 }
 const keys=new Set(inserts.map(r=>JSON.stringify([r.source_url,r.source_ref,r.line_code,r.scale_basis])));
 if(keys.size!==inserts.length)return {error:"Duplicate source identities in the file. Nothing was saved."};
 const {error}=await bdClient(createClient()).from("bd_reference_rates").insert(inserts);
 if(error)return {error:"Import failed without partial rows: "+error.message};
 revalidatePath("/bd/historical-pricing/rates");return {saved:Date.now()};
}

"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { bdClient } from "@/lib/bd-db";
import { readDbRole } from "@/lib/roles-server";
import { todayIso } from "@/lib/bd";
import { isIsoDate } from "@/lib/preconstruction";
import { SCALE_BASES, verifiedRateBasis } from "@/lib/bd-benchmarks";
import { CATALOG } from "@/lib/bid-sheet";
import * as XLSX from "xlsx";
import type { BdFormState } from "../form-state";
import { classifyRateReview,validateRateImport, type RateImportReport } from "@/lib/bd-rate-import";
export type RatePreviewState = BdFormState & { report?: RateImportReport; tabs?: string[]; sheet?: string };
const val=(f:FormData,k:string)=>String(f.get(k)??"").trim();
export async function addRate(_prev:BdFormState,f:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 const state=val(f,"state").toUpperCase(),line_code=val(f,"line_code"),scope=val(f,"scope"),firm=val(f,"firm"),source_project=val(f,"source_project"),bid_date=val(f,"bid_date"),scale_basis=val(f,"scale_basis"),scale_quantity=Number(val(f,"scale_quantity")),amount=Number(val(f,"amount")),wage_basis=val(f,"wage_basis"),source_url=val(f,"source_url"),source_ref=val(f,"source_ref");
 if(!/^[A-Z]{2}$/.test(state)||!CATALOG.some(l=>l.code===line_code)||!scope||!firm||!source_project||!isIsoDate(bid_date)||bid_date>todayIso()||!SCALE_BASES.some(b=>b.value===scale_basis)||!(scale_quantity>0)||!Number.isFinite(scale_quantity)||(scale_basis==="site"&&scale_quantity!==1)||!val(f,"amount")||!Number.isFinite(amount)||amount<0||!verifiedRateBasis(wage_basis)||!verifiedRateBasis(scope)||!/^https?:\/\/[^\s]+$/i.test(source_url)||!source_ref)return {error:"Enter the verified source, code, dates, scope, labor basis and scaling quantity."};
 const {error}=await bdClient(createClient()).from("bd_reference_rates").insert({state,line_code,scope,firm,source_project,bid_date,scale_basis,scale_quantity,amount,wage_basis,source_url,source_ref,in_stats:f.get("in_stats")==="on",notes:val(f,"notes")||null});
 if(error)return {error:error.message};revalidatePath("/bd/historical-pricing/rates");return {saved:Date.now()};
}
export async function setRateEligibility(id:string,eligible:boolean,_prev:BdFormState,f:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 if(f.get("confirm")!=="on")return {error:"Confirm the scope and benchmark eligibility."};
 const {error}=await bdClient(createClient()).from("bd_reference_rates").update({in_stats:eligible}).eq("id",id).select("id").single();
 if(error)return {error:error.message};revalidatePath("/bd/historical-pricing/rates");return {saved:Date.now()};
}

async function readRateFile(f:FormData){
 const file=f.get("file");if(!(file instanceof File)||!file.size||file.size>4_000_000)throw Error("Choose a CSV or XLSX file of up to 4 MB.");
 const bytes=new Uint8Array(await file.arrayBuffer());
 const workbook=XLSX.read(bytes,{type:"array",raw:true,cellDates:true});
 const tabs=workbook.SheetNames;
 // Never mistake the Master Bid Sheet's By State summary for original bid lines.
 const sheet=tabs.includes("Normalized Rates")?"Normalized Rates":tabs[0];
 if(!sheet)throw Error("No worksheet found.");
 const matrix=XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheet],{header:1,raw:true,defval:"",blankrows:true});
 // Keep underlying numeric precision rather than masking fractional cents via cell formatting.
 for(const row of matrix)for(let i=0;i<row.length;i++)if(row[i] instanceof Date){const date=row[i] as Date;row[i]=Number.isFinite(date.getTime())?date.toISOString().slice(0,10):"";}
 return {...validateRateImport(matrix,CATALOG.map(l=>l.code),todayIso()),tabs,sheet,matrix,file,bytes};
}
export async function previewRateObservations(_prev:RatePreviewState,f:FormData):Promise<RatePreviewState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 try{
  const {report,tabs,sheet}=await readRateFile(f);
  return {report,tabs,sheet};
 }catch(e){return {error:e instanceof Error?e.message:"Could not read the source file."};}
}
export async function importRateObservations(_prev:BdFormState,f:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 if(f.get("confirm")!=="on")return {error:"Confirm source mapping and benchmark eligibility before importing."};
 try{
  const {inserts,report}=await readRateFile(f);
  if(report.issueCount)return {error:report.issues.join(" / ")+" Nothing was saved."};
  const {error}=await bdClient(createClient()).from("bd_reference_rates").insert(inserts);
  if(error)return {error:"Import failed without partial rows: "+error.message};
  revalidatePath("/bd/historical-pricing/rates");return {saved:Date.now()};
 }catch(e){return {error:e instanceof Error?e.message:"Could not read the source file."};}
}

export async function approveRateCompany(rateId:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 const owner=val(form,"source_company"),eligible=val(form,"eligible_company");
 if(!["AHC","AMH"].includes(owner)||!["AHC","AMH"].includes(eligible)||form.get("confirm")!=="on")return {error:"Confirm the original company and permission to use the observation."};
 const {error}=await bdClient(createClient()).from("bd_rate_company_approvals").insert({
   rate_id:rateId,source_company:owner as "AHC"|"AMH",eligible_company:eligible as "AHC"|"AMH",
   permission_url:val(form,"permission_url"),applicability:val(form,"applicability"),
   reviewed_on:val(form,"reviewed_on"),expires_on:val(form,"expires_on"),
 });
 if(error)return {error:error.message};
 revalidatePath("/bd/historical-pricing/rates");
 return {saved:Date.now()};
}

export async function stageRateReview(_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil")return {error:"Not authorized."};
 const company=val(form,"source_company"),source=val(form,"source_url");
 if(!["AHC","AMH"].includes(company)||!/^https?:\/\/[^\s]+$/i.test(source))return {error:"Choose the source company and evidence URL."};
 try{
 const {matrix,file,bytes,report}=await readRateFile(form);
 const rows=classifyRateReview(matrix,CATALOG.map(l=>l.code),todayIso());
 const digest=await crypto.subtle.digest("SHA-256",bytes);
 const sha=Array.from(new Uint8Array(digest)).map(byte=>byte.toString(16).padStart(2,"0")).join("");
 const {error}=await bdClient(createClient()).rpc("stage_rate_review",{p_company:company,p_filename:file.name,p_sha:sha,p_source:source,
  p_report:{...report},p_rows:rows.map(row=>({...row,normalized:row.normalized?{...row.normalized}:null}))});
 if(error)return {error:error.message};
 revalidatePath("/bd/historical-pricing/review-queue");return {saved:Date.now()};
 }catch(error){return {error:error instanceof Error?error.message:"Invalid source file."};}
}
export async function approveQueuedRate(rowId:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil"||form.get("confirm")!=="on")return {error:"Confirm source evidence and company-use approval."};
 const {error}=await bdClient(createClient()).rpc("approve_rate_review",{p_row:rowId,p_source:val(form,"review_source"),
  p_applicability:val(form,"applicability"),p_expiry:val(form,"expiry")});
 if(error)return {error:error.message};
 revalidatePath("/bd/historical-pricing/review-queue");revalidatePath("/bd/historical-pricing/rates");return {saved:Date.now()};
}

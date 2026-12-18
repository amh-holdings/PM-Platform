// Read-only preflight and canonical validation for normalized historical observations.
// Do not infer wage basis, scale, dates, or scope from incomplete legacy workbooks.
import { verifiedRateBasis } from "./bd-benchmarks";

export const RATE_HEADERS = ["state","line_code","scope","firm","source_project","bid_date","scale_basis","scale_quantity","amount","wage_basis","source_url","source_ref","in_stats","notes"] as const;
const REQUIRED = RATE_HEADERS.filter(k=>k!=="in_stats"&&k!=="notes");
export type RateImportRow = {
 state:string;line_code:string;scope:string;firm:string;source_project:string;bid_date:string;
 scale_basis:string;scale_quantity:number;amount:number;wage_basis:string;source_url:string;
 source_ref:string;in_stats:boolean;notes:string|null;
};
export type RateImportReport={rows:number;valid:number;eligible:number;excluded:number;totalCents:string;issues:string[];issueCount:number};
function iso(s:string){const d=new Date(s+"T00:00:00Z");return /^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s;}
function decimal(s:string,places:number):number|null{
 // Reject blanks, scientific notation, malformed commas and excess precision.
 const clean=s.replace(/^\$/,"");
 if(!new RegExp("^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\\.[0-9]{1,"+places+"})?$").test(clean))return null;
 const n=Number(clean.replace(/,/g,""));
 return Number.isFinite(n)&&Number.isSafeInteger(Math.round(n*10**places))?n:null;
}
export function validateRateImport(matrix:unknown[][],codes:readonly string[],today:string):{inserts:RateImportRow[];report:RateImportReport}{
 const report:RateImportReport={rows:0,valid:0,eligible:0,excluded:0,totalCents:"0",issues:[],issueCount:0};
 const add=(s:string)=>{report.issueCount++;if(report.issues.length<30)report.issues.push(s);};
 const inserts:RateImportRow[]=[];
 const str=(x:unknown)=>String(x??"").trim();
 const headers=(matrix[0]??[]).map(str);
 const missing=REQUIRED.filter(k=>!headers.includes(k));
 const duplicate=headers.filter((v,i)=>v&&headers.indexOf(v)!==i);
 if(missing.length)add("Missing normalized headers: "+missing.join(", "));
 if(duplicate.length)add("Duplicate headers: "+duplicate.join(", "));
 const entries=matrix.slice(1).map((row,i)=>({row,i:i+2})).filter(x=>x.row.some(v=>str(v)!==""));
 report.rows=entries.length;
 if(!entries.length||entries.length>1000)add("Use 1 to 1,000 source rows per batch.");
 if(report.issueCount)return {inserts,report};
 const allowed=new Set(codes),seen=new Set<string>();
 let cents=BigInt(0);
 for(const {row,i} of entries){
  const v=(k:string)=>str(row[headers.indexOf(k)]);
  const state=v("state").toUpperCase(),line_code=v("line_code"),scope=v("scope"),firm=v("firm"),source_project=v("source_project"),bid_date=v("bid_date"),scale_basis=v("scale_basis"),wage_basis=v("wage_basis"),source_url=v("source_url"),source_ref=v("source_ref"),eligibility=v("in_stats").toLowerCase();
  const scale_quantity=decimal(v("scale_quantity"),4),amount=decimal(v("amount"),2);
  const errors:string[]=[];
  if(!/^[A-Z]{2}$/.test(state))errors.push("state");
  if(!allowed.has(line_code))errors.push("template line code");
  if(!scope||!firm||!source_project)errors.push("scope, firm or source project");
  if(!iso(bid_date)||bid_date>today)errors.push("original bid date");
  if(!["mwdc","mwac","site","lf"].includes(scale_basis)||scale_quantity===null||scale_quantity<=0||(scale_basis==="site"&&scale_quantity!==1))errors.push("scaling basis/quantity");
  if(amount===null||amount<0)errors.push("quoted amount");
  if(!verifiedRateBasis(wage_basis)||!verifiedRateBasis(scope))errors.push("verified wage basis and scope");
  if(!/^https?:\/\/[^\s]+$/i.test(source_url)||!source_ref)errors.push("source URL/row");
  if(!["yes","no","true","false","1","0",""].includes(eligibility))errors.push("benchmark eligibility");
  const key=JSON.stringify([source_url,source_ref,line_code,scale_basis]);
  if(seen.has(key))errors.push("duplicate source identity");
  seen.add(key);
  if(errors.length||scale_quantity===null||amount===null){add("Source row "+i+": "+errors.join("; "));continue;}
  const in_stats=["yes","true","1"].includes(eligibility);
  inserts.push({state,line_code,scope,firm,source_project,bid_date,scale_basis,scale_quantity,amount,wage_basis,source_url,source_ref,in_stats,notes:v("notes")||null});
  report.valid++;if(in_stats)report.eligible++;else report.excluded++;
  cents+=BigInt(Math.round(amount*100));
 }
 report.totalCents=cents.toString();
 return {inserts:report.issueCount?[]:inserts,report};
}

// The original import remains atomic. The review queue separately classifies each
// raw source row and retains invalid/duplicate rows as quarantined evidence.
export type RateReviewRow={row_number:number;raw_values:string[];normalized:RateImportRow|null;issues:string[]};
export function classifyRateReview(matrix:unknown[][],codes:readonly string[],today:string):RateReviewRow[]{
 const headers=matrix[0]??[],seen=new Set<string>();
 const result:RateReviewRow[]=[];
 matrix.slice(1).forEach((row,index)=>{
  const raw_values=row.map(value=>String(value??""));
  if(!raw_values.some(value=>value.trim()))return;
  const validation=validateRateImport([headers,row],codes,today);
  const normalized=validation.inserts[0]??null;
  const issues=[...validation.report.issues];
  if(normalized){
   const identity=JSON.stringify([normalized.source_url,normalized.source_ref,normalized.line_code,normalized.scale_basis]);
   if(seen.has(identity))issues.push("Duplicate source identity within batch.");
   seen.add(identity);
  }
  result.push({row_number:index+2,raw_values,normalized:issues.length?null:normalized,issues});
 });
 return result;
}

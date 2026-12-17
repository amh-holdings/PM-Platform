// Native AHC Master Bid Sheet adapter. Raw values remain intact in the archive.
// A historical summary is NOT a verified, wage-matched estimate candidate.
export type Cell=string|number|boolean|null;
export type Matrix=Cell[][];
export type MasterSheets={ "By State":Matrix;"Bid Lines":Matrix;Projects:Matrix;"Read Me":Matrix };
const str=(v:Cell|undefined)=>String(v??"").trim();
const num=(v:Cell|undefined)=>v==null||str(v)===""?null:Number(v);
const key=(a:string,b:string)=>JSON.stringify([a,b]);
const mean=(n:number[])=>n.reduce((s,v)=>s+v,0)/n.length;
const isFiniteNum=(n:number|null):n is number=>n!==null&&Number.isFinite(n);
export const MASTER_TABS=["By State","Bid Lines","Projects","Read Me"] as const;
export type MasterReport={rowCount:number;eligibleCount:number;referenceOnlyCount:number;projectCount:number;stateCount:number;summaryCount:number;reconciledCount:number;totalCents:string;missingScale:number;missingMwac:number;missingWageBasis:number;unmappedCodes:number;issues:string[];warnings:string[]};
export type MasterRate={state:string;code:string;scope:string;trade:string;scale:string;unit:string;latestDate:string;status:string;basis:string;rate:number;sourceCount:number;low:number;high:number;sourceRow:number};
function validDate(v:string){const d=new Date(v+"T00:00:00Z");return /^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v;}
function date(v:Cell|undefined):string{
 if(typeof v==="number"&&Number.isFinite(v)&&v>=61&&Number.isInteger(v)){const d=new Date(Date.UTC(1899,11,30)+v*86400000);return d.toISOString().slice(0,10);}
 return str(v);
}
function records(m:Matrix,required:string[],name:string,issues:string[]){
 const h=(m[0]??[]).map(str);for(const k of required)if(!h.includes(k))issues.push(name+" missing header: "+k);
 if(new Set(h.filter(Boolean)).size!==h.filter(Boolean).length)issues.push(name+" duplicate header");
 return m.slice(1).map((r,i)=>({row:i+2,get:(k:string)=>r[h.indexOf(k)]})).filter(r=>str(r.get(required[0]))!=="");
}
export function analyzeMaster(s:MasterSheets,catalog:readonly string[],today:string){
 const issues:string[]=[],warnings:string[]=[];
 if(!validDate(today))throw Error("Invalid reconciliation date");
 const bid=records(s["Bid Lines"],["State","Project","Code","Line Item","Sub / Supplier","Trade","Status","Bid Date","Price ($)","MWdc","In Stats","Source Type","Source","MWac"],"Bid Lines",issues);
 const summaries=records(s["By State"],["State","Code","Line Item","Trade","Latest Status","# Bids","Latest Bid Date","Scale By","Reference Rate","Rate Unit","Rate Basis"],"By State",issues);
 const projects=records(s.Projects,["Project","State","MWdc","MWac"],"Projects",issues);
 if(!bid.length||!summaries.length||!projects.length)issues.push("Master workbook must contain bid lines, summary rates and projects.");
 if(bid.length>10000||summaries.length>2000||projects.length>2000)issues.push("Master workbook exceeds archival import limits.");
 const age=new Map<string,{current:number;stale:number}>();
 for(const r of s["Read Me"]){const t=str(r[0]),c=num(r[1]),a=num(r[2]);if(t&&isFiniteNum(c)&&isFiniteNum(a)&&Number.isInteger(c)&&Number.isInteger(a)&&c>=0&&a>=c){if(age.has(t))issues.push("Duplicate age rule: "+t);age.set(t,{current:c,stale:a});}}
 const projectMap=new Map<string,ReturnType<typeof records>[number]>();
 for(const r of projects){const k=key(str(r.get("State")),str(r.get("Project")));if(projectMap.has(k))issues.push("Duplicate project: "+k);projectMap.set(k,r);}
 const scaleMap=new Map<string,ReturnType<typeof records>[number]>();
 for(const r of summaries){const k=key(str(r.get("State")),str(r.get("Code")));if(scaleMap.has(k))issues.push("Duplicate state/code: "+k);scaleMap.set(k,r);}
 const groups=new Map<string,typeof bid>();const codes=new Set(catalog);let eligible=0,excluded=0,missingScale=0,missingMwac=0,missingWage=0,unmapped=0,cents=BigInt(0);
 for(const r of bid){
  const state=str(r.get("State")),project=str(r.get("Project")),code=str(r.get("Code")),dateValue=date(r.get("Bid Date")),price=num(r.get("Price ($)")),flag=str(r.get("In Stats")),k=key(state,code);
  if(!/^[A-Z]{2}$/.test(state)||!project||!code||!str(r.get("Line Item"))||!str(r.get("Sub / Supplier"))||!str(r.get("Source"))||!validDate(dateValue)||dateValue>today||!isFiniteNum(price)||price<0||Math.abs(price*100-Math.round(price*100))>0.00001||!Number.isSafeInteger(Math.round(price*100))||!["Yes","No"].includes(flag))issues.push("Invalid Bid Lines row "+r.row);
  if(isFiniteNum(price)&&Number.isSafeInteger(Math.round(price*100)))cents+=BigInt(Math.round(price*100));
  if(!projectMap.has(key(state,project)))issues.push("Unknown project at Bid Lines row "+r.row);
  if(!isFiniteNum(num(r.get("MWac"))))missingMwac++;
  if(!str(r.get("Wage Basis")))missingWage++;
  if(!codes.has(code))unmapped++;
  if(flag==="Yes"){eligible++;if(!scaleMap.has(k))missingScale++;const list=groups.get(k)??[];list.push(r);groups.set(k,list);}else if(flag==="No")excluded++;
 }
 const rates:MasterRate[]=[];let reconciled=0;
 for(const summary of summaries){
  const state=str(summary.get("State")),code=str(summary.get("Code")),trade=str(summary.get("Trade")),scale=str(summary.get("Scale By")),k=key(state,code),rule=age.get(trade),rows=groups.get(k)??[];
  const latest=rows.map(x=>date(x.get("Bid Date"))).sort().at(-1)??"",cached=num(summary.get("Reference Rate")),cachedStatus=str(summary.get("Latest Status"));
  if(!rule||!["MWdc","MWac","Per site"].includes(scale)||!rows.length||!isFiniteNum(cached)||cached<0||!validDate(latest)||!["Current","Aging","Stale"].includes(cachedStatus)){issues.push("Invalid By State row "+summary.row);continue;}
  const vals=(list:typeof rows)=>list.flatMap(r=>{
   const price=num(r.get("Price ($)"));const denominator=scale==="Per site"?1:num(r.get(scale));
   // Workbook reference rate is dollars per W, not dollars per MW.
   return isFiniteNum(price)&&isFiniteNum(denominator)&&denominator>0?[price/denominator/(scale==="Per site"?1:1000000)]:[];
  });
  const cachedSelection=cachedStatus==="Stale"?rows:rows.filter(r=>date(r.get("Bid Date"))===latest);
  const cv=vals(cachedSelection);
  if(!cv.length||Math.abs(mean(cv)-cached)>Math.max(1e-9,Math.abs(cached)*1e-9)||num(summary.get("# Bids"))!==rows.length||date(summary.get("Latest Bid Date"))!==latest||str(summary.get("Rate Basis"))!==(cachedStatus==="Stale"?"Average (latest stale)":"Latest"))issues.push("Reference rate does not reconcile: By State row "+summary.row);else reconciled++;
  const days=(Date.parse(today)-Date.parse(latest))/86400000,status=days<=rule.current?"Current":days<=rule.stale?"Aging":"Stale";
  const selection=status==="Stale"?rows:rows.filter(r=>date(r.get("Bid Date"))===latest),v=vals(selection),all=vals(rows);
  if(!v.length||!all.length)continue;
  rates.push({state,code,scope:str(summary.get("Line Item")),trade,scale,unit:scale==="Per site"?"$ per site":scale==="MWac"?"$/Wac":"$/Wdc",latestDate:latest,status,basis:status==="Stale"?"Average (latest stale)":"Latest",rate:mean(v),sourceCount:v.length,low:Math.min(...all),high:Math.max(...all),sourceRow:summary.row});
 }
 if(missingScale)warnings.push(missingScale+" eligible source lines have no state/code scale classification. Preserve without deriving a rate.");
 if(missingMwac)warnings.push(missingMwac+" source lines have no MWac value. Do not invent a row-level denominator.");
 if(missingWage)warnings.push(missingWage+" source lines have no explicit Wage Basis field. Archive only; no wage-matched automatic carry.");
 if(unmapped)warnings.push(unmapped+" legacy source lines do not directly match a current template code. Do not silently split or reassign scope.");
 const report:MasterReport={rowCount:bid.length,eligibleCount:eligible,referenceOnlyCount:excluded,projectCount:projects.length,stateCount:new Set(bid.map(r=>str(r.get("State")))).size,summaryCount:summaries.length,reconciledCount:reconciled,totalCents:cents.toString(),missingScale,missingMwac,missingWageBasis:missingWage,unmappedCodes:unmapped,issues,warnings};
 return {report,rates};
}

export function archivedBidLine(sheets: MasterSheets, row: number) {
 if(!Number.isInteger(row)||row<2)return null;
 const rows = sheets["Bid Lines"];
 const raw = rows?.[row - 1];
 if(!Array.isArray(raw)||!Array.isArray(rows[0]))return null;
 const headers = rows[0].map(str);
 const get = (name: string) => raw[headers.indexOf(name)];
 const state = str(get("State")), project = str(get("Project")), code = str(get("Code"));
 const firm = str(get("Sub / Supplier")), scope = str(get("Line Item"));
 const bidDate = date(get("Bid Date")), amount = num(get("Price ($)")), originalEligibility = str(get("In Stats"));
 if(!state||!project||!code||!firm||!scope||!validDate(bidDate)||!isFiniteNum(amount)||amount<0||
    !["Yes","No"].includes(originalEligibility))return null;
 return {
  state, project, code, firm, scope, bidDate, amount, originalEligibility, row,
  source: str(get("Source")), wage: str(get("Wage Basis")), mwDc: num(get("MWdc")), mwAc: num(get("MWac")),
 };
}

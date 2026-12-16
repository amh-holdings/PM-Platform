export type AlertRules={min_margin_pct:number|null;min_quote_coverage_pct:number|null;quote_expiry_days:number|null;deadline_lead_days:number|null;owner_price_cap:number|null};
export type AlertIssue={label:string;detail:string;href:string;urgent?:boolean};
export const emptyRules:AlertRules={min_margin_pct:null,min_quote_coverage_pct:null,quote_expiry_days:null,deadline_lead_days:null,owner_price_cap:null};
export function parseAlertRules(input:Record<string,string>,opportunity:boolean):AlertRules|null{
 const out={...emptyRules};
 for(const key of Object.keys(out) as (keyof AlertRules)[]){
  const val=(input[key]??"").trim();if(!val)continue;
  if(!/^\d+(?:\.\d{1,2})?$/.test(val))return null;
  const n=Number(val),max=key==="min_margin_pct"?99:key==="min_quote_coverage_pct"?100:key==="owner_price_cap"?9999999999999999:365;
  if(!Number.isFinite(n)||n<0||n>max||(key.endsWith("_days")&&!Number.isInteger(n))||(key==="owner_price_cap"&&(!opportunity||n<=0||!Number.isSafeInteger(Math.round(n*100)))))return null;
  out[key]=n;
 }
 return out;
}
export function effectiveRules(company:AlertRules|null,override:AlertRules|null):AlertRules{
 const r={...emptyRules,...company};for(const k of Object.keys(r) as (keyof AlertRules)[])if(override?.[k]!=null)r[k]=Number(override[k]);return r;
}
const days=(a:string,b:string)=>(Date.parse(a)-Date.parse(b))/86400000;
export function commercialAlerts(r:AlertRules,base:string,data:{today:string;due:string|null;complete:boolean;price:number|null;profit:number|null;packages:number|null;covered:number|null;validity:(string|null)[]|null}):AlertIssue[]{
 const out:AlertIssue[]=[];
 const add=(label:string,detail:string,href:string,urgent=false)=>out.push({label,detail,href:base+href,urgent});
 if(r.min_margin_pct!=null){
  if(!data.complete||data.price==null||data.price<=0||data.profit==null)add("Margin threshold not evaluable","Complete and verify the working estimate.","/bid-sheet");
  else if(data.profit/data.price*100<Number(r.min_margin_pct))add("Margin below reviewed threshold","Working margin "+(data.profit/data.price*100).toFixed(2)+"%; minimum "+r.min_margin_pct+"%.","/bid-sheet",true);
 }
 if(r.min_quote_coverage_pct!=null){
  if(data.packages==null||data.covered==null||data.packages===0)add("Package coverage not evaluable","Verify open bid rounds and confirmed package pricing.","/sourcing");
  else if(data.covered/data.packages*100<Number(r.min_quote_coverage_pct))add("Confirmed package coverage below threshold",data.covered+" of "+data.packages+" open packages have confirmed pricing.","/sourcing",true);
 }
 if(r.quote_expiry_days!=null&&data.validity){
  const unknown=data.validity.filter(v=>!v).length,soon=data.validity.filter(v=>v&&days(v,data.today)>=0&&days(v,data.today)<=Number(r.quote_expiry_days)).length;
  if(unknown)add(unknown+" quotes missing validity","Review actual quote validity; unknown is not current.","/sourcing");
  if(soon)add(soon+" quotes approaching expiry","Within configured "+r.quote_expiry_days+"-day lead time.","/sourcing",true);
 }
 if(r.deadline_lead_days!=null&&data.due&&days(data.due,data.today)>=0&&days(data.due,data.today)<=Number(r.deadline_lead_days))add("Commercial deadline approaching","Within configured "+r.deadline_lead_days+"-day lead time.","#details",true);
 if(r.owner_price_cap!=null&&data.complete&&data.price!=null&&data.price>Number(r.owner_price_cap))add("Working price exceeds reviewed owner cap","Review pricing or confirm owner target; no automatic changes.","/bid-sheet",true);
 return out;
}
export function vendorKey(name:string){return name.trim().replace(/\s+/g," ").toLowerCase();}

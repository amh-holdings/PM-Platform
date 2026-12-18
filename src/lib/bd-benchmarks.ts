export const SCALE_BASES=[{value:"mwdc",label:"MW DC"},{value:"mwac",label:"MW AC"},{value:"site",label:"Per site"},{value:"lf",label:"Linear feet"}] as const;
type Rate={id?:string;state:string;line_code:string;scale_basis:string;scale_quantity:number;amount:number;bid_date:string;in_stats:boolean;wage_basis:string};
export function verifiedRateBasis(value: string): boolean {
 const basis = value.trim();
 return !!basis && !/(^|[^a-z0-9])(unknown|unverified|tbd|pending|unspecified|unconfirmed|missing)([^a-z0-9]|$)/i.test(basis)
  && !["n/a","na","none","-","?"].includes(basis.toLowerCase());
}
export function twelveMonthsBefore(today:string):string{
 const d=new Date(today+"T00:00:00Z"),day=d.getUTCDate();
 d.setUTCDate(1);d.setUTCFullYear(d.getUTCFullYear()-1);
 const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
 d.setUTCDate(Math.min(day,last));return d.toISOString().slice(0,10);
}
export function benchmark(rows:Rate[],q:{state:string;lineCode:string;basis:string;quantity:number;wageBasis:string;today:string}){
 if(!(q.quantity>0)||!Number.isFinite(q.quantity)||!verifiedRateBasis(q.wageBasis))return null;
 const rates=matchingRates(rows,q)
 .map(r=>Number(r.amount)/Number(r.scale_quantity)).filter(r=>Number.isFinite(r)&&r>=0).sort((a,b)=>a-b);
 if(!rates.length)return null;
 const middle=Math.floor(rates.length/2),median=rates.length%2?rates[middle]:(rates[middle-1]+rates[middle])/2;
 return {count:rates.length,low:rates[0]*q.quantity,high:rates[rates.length-1]*q.quantity,median:median*q.quantity};
}

function matchingRates(rows:Rate[],q:{state:string;lineCode:string;basis:string;wageBasis:string;today:string}){
 const cutoff=twelveMonthsBefore(q.today);
 return rows.filter(r=>r.in_stats&&r.state===q.state&&r.line_code===q.lineCode&&r.scale_basis===q.basis&&r.bid_date>=cutoff&&r.bid_date<=q.today&&r.wage_basis.trim().toLowerCase()===q.wageBasis.trim().toLowerCase()&&Number(r.scale_quantity)>0&&Number.isFinite(Number(r.amount)/Number(r.scale_quantity))&&Number(r.amount)>=0);
}

export function preliminaryCandidate(rows:Rate[],l:{id:string;code:string;uom:string;qty:number|string|null;carry?:string|null;carry_bidder_id?:string|null},q:{state:string;wageBasis:string;today:string;mwDc:number;mwAc:number}){
 if(l.carry==="ahc"||l.carry_bidder_id)return null;
 const bases=[{basis:"mwdc",quantity:q.mwDc},{basis:"mwac",quantity:q.mwAc},{basis:"site",quantity:1},{basis:"lf",quantity:l.uom.toUpperCase()==="LF"?Number(l.qty??0):0}];
 const matches=bases.flatMap(b=>{const stats=benchmark(rows,{...q,lineCode:l.code,...b});return stats&&stats.median>0?[{...b,stats}]:[]});
 if(matches.length!==1)return null;
 const m=matches[0];return {id:l.id,code:l.code,basis:m.basis,quantity:m.quantity,count:m.stats.count,sourceIds:matchingRates(rows,{...q,lineCode:l.code,basis:m.basis}).flatMap(r=>r.id?[r.id]:[]),amount:Math.round(m.stats.median*100)/100};
}

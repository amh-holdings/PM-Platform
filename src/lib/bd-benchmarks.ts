export const SCALE_BASES=[{value:"mwdc",label:"MW DC"},{value:"mwac",label:"MW AC"},{value:"site",label:"Per site"},{value:"lf",label:"Linear feet"}] as const;
export type RateSiteApplicability={id:string;opportunity_id:string;line_id:string;rate_id:string;min_quantity:number;max_quantity:number;scope_note:string;exclusions:string;source_url:string;expires_on:string;created_at:string;created_by:string};
type Rate={id?:string;state:string;line_code:string;scale_basis:string;scale_quantity:number;amount:number;bid_date:string;in_stats:boolean;wage_basis:string;site_review_required?:boolean;site_reviews?:RateSiteApplicability[]};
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
export function benchmark(rows:Rate[],q:{state:string;lineCode:string;lineId?:string;basis:string;quantity:number;wageBasis:string;today:string}){
 if(!(q.quantity>0)||!Number.isFinite(q.quantity)||!verifiedRateBasis(q.wageBasis))return null;
 const rates=matchingRates(rows,q)
 .map(r=>Number(r.amount)/Number(r.scale_quantity)).filter(r=>Number.isFinite(r)&&r>=0).sort((a,b)=>a-b);
 if(!rates.length)return null;
 const middle=Math.floor(rates.length/2),median=rates.length%2?rates[middle]:(rates[middle-1]+rates[middle])/2;
 return {count:rates.length,low:rates[0]*q.quantity,high:rates[rates.length-1]*q.quantity,median:median*q.quantity};
}

function matchingRates(rows:Rate[],q:{state:string;lineCode:string;lineId?:string;quantity:number;basis:string;wageBasis:string;today:string}){
 const cutoff=twelveMonthsBefore(q.today);
 return rows.filter(r=>r.in_stats&&r.state===q.state&&r.line_code===q.lineCode&&r.scale_basis===q.basis&&r.bid_date>=cutoff&&r.bid_date<=q.today&&r.wage_basis.trim().toLowerCase()===q.wageBasis.trim().toLowerCase()&&Number(r.scale_quantity)>0&&Number.isFinite(Number(r.amount)/Number(r.scale_quantity))&&Number(r.amount)>=0&&(!r.site_review_required||r.site_reviews?.some(review=>review.line_id===q.lineId&&review.expires_on>=q.today&&Number(review.min_quantity)<=q.quantity&&Number(review.max_quantity)>=q.quantity)));
}

export function preliminaryCandidate(rows:Rate[],l:{id:string;code:string;uom:string;qty:number|string|null;carry?:string|null;carry_bidder_id?:string|null},q:{state:string;wageBasis:string;today:string;mwDc:number;mwAc:number}){
 if(l.carry==="ahc"||l.carry_bidder_id)return null;
 const bases=[{basis:"mwdc",quantity:q.mwDc},{basis:"mwac",quantity:q.mwAc},{basis:"site",quantity:1},{basis:"lf",quantity:l.uom.toUpperCase()==="LF"?Number(l.qty??0):0}];
 const matches=bases.flatMap(b=>{const stats=benchmark(rows,{...q,lineCode:l.code,lineId:l.id,...b});return stats&&stats.median>0?[{...b,stats}]:[]});
 if(matches.length!==1)return null;
 const m=matches[0];return {id:l.id,code:l.code,basis:m.basis,quantity:m.quantity,count:m.stats.count,sourceIds:matchingRates(rows,{...q,lineCode:l.code,lineId:l.id,quantity:m.quantity,basis:m.basis}).flatMap(r=>r.id?[r.id]:[]),amount:Math.round(m.stats.median*100)/100};
}

export function withRateSiteReviews<T extends Rate>(rates:T[],required:boolean,reviews:RateSiteApplicability[]){
 return rates.map(rate=>({...rate,site_review_required:required,site_reviews:reviews.filter(review=>review.rate_id===rate.id)}));
}

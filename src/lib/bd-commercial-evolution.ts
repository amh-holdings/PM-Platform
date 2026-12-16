import type {Json} from "./database.types";
export const COST_DRIVERS=["General conditions","Engineering","Civil","Equipment","Mechanical","Electrical","Commissioning","Insurance & bond","Taxes & wage adjustment","Escalation","Other allowances","Contingency","Overhead","Profit"] as const;
export type CommercialBasis={amounts:number[];mwDc:number|null;constructionWeeks:number|null};
function obj(v:Json|undefined):{[key:string]:Json|undefined}{return v&&typeof v==="object"&&!Array.isArray(v)?v:{}}
function finite(v:Json|undefined):number|null{if(typeof v!=="number"&&typeof v!=="string")return null;if(typeof v==="string"&&!v.trim())return null;const n=Number(v);return Number.isFinite(n)?n:null;}
export function frozenCommercialBasis(snapshot:Json|undefined,price:number):CommercialBasis|null{
 const s=obj(snapshot),r=obj(s.rollup),sections=obj(r.sections),sheet=obj(s.sheet),opp=obj(s.opportunity);
 const all=["A","B","C","D","E","F","G"].map(k=>finite(sections[k]));
 const others=["insurance","bond","salesTax","stateTax","prevailingWage","escalation","allowances","contingency","overhead","profit"].map(k=>finite(r[k]));
 if([...all,...others].some(n=>n===null)||!Number.isFinite(price))return null;
 const a=all as number[],o=others as number[];const amounts=[...a,o[0]+o[1],o[2]+o[3]+o[4],o[5],o[6],o[7],o[8],o[9]];
 if(Math.abs(amounts.reduce((x,y)=>x+y,0)-price)>0.011)return null;
 return {amounts,mwDc:finite(opp.size_mw_dc),constructionWeeks:finite(sheet.construction_weeks)};
}
export function commercialBridge(from:CommercialBasis,to:CommercialBasis){return COST_DRIVERS.map((name,i)=>({name,delta:to.amounts[i]-from.amounts[i]}))}

/** Partial working totals are never comparable to submitted offers. */
export function comparableWorkingPrice(r:{sell:number;missing:number;selfPending:number}|null|undefined):number|null{
 return r&&r.missing===0&&r.selfPending===0&&Number.isFinite(r.sell)&&r.sell>0?r.sell:null;
}

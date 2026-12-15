import type {Json} from "./database.types";
import {gcRowCost,type GcRow,type Schedule} from "./bid-sheet";
type Obj={ [key:string]:Json|undefined };
function obj(v:Json|undefined):Obj{return v&&typeof v==="object"&&!Array.isArray(v)?v:{};}
export type SellLine={code:string;label:string;cents:number};
export function ownerSellLines(snapshot:Json,price:number):SellLine[]|null{
 const s=obj(snapshot),r=obj(s.rollup),sheet=obj(s.sheet);
 if(!Array.isArray(s.prices)||!Array.isArray(s.lines)||!Array.isArray(s.gc)||!Number.isFinite(price)||price<=0)return null;
 const labels=new Map(s.lines.map(x=>[String(obj(x).code),String(obj(x).name??obj(x).code)]));
 const costs=new Map<string,{label:string;amount:number}>();
 function add(code:string,label:string,amount:number){if(!Number.isFinite(amount)||amount<0)throw Error("Invalid frozen cost.");if(amount===0)return;const v=costs.get(code);costs.set(code,{label:v?.label??label,amount:(v?.amount??0)+amount});}
 try{
 for(const x of s.gc){const g=obj(x);add(String(g.code),String(g.item),gcRowCost(g as unknown as GcRow,sheet as unknown as Schedule).cost);}
 for(const x of s.prices){const p=obj(x);add(String(p.code),labels.get(String(p.code))??String(p.code),Number(obj(p.price).amount??0));}
 const direct=Array.from(costs.values()).reduce((sum,x)=>sum+x.amount,0);
 if(!direct||Math.abs(direct-Number(r.direct))>0.02)return null;
 const insurance=Math.round(Number(r.insurance)*100),bond=Math.round(Number(r.bond)*100),total=Math.round(price*100),allocated=total-insurance-bond;
 if(!Number.isSafeInteger(total)||![insurance,bond,allocated].every(x=>Number.isSafeInteger(x)&&x>=0))return null;
 const rows=Array.from(costs.entries()).map(([code,v])=>{const exact=allocated*v.amount/direct;return {code,label:v.label,cents:Math.floor(exact),remainder:exact-Math.floor(exact)}});
 let left=allocated-rows.reduce((sum,x)=>sum+x.cents,0);
 if(left<0||left>rows.length)return null;
 for(const x of [...rows].sort((a,b)=>b.remainder-a.remainder)){if(left<=0)break;x.cents++;left--;}
 return [...rows.map(({code,label,cents})=>({code,label,cents})),...(insurance?[{code:"H-INS",label:"Insurance",cents:insurance}]:[]),...(bond?[{code:"H-BOND",label:"Bond",cents:bond}]:[])];
 }catch{return null;}
}

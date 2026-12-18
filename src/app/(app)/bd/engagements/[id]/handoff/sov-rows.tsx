"use client";
import {useRef,useState} from "react";
import {COST_TYPES} from "@/lib/preaward-financial";
const control="mt-1 block w-full rounded-md border bg-background p-2 text-sm";
export default function SovRows(){
 const next=useRef(2);
 const [rows,setRows]=useState([1]);
 return <div className="space-y-3">
 {rows.map((row,index)=><fieldset key={row} className="grid gap-3 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-4">
  <legend className="text-sm font-semibold">Scheduled line {index+1}</legend>
  <label className="text-sm">Scope label<input name="label" className={control} required maxLength={160}/></label>
  <label className="text-sm">Work month<input name="period" type="month" className={control} required/></label>
  <label className="text-sm">Owner billing ($)<input name="owner" type="number" min="0" step=".01" className={control} required/></label>
  <label className="text-sm">Forecast payout ($)<input name="cost" type="number" min="0" step=".01" className={control} required/></label>
  <label className="text-sm">Payout terms (days)<input name="cost_terms" type="number" min="0" max="365" className={control} required/></label>
  <label className="text-sm">Payout retainage (%)<input name="cost_retainage" type="number" min="0" max="100" step=".01" className={control} required/></label>
  <label className="text-sm">Payout type<select name="cost_kind" className={control}>{COST_TYPES.map(type=><option key={type} value={type}>{type.replaceAll("_"," ")}</option>)}</select></label>
  <label className="text-sm">Source URL<input name="line_source" type="url" className={control} required/></label>
  {rows.length>1&&<button type="button" className="text-sm underline text-left" onClick={()=>setRows(previous=>previous.filter(id=>id!==row))}>Remove line</button>}
 </fieldset>)}
 <button type="button" onClick={()=>setRows(previous=>[...previous,next.current++])} disabled={rows.length>=200} className="rounded border px-3 py-2 text-sm">Add scheduled line</button>
 </div>;
}

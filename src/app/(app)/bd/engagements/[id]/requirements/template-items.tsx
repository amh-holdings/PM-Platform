"use client";
import {useRef,useState} from "react";
import {UTILITY_REQUIREMENTS} from "@/lib/service-interconnection";
const control="mt-1 block w-full rounded border bg-background p-2 text-sm";
export default function TemplateItems(){
 const counter=useRef(2),[rows,setRows]=useState([1]);
 return <div className="space-y-3">
 {rows.map(row=><fieldset key={row} className="grid gap-2 rounded border p-3 sm:grid-cols-2 lg:grid-cols-4">
  <label className="text-sm">Requirement title<input name="title" required className={control}/></label>
  <label className="text-sm">Type<select name="item_kind" className={control}>{["checklist",...UTILITY_REQUIREMENTS].map(kind=><option key={kind} value={kind}>{kind.replaceAll("_"," ")}</option>)}</select></label>
  <label className="text-sm">Required<select name="required" className={control}><option value="yes">Yes</option><option value="no">No</option></select></label>
  <label className="text-sm">Study / condition responsible party<input name="party" className={control}/></label>
  {rows.length>1&&<button type="button" className="text-sm text-left underline" onClick={()=>setRows(previous=>previous.filter(id=>id!==row))}>Remove</button>}
 </fieldset>)}
 <button type="button" className="rounded border px-3 py-2 text-sm" disabled={rows.length>=50} onClick={()=>setRows(previous=>[...previous,counter.current++])}>Add requirement</button>
 </div>;
}

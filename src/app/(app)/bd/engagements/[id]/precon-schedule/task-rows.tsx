"use client";
import {useState} from "react";
import type {ScheduleSource} from "@/lib/precon-schedule";
const control="mt-1 block w-full rounded-md border bg-background p-2 text-sm";
export default function TaskRows({sources}:{sources:ScheduleSource[]}){
 const [rows,setRows]=useState([{id:1,source:""}]);
 const [next,setNext]=useState(2);
 function prepareFromSources(){
  const proposed=sources.slice(0,200).map((source,index)=>({id:next+index,source:source.key}));
  setRows(proposed);setNext(next+proposed.length);
 }
 return <div className="space-y-3">{sources.length>0&&<div className="rounded-lg border bg-muted/20 p-3 text-sm"><button type="button" className="rounded border bg-background px-3 py-2 font-medium" onClick={prepareFromSources}>Prepare schedule from available records</button><p className="mt-2 text-xs text-muted-foreground">Replace unsaved task rows with up to 200 retained source candidates. Review applicable phases, unknown durations, dependencies and crew availability before freezing.</p></div>}{rows.map(row=>{
  const source=sources.find(s=>s.key===row.source);
  return <fieldset key={row.id} className="grid gap-3 rounded border p-3 sm:grid-cols-2 lg:grid-cols-3"><legend className="font-medium text-sm">Task {row.id}</legend>
   <label>Record source<select name="source_key" className={control} value={row.source} onChange={event=>setRows(previous=>previous.map(item=>item.id===row.id?{...item,source:event.target.value}:item))}><option value="">Manual sourced procurement or other task</option>{sources.map(s=><option key={s.key} value={s.key}>{s.kind} · {s.label}</option>)}</select></label>
   <label>Task code<input name="code" className={control} defaultValue={row.id} required pattern="[0-9]+"/></label>
   <label>Task name<input key={source?.key??"manual"} name="label" className={control} defaultValue={source?.label??""} required/></label>
   <label>Phase<select key={"phase-"+(source?.key??"manual")} name="phase" className={control} defaultValue={source?.kind==="crew"?"construction":"precon"}><option value="precon">Preconstruction</option><option value="construction">Construction</option><option value="closeout">Closeout</option></select></label>
   <label>Workdays<input key={"duration-"+(source?.key??"manual")} name="duration" className={control} type="number" min="0" max="3650" defaultValue={source?.duration??""} readOnly={source?.duration!=null} required/></label>
   <label>Predecessors<input name="predecessors" className={control} placeholder="1, 2FS+2"/></label>
   <label>Estimate line code (for SOV)<input name="estimate_code" className={control}/></label>
   <label>Available crews (shared crew pool)<input name="crew_limit" type="number" min="1" className={control} required={Boolean(source?.crew_pool)} defaultValue={source?.crew_count??undefined}/></label>
   <label>Source URL<input key={"url-"+(source?.key??"manual")} name="source_url" type="url" className={control} defaultValue={source?.source_url??""} readOnly={Boolean(source)} required/></label>
   {source?.dependencies.length? <p className="text-sm text-muted-foreground">Prerequisites of the linked record must be included.</p>:null}
   {rows.length>1&&<button type="button" className="text-sm underline text-left" onClick={()=>setRows(previous=>previous.filter(item=>item.id!==row.id))}>Remove task</button>}
  </fieldset>;
 })}<button type="button" className="rounded border px-3 py-2 text-sm" onClick={()=>{setRows(previous=>[...previous,{id:next,source:""}]);setNext(next+1);}}>Add schedule task</button></div>;
}

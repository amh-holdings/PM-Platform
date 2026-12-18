"use client";
import {useRef,useState} from "react";
const control="mt-1 block w-full rounded border bg-background p-2 text-sm";
export default function ResourceFields(){
 const key=useRef(1),[roles,setRoles]=useState<number[]>([]),[equipment,setEquipment]=useState<number[]>([]);
 return <div className="space-y-3">
  <p className="text-sm text-muted-foreground">Add a structured resource breakdown to calculate the per-shift cost from role and equipment inputs. Existing aggregate rates remain valid when the breakdown is empty.</p>
  {roles.map(id=><fieldset key={id} className="grid gap-2 rounded border p-3 sm:grid-cols-2 lg:grid-cols-4">
   <legend className="font-semibold text-sm">Labor role</legend>
   {[
    ["role","Role","text",undefined],["classification","Labor classification","text",undefined],["workers","Workers","number","1"],
    ["role_rate","Burdened hourly rate ($)","number",".01"],["regular_hours","Regular shift hours","number",".01"],
    ["role_overtime","Overtime shift hours","number",".01"],["multiplier","Overtime multiplier","number",".01"],
   ].map(([name,label,type,step])=><label key={name} className="text-sm">{label}<input name={name} type={type} step={step} required className={control}/></label>)}
   <button type="button" className="text-sm underline text-left" onClick={()=>setRoles(previous=>previous.filter(row=>row!==id))}>Remove role</button>
  </fieldset>)}
  <button type="button" className="rounded border px-3 py-2 text-sm" disabled={roles.length>=30} onClick={()=>setRoles(previous=>[...previous,key.current++])}>Add labor role</button>
  {equipment.map(id=><fieldset key={id} className="grid gap-2 rounded border p-3 sm:grid-cols-2 lg:grid-cols-4">
   <legend className="font-semibold text-sm">Equipment</legend>
   <label className="text-sm">Equipment name<input name="equipment_name" className={control} required/></label>
   <label className="text-sm">Units<input name="equipment_units" type="number" min="1" className={control} required/></label>
   <label className="text-sm">Rate ($)<input name="equipment_rate" type="number" min="0" step=".01" className={control} required/></label>
   <label className="text-sm">Rate basis<select name="equipment_basis" className={control}><option value="shift">Per shift</option><option value="hour">Per hour</option></select></label>
   <button type="button" className="text-sm underline text-left" onClick={()=>setEquipment(previous=>previous.filter(row=>row!==id))}>Remove equipment</button>
  </fieldset>)}
  <button type="button" className="ml-2 rounded border px-3 py-2 text-sm" disabled={equipment.length>=30} onClick={()=>setEquipment(previous=>[...previous,key.current++])}>Add equipment</button>
 </div>;
}

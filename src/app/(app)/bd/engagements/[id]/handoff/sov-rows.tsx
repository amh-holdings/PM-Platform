"use client";
import {useRef,useState} from "react";
import {scheduleOwnerAllocation,type PreconSchedule} from "@/lib/precon-schedule";
import {COST_TYPES} from "@/lib/preaward-financial";
import type {SellLine} from "@/lib/owner-sell-allocation";
const control="mt-1 block w-full rounded-md border bg-background p-2 text-sm";
type ProposalOption={id:string;label:string;price:number;lines:SellLine[]};
type ContractOption=ProposalOption & {terms:number|null;retainage:number|null;source:string};
type DraftRow={id:number;label:string;owner:string;month:string};
export default function SovRows({proposals,contract,schedules}:{proposals:ProposalOption[];contract:ContractOption|null;schedules:PreconSchedule[]}){
 const next=useRef(2);
 const [rows,setRows]=useState<DraftRow[]>([{id:1,label:"",owner:"",month:""}]);
 const [proposalId,setProposalId]=useState(""),[ownerBudget,setOwnerBudget]=useState(""),[scheduleId,setScheduleId]=useState("");
 const [contractSelected,setContractSelected]=useState(false),[terms,setTerms]=useState(""),[retainage,setRetainage]=useState("");
 function selectProposal(id:string,selectedSchedule=scheduleId){
  const useContract=Boolean(contract&&id===contract.id);
  setContractSelected(useContract);
  setProposalId(useContract?"":id);
  const proposal=useContract?contract:proposals.find(p=>p.id===id);
  if(useContract&&contract){setTerms(contract.terms===null?"":String(contract.terms));setRetainage(contract.retainage===null?"":String(contract.retainage));}
  if(proposal){
   setOwnerBudget(proposal.price.toFixed(2));
   const schedule=schedules.find(item=>item.id===selectedSchedule);
   const allocation=schedule?scheduleOwnerAllocation(proposal.lines,schedule):proposal.lines.map(line=>({...line,month:""}));
   setRows(allocation.map(line=>({id:next.current++,label:(line.code+" "+line.label).slice(0,160),owner:(line.cents/100).toFixed(2),month:line.month})));
  }else{
   setOwnerBudget("");
   setRows([{id:next.current++,label:"",owner:"",month:""}]);
  }
 }
 return <div className="space-y-3">
 {!!schedules.length&&<label className="text-sm block">Reviewed integrated schedule<select name="schedule_version_id" className={control} value={scheduleId} onChange={event=>{setScheduleId(event.target.value);if(contractSelected&&contract)selectProposal(contract.id,event.target.value);else if(proposalId)selectProposal(proposalId,event.target.value);}}><option value="">Manual schedule basis</option>{schedules.map(schedule=><option key={schedule.id} value={schedule.id}>{schedule.revision}</option>)}</select></label>}
 {!!proposals.length&&<label className="text-sm block">Approved owner proposal<select name="proposal_id" className={control} value={proposalId} onChange={event=>selectProposal(event.target.value)}>
   <option value="">Manual owner cost plan / draft</option>{proposals.map(proposal=><option key={proposal.id} value={proposal.id}>{proposal.label} · {proposal.price.toLocaleString("en-US",{style:"currency",currency:"USD"})}</option>)}
 </select></label>}
 {contract&&<button type="button" className="rounded border px-3 py-2 text-sm" onClick={()=>selectProposal(contract.id)}>Use reviewed contract SOV ({contract.label})</button>}
 {contractSelected&&contract&&<p className="text-sm text-muted-foreground">Owner values from retained contract revision {contract.label}. <a className="underline" href={contract.source}>Source evidence</a>. Review all timing and payouts. Approved proposal evidence is separately required for EPC handoff.</p>}
 <div className="grid gap-3 sm:grid-cols-2"><label className="text-sm">Owner payment terms (days)<input name="owner_terms" type="number" min="0" max="365" required className={control} value={terms} onChange={event=>setTerms(event.target.value)}/></label><label className="text-sm">Owner retainage (%)<input name="owner_retainage" type="number" min="0" max="100" step=".01" required className={control} value={retainage} onChange={event=>setRetainage(event.target.value)}/></label></div>
 <label className="text-sm">Owner construction budget ($)<input name="owner_budget" type="number" min="0" step=".01" required className={control} value={ownerBudget} onChange={event=>setOwnerBudget(event.target.value)} readOnly={Boolean(proposalId)||contractSelected}/></label>
 {proposalId&&<p className="text-sm text-muted-foreground">Owner values are allocated to cents from the retained proposal. Enter timing and payout assumptions for every scheduled line.</p>}
 {rows.map((row,index)=><fieldset key={row.id} className="grid gap-3 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-4">
  <legend className="text-sm font-semibold">Scheduled line {index+1}</legend>
  <label className="text-sm">Scope label<input name="label" className={control} required maxLength={160} defaultValue={row.label}/></label>
  <label className="text-sm">Work month<input name="period" type="month" className={control} defaultValue={row.month} required/></label>
  <label className="text-sm">Owner billing type<select name="billing_kind" className={control}><option value="progress">Progress billing</option><option value="deposit">Deposit credited against SOV</option></select></label>
  <label className="text-sm">Owner billing ($)<input name="owner" type="number" min="0" step=".01" className={control} defaultValue={row.owner} required/></label>
  <label className="text-sm">Forecast payout ($)<input name="cost" type="number" min="0" step=".01" className={control} required/></label>
  <label className="text-sm">Payout terms (days)<input name="cost_terms" type="number" min="0" max="365" className={control} required/></label>
  <label className="text-sm">Payout retainage (%)<input name="cost_retainage" type="number" min="0" max="100" step=".01" className={control} required/></label>
  <label className="text-sm">Payout type<select name="cost_kind" className={control}>{COST_TYPES.map(type=><option key={type} value={type}>{type.replaceAll("_"," ")}</option>)}</select></label>
  <label className="text-sm">Source URL<input name="line_source" type="url" className={control} required/></label>
  {rows.length>1&&<button type="button" className="text-sm underline text-left" onClick={()=>setRows(previous=>previous.filter(item=>item.id!==row.id))}>Remove line</button>}
 </fieldset>)}
 <button type="button" onClick={()=>setRows(previous=>[...previous,{id:next.current++,label:"",owner:"",month:""}])} disabled={rows.length>=200} className="rounded border px-3 py-2 text-sm">Add scheduled line</button>
 </div>;
}

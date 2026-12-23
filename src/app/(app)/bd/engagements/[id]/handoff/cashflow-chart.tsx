"use client";

import {useState} from "react";
import {formatCurrency} from "@/lib/format";
import type {preawardCashflow} from "@/lib/preaward-financial";

export default function CashflowChart({rows}:{rows:ReturnType<typeof preawardCashflow>["rows"]}) {
  const [view,setView]=useState<"planned"|"effective">("planned");
  const [selected,setSelected]=useState(0);
  if (!rows.length)return null;
  const values=rows.map(row=>({month:row.month,owner:view==="planned"?row.owner:row.actualOwner+row.remainingOwner,cost:view==="planned"?row.cost:row.actualCost+row.remainingCost,balance:view==="planned"?row.balance:row.effectiveBalance}));
  const max=Math.max(1,...values.flatMap(row=>[row.owner,row.cost]));
  const current=values[Math.min(selected,values.length-1)];
  const dollars=(cents:number)=>formatCurrency(cents/100);
  return <div className="mt-4 rounded-lg border bg-card p-3"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-sm">Monthly cash flow</h3><div className="flex rounded border p-0.5 text-xs">{(["planned","effective"] as const).map(mode=><button key={mode} type="button" aria-pressed={mode===view} onClick={()=>setView(mode)} className={`rounded px-3 py-1.5 ${mode===view?"bg-muted font-semibold":"text-muted-foreground"}`}>{mode==="planned"?"Planned":"Actual + remaining"}</button>)}</div></div><div className="mt-3 overflow-auto"><div className="flex h-40 min-w-full items-end gap-1" style={{minWidth:Math.max(260,values.length*32)}}>{values.map((row,index)=><button key={row.month} type="button" onClick={()=>setSelected(index)} aria-label={`${row.month.slice(0,7)} receipts ${dollars(row.owner)}, payouts ${dollars(row.cost)}`} aria-pressed={index===selected} className={`flex h-full min-w-[28px] flex-1 flex-col items-center justify-end gap-1 rounded ${index===selected?"bg-muted/50":""}`}><div className="flex h-full w-full items-end justify-center gap-0.5"><span className="w-2/5 rounded-t bg-emerald-600" style={{height:`${row.owner/max*100}%`}}/><span className="w-2/5 rounded-t bg-blue-600" style={{height:`${row.cost/max*100}%`}}/></div><span className="pb-1 text-[10px] text-muted-foreground">{row.month.slice(5,7)}</span></button>)}</div></div><div className="mt-2 flex flex-wrap gap-3 text-xs text-muted-foreground"><span>● Receipts (green)</span><span>● Payouts (blue)</span></div><dl className="mt-3 grid grid-cols-2 gap-3 rounded bg-muted/40 p-3 text-xs sm:grid-cols-4"><div><dt>Selected month</dt><dd className="mt-1 font-semibold">{current.month.slice(0,7)}</dd></div><div><dt>Receipts</dt><dd className="mt-1 font-semibold">{dollars(current.owner)}</dd></div><div><dt>Payouts</dt><dd className="mt-1 font-semibold">{dollars(current.cost)}</dd></div><div><dt>Running balance</dt><dd className={`mt-1 font-semibold ${current.balance<0?"text-destructive":""}`}>{dollars(current.balance)}</dd></div></dl></div>;
}

"use client";

import {useState} from "react";

export function RegisterTable({columns,rows,empty}:{columns:string[];rows:{id:string;cells:string[];status:string;href?:string}[];empty:string}){
  const [search,setSearch]=useState("");
  const [status,setStatus]=useState("");
  const filtered=rows.filter(row=>(!status||row.status===status)&&row.cells.join(" ").toLowerCase().includes(search.toLowerCase()));
  return <div className="rounded-xl border bg-card overflow-hidden"><div className="flex flex-wrap gap-2 p-3 border-b"><input aria-label="Search register" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Search records" className="min-w-0 grow rounded border bg-background px-3 py-2 text-sm"/><select aria-label="Filter by status" value={status} onChange={event=>setStatus(event.target.value)} className="rounded border bg-background px-2 py-2 text-sm"><option value="">All statuses</option>{Array.from(new Set(rows.map(row=>row.status))).sort().map(option=><option key={option}>{option}</option>)}</select></div><div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead className="bg-muted/40 text-xs text-muted-foreground"><tr>{columns.map(column=><th key={column} className="p-3 font-medium whitespace-nowrap">{column}</th>)}</tr></thead><tbody className="divide-y">{filtered.map(row=><tr key={row.id} className="hover:bg-muted/20">{row.cells.map((cell,index)=><td key={index} className="p-3 align-top">{index===0&&row.href?<a className="font-medium underline" href={row.href}>{cell}</a>:cell}</td>)}</tr>)}</tbody></table></div>{!filtered.length&&<p className="p-5 text-sm text-muted-foreground">{rows.length?"No records match the filters.":empty}</p>}<p className="border-t px-3 py-2 text-xs text-muted-foreground">{filtered.length} of {rows.length} records</p></div>;
}

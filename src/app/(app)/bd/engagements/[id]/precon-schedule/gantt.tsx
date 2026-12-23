import type { ScheduleResultRow } from "@/lib/precon-schedule";

export default function Gantt({rows}: {rows: ScheduleResultRow[]}) {
  if (!rows.length) return null;
  const day = 86400000;
  const first = Math.min(...rows.map(row=>Date.parse(row.start)));
  const last = Math.max(...rows.map(row=>Date.parse(row.finish)));
  const range = Math.max(day,last-first+day);
  const markers = Array.from({length: 5}, (_,index)=>new Date(first+range*index/4-day*(index===4?1:0)).toISOString().slice(0,10));
  return <div className="overflow-x-auto rounded-lg border bg-card" aria-label="Reviewed schedule timeline"><div className="min-w-[560px] p-3"><div className="grid grid-cols-[190px_1fr] items-end gap-3 border-b pb-2 text-xs text-muted-foreground"><span>Activity</span><div className="flex justify-between">{markers.map((marker,index)=><span key={index}>{marker.slice(5)}</span>)}</div></div>{rows.map(row=>{
    const left=(Date.parse(row.start)-first)/range*100,width=(Date.parse(row.finish)-Date.parse(row.start)+day)/range*100;
    return <div key={row.code} className="grid grid-cols-[190px_1fr] items-center gap-3 border-b last:border-0 py-2 text-xs"><span className="truncate" title={row.label}>{row.code} · {row.label}</span><div className="relative h-5 rounded bg-muted"><div title={`${row.label}: ${row.start} through ${row.finish}; ${row.float} days float`} className={`absolute inset-y-1 rounded ${row.critical?"bg-red-600":"bg-blue-600"}`} style={{left:`${left}%`,width:`${Math.max(width,.5)}%`}}/></div></div>;
  })}<p className="mt-3 text-xs text-muted-foreground"><span className="mr-1 inline-block h-2 w-2 rounded bg-red-600"/> Critical activity <span className="ml-3 mr-1 inline-block h-2 w-2 rounded bg-blue-600"/> Other activity</p></div></div>;
}

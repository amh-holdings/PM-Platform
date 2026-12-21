import type {ScheduleResultRow} from "@/lib/precon-schedule";
const day=86400000;
export function ScheduleTimeline({rows}:{rows:ScheduleResultRow[]}){
  if(!rows.length)return null;
  const start=Math.min(...rows.map(r=>Date.parse(r.start))),end=Math.max(...rows.map(r=>Date.parse(r.finish)));
  const duration=Math.max(day,end-start+day);
  return <section className="rounded-xl border bg-card p-3" aria-label="Integrated schedule timeline"><div className="flex justify-between gap-3 text-xs text-muted-foreground"><span>{new Date(start).toISOString().slice(0,10)}</span><span><span className="inline-block h-2 w-2 rounded-full bg-red-600"/> Critical · <span className="inline-block h-2 w-2 rounded-full bg-blue-600"/> Other</span><span>{new Date(end).toISOString().slice(0,10)}</span></div><div className="mt-3 space-y-2">{rows.map(r=><div className="grid grid-cols-[minmax(100px,1fr)_2fr] gap-2 items-center text-xs" key={r.code}><span className="truncate" title={r.label}>{r.label}</span><div className="relative h-5 bg-muted rounded-sm"><div className={"absolute h-5 rounded-sm "+(r.critical?"bg-red-500":"bg-blue-500")} style={{left:(Date.parse(r.start)-start)/duration*100+"%",width:(Date.parse(r.finish)-Date.parse(r.start)+day)/duration*100+"%"}} title={r.label+" "+r.start+" – "+r.finish+" · Float "+r.float+" days"}/></div></div>)}</div></section>;
}

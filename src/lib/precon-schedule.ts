import {computeCpm,parsePredecessors} from "./schedule-cpm";
import {makeCalendar,durationInWorkingDays,isWorkingDay,type WorkWeek} from "./schedule-calendar";
export type ScheduleSource={key:string;label:string;kind:"scope"|"permit"|"drawing"|"crew"|"quote"|"procurement";duration:number|null;start_on:string|null;due_on:string|null;source_url:string;dependencies:string[];crew_pool:string|null;crew_count:number|null;fingerprint:string};
export type ScheduleTask={code:string;label:string;phase:"precon"|"construction"|"closeout";source_key:string|null;source_url:string;duration:number;predecessors:string;estimate_code:string;crew_limit:number|null};
export type ScheduleResultRow={code:string;label:string;phase:ScheduleTask["phase"];source_key:string|null;estimate_code:string;start:string;finish:string;duration:number;float:number;critical:boolean;due_on?:string|null;due_variance_days?:number|null};
export type PreconSchedule={id:string;engagement_id:string;revision:string;start_on:string;work_week:WorkWeek;nonworking_dates:string[];recovery_dates:string[];tasks:ScheduleTask[];source_snapshot:ScheduleSource[];forecast:ScheduleResultRow[];weeks:{precon:number;construction:number;closeout:number};review_url:string;created_at:string;created_by:string};
export function calculatePreconSchedule(tasks:ScheduleTask[],sources:ScheduleSource[],start:string,workWeek:WorkWeek,nonworking:string[],recovery:string[]){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||!Number.isFinite(Date.parse(start))||![5,6].includes(workWeek)||tasks.length<1||tasks.length>200||nonworking.some(date=>recovery.includes(date)))throw Error("Review schedule dates, calendar and task count.");
 const calendar=makeCalendar(workWeek,[...nonworking.map(exception_date=>({exception_date,kind:"nonworking" as const})),...recovery.map(exception_date=>({exception_date,kind:"working" as const}))]);
 const codes=new Set(tasks.map(t=>t.code));if(codes.size!==tasks.length||tasks.some(t=>!/^\d+$/.test(t.code)||!t.label.trim()||!Number.isInteger(t.duration)||t.duration<0||t.duration>3650||!/^https?:\/\/[^\s]+$/.test(t.source_url)||!["precon","construction","closeout"].includes(t.phase)))throw Error("Use unique numeric task codes, durations, phase and valid evidence.");
 const bySource=new Map(sources.map(s=>[s.key,s]));
 const selected=new Map(tasks.filter(t=>t.source_key).map(t=>[t.source_key!,t.code]));
 if(selected.size!==tasks.filter(t=>t.source_key).length)throw Error("Choose each source only once in a schedule revision.");
 const normalized=tasks.map(task=>{
  const source=task.source_key?bySource.get(task.source_key):null;
  if(task.source_key&&!source)throw Error("Schedule source unavailable or no longer applicable.");
  const links=parsePredecessors(task.predecessors);
  if(task.predecessors.trim()&&links.length!==task.predecessors.split(/[,;]/).filter(x=>x.trim()).length)throw Error("Use valid dependency codes and relationship syntax.");
  if(links.some(link=>!codes.has(link.pred)||link.pred===task.code))throw Error("Every dependency must refer to another scheduled task.");
  for(const prior of source?.dependencies??[]){const code=selected.get(prior);if(!code)throw Error("Include all linked source prerequisites in the schedule.");if(!links.some(link=>link.pred===code))links.push({pred:code,type:"FS",lag:0});}
  let duration=source?.duration??task.duration;
  // Authority review duration is calendar-day based. A scheduled working-day
  // equivalent uses the retained authority start and review period.
  if(source?.kind==="permit"&&source.duration!==null){const since=source.start_on??start;const finish=new Date(Date.parse(since)+source.duration*86400000).toISOString().slice(0,10);duration=source.duration===0?0:durationInWorkingDays(since,finish,calendar);}
  const earliest=source?.start_on&&source.start_on>start?source.start_on:start;
  return {...task,duration,source,predecessors:links.map(link=>link.pred+link.type+(link.lag?(link.lag>0?"+":"")+link.lag:"")).join(","),earliest};
 });
 const cpm=computeCpm(normalized.map(t=>({wbs_code:t.code,task_name:t.label,start_date:t.earliest,end_date:null,duration_days:t.duration,predecessors:t.predecessors,pct_complete:0,status:null,is_milestone:t.duration===0})),{calendar,dataDate:start});
 if(cpm.cycle||cpm.unscheduled.length||cpm.byWbs.size!==tasks.length||cpm.constraintViolations.length)throw Error("Schedule has cyclic, unscheduled or conflicting activities.");
 const forecast=normalized.map(task=>{const result=cpm.byWbs.get(task.code)!;return {code:task.code,label:task.label,phase:task.phase,source_key:task.source_key,estimate_code:task.estimate_code,start:result.es,finish:result.ef,duration:task.duration,float:result.totalFloat,critical:result.critical,due_on:task.source?.due_on??null,due_variance_days:task.source?.due_on?Math.round((Date.parse(result.ef)-Date.parse(task.source.due_on))/86400000):null};});
 // Every shared crew pool has an explicit available crew count supported by the review basis.
 for(const task of normalized.filter(t=>t.source?.crew_pool)){
  if(!Number.isInteger(task.crew_limit)||Number(task.crew_limit)<Number(task.source?.crew_count))throw Error("Record available parallel crews for each crew pool.");
  const pool=normalized.filter(t=>t.source?.crew_pool===task.source?.crew_pool);
  if(pool.some(t=>t.crew_limit!==task.crew_limit))throw Error("Use one available crew count per shared pool.");
  const row=forecast.find(f=>f.code===task.code)!;
  const concurrent=pool.filter(t=>{const f=forecast.find(row=>row.code===t.code)!;return f.start<=row.start&&f.finish>=row.start;}).reduce((sum,t)=>sum+Number(t.source?.crew_count),0);
  if(concurrent>Number(task.crew_limit))throw Error("Shared crew demand exceeds available crews. Sequence the overlapping activities or document more available crews.");
 }
 const weeks=Object.fromEntries((["precon","construction","closeout"] as const).map(phase=>{const rows=forecast.filter(r=>r.phase===phase&&r.duration>0);return [phase,rows.length?Math.round(durationInWorkingDays(rows.map(r=>r.start).sort()[0],rows.map(r=>r.finish).sort().at(-1)!,calendar)/workWeek*100)/100:0];})) as PreconSchedule["weeks"];
 return {forecast,weeks,tasks:normalized.map(task=>({code:task.code,label:task.label,phase:task.phase,source_key:task.source_key,source_url:task.source_url,duration:task.duration,predecessors:task.predecessors,estimate_code:task.estimate_code,crew_limit:task.crew_limit})),source_snapshot:sources.filter(source=>selected.has(source.key))};
}

/** Split approved owner line value by mapped task workdays; remainder cents go to the largest fractions. */
export function scheduleOwnerAllocation(lines:import("./owner-sell-allocation").SellLine[],schedule:PreconSchedule){
 return lines.flatMap(line=>{
  const tasks=schedule.forecast.filter(task=>task.estimate_code===line.code);
  if(!tasks.length)return [{code:line.code,label:line.label,cents:line.cents,month:""}];
  const calendar=makeCalendar(schedule.work_week,[...schedule.nonworking_dates.map(exception_date=>({exception_date,kind:"nonworking" as const})),...schedule.recovery_dates.map(exception_date=>({exception_date,kind:"working" as const}))]);
  const months=new Map<string,number>();
  for(const task of tasks){
   if(task.duration===0){const month=task.finish.slice(0,7);months.set(month,(months.get(month)??0)+1);continue;}
   for(let day=Date.parse(task.start);day<=Date.parse(task.finish);day+=86400000){const date=new Date(day).toISOString().slice(0,10);if(isWorkingDay(date,calendar)){const month=date.slice(0,7);months.set(month,(months.get(month)??0)+1);}}
  }
  const total=Array.from(months.values()).reduce((sum,n)=>sum+n,0);if(!total)return [{code:line.code,label:line.label,cents:line.cents,month:""}];
  const rows=Array.from(months.entries()).sort((a,b)=>a[0].localeCompare(b[0])).map(([month,count])=>{const numerator=BigInt(line.cents)*BigInt(count);return {code:line.code,label:line.label,month,cents:Number(numerator/BigInt(total)),remainder:Number(numerator%BigInt(total))};});
  let left=line.cents-rows.reduce((sum,row)=>sum+row.cents,0);
  for(const row of [...rows].sort((a,b)=>b.remainder-a.remainder)){if(left===0)break;row.cents++;left--;}
  return rows.map(row=>({code:row.code,label:row.label,cents:row.cents,month:row.month}));
 });
}

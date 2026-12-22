import {FeasibilityContext} from "../../../_components/feasibility-context";
import Link from "next/link";
import {notFound} from "next/navigation";
import {bdClient} from "@/lib/bd-db";
import {guardCapability} from "@/lib/roles-server";
import {createClient} from "@/lib/supabase/server";
import {ActionForm} from "../../../_components/action-form";
import {Card,Empty} from "../../../_components/fields";
import {savePreconSchedule,applyScheduleGc} from "./actions";
import TaskRows from "./task-rows";
import Gantt from "./gantt";
const control="mt-1 block w-full rounded-md border bg-background p-2 text-sm";
export default async function PreconSchedulePage({params}:{params:{id:string}}){
 await guardCapability("transferBdToProject");
 const db=bdClient(createClient()),[engagement,sources,versions]=await Promise.all([
  db.from("service_engagements").select("id").eq("id",params.id).maybeSingle(),db.rpc("precon_schedule_sources",{p_engagement:params.id}),db.from("precon_schedule_versions").select("*").eq("engagement_id",params.id).order("created_at",{ascending:false})]);
 if(!engagement.data)notFound();if(sources.error||versions.error)return <Card><Empty>Schedule sources unavailable.</Empty></Card>;
 return <main className="space-y-5"><Link className="text-sm underline" href={`/bd/engagements/${params.id}`}>Engagement dashboard</Link><h1 className="text-2xl font-semibold">Integrated pre-award schedule</h1>
  <p className="text-sm text-muted-foreground">Review dependencies, personnel and crew limits, authority forecasts and long-lead assumptions. Freeze a planning scenario before applying phase durations to estimate general conditions.</p>
  <FeasibilityContext engagementId={params.id}/>
  <Card title="Reviewed schedule revisions">{!versions.data.length?<Empty>No reviewed schedule revision.</Empty>:versions.data.map(version=>{const stale=version.source_snapshot.some(s=>!sources.data.some(current=>current.key===s.key&&current.fingerprint===s.fingerprint));return <article key={version.id} className="rounded border p-3 space-y-3"><h2 className="font-semibold">{version.revision} · {stale?"Sources changed — review required":"Reviewed"}</h2><p className="text-sm">Preconstruction {version.weeks.precon} weeks · Construction {version.weeks.construction} weeks · Closeout {version.weeks.closeout} weeks</p>
  <Gantt rows={version.forecast}/>
  <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left">{["Task","Phase","Start","Finish","Days","Float","Critical","Required finish","Late days","Estimate code"].map(label=><th key={label} className="p-2">{label}</th>)}</tr></thead><tbody>{version.forecast.map(row=><tr key={row.code} className="border-b"><td className="p-2">{row.code} · {row.label}</td><td>{row.phase}</td><td>{row.start}</td><td>{row.finish}</td><td>{row.duration}</td><td>{row.float}</td><td>{row.critical?"Yes":"No"}</td><td>{row.due_on??"Unknown"}</td><td className={Number(row.due_variance_days)>0?"font-semibold text-destructive":""}>{row.due_variance_days==null?"—":Math.max(0,row.due_variance_days)}</td><td>{row.estimate_code||"Unmapped"}</td></tr>)}</tbody></table></div>
  <a href={version.review_url} className="text-sm underline">Schedule review evidence</a>{!stale&&<ActionForm action={applyScheduleGc.bind(null,params.id,version.id)} submitLabel="Apply reviewed GC phase durations"><label className="text-sm flex gap-2"><input type="checkbox" name="confirm" required/> Confirm replacing the estimate’s phase durations from this reviewed schedule.</label></ActionForm>}</article>;})}</Card>
  <Card title="Build schedule revision"><ActionForm action={savePreconSchedule.bind(null,params.id)} submitLabel="Calculate and freeze schedule"><div className="grid gap-3 sm:grid-cols-3"><label>Revision<input name="revision" className={control} required/></label><label>Earliest start<input name="start_on" type="date" className={control} required/></label><label>Work week<select name="work_week" className={control}><option value="5">5 days</option><option value="6">6 days</option></select></label><label>Nonworking dates<input name="nonworking_dates" className={control} placeholder="YYYY-MM-DD, …"/></label><label>Recovery dates<input name="recovery_dates" className={control} placeholder="YYYY-MM-DD, …"/></label><label>Review evidence URL<input name="review_url" type="url" className={control} required/></label></div><TaskRows sources={sources.data}/></ActionForm></Card>
 </main>;
}

import Link from "next/link";
import {notFound} from "next/navigation";
import {createClient} from "@/lib/supabase/server";
import {bdClient} from "@/lib/bd-db";
import {bidSheetClient,loadBidSheet} from "@/lib/bid-sheet-db";
import {SchedulePlanner} from "./planner";
import {PermitPlanner} from "./permit-planner";
import {readDbRole} from "@/lib/roles-server";
import {todayIso} from "@/lib/bd";
import {formatDate} from "@/lib/format";
export default async function SchedulePage({params}:{params:{id:string}}){
 const supabase=createClient(),db=bdClient(supabase),base="/bd/opportunities/"+params.id;
 const [o,s,r]=await Promise.all([db.from("bd_opportunities").select("id,name,state,county").eq("id",params.id).maybeSingle(),loadBidSheet(bidSheetClient(supabase),params.id),db.from("bd_precon_records").select("*").eq("opportunity_id",params.id).eq("kind","milestone").order("due_date")]);
 if(!o.data)notFound();
 const role=await readDbRole();
 const plans=role==="phil"?await db.from("bd_permit_plan_revisions").select("*").eq("opportunity_id",params.id).order("created_at",{ascending:false}).order("id",{ascending:false}).limit(20):null;
 return <div className="space-y-5"><header><h1 className="text-2xl font-semibold">Schedule</h1><p className="mt-1 text-sm text-muted-foreground">Level 1 construction planning and jurisdiction-specific permitting for {o.data.county??"county not set"}, {o.data.state??"state not set"}.</p></header><SchedulePlanner opportunityId={params.id} sheet={s.sheet?{id:s.sheet.id,precon:Number(s.sheet.precon_weeks),construction:Number(s.sheet.construction_weeks),closeout:Number(s.sheet.closeout_weeks)}:null}/>
 {plans&&(plans.error?<p role="alert" className="text-sm text-destructive">Reviewed permit plan unavailable. Verify migration 0119 and access.</p>:<PermitPlanner opportunityId={params.id} revisions={plans.data??[]} today={todayIso()}/>)}
 <section className="rounded-xl border bg-card p-4"><div className="flex flex-wrap justify-between gap-2"><div><h2 className="font-semibold">Detailed permitting & owner milestones</h2><p className="text-sm text-muted-foreground">Record each jurisdiction requirement, dependency, review period and verified source. Research externally for now; no live AI research.</p></div><Link className="text-sm font-medium text-blue-600 underline" href={base+"/registers?kind=milestone"}>Manage milestones</Link></div>{r.error?<p role="alert">Milestone records unavailable.</p>:<div className="mt-3 divide-y">{(r.data??[]).map(x=><div key={x.id} className="grid gap-2 py-3 text-sm sm:grid-cols-[1fr_auto_auto]"><div><div className="font-medium">{x.title}</div><p className="whitespace-pre-wrap text-xs text-muted-foreground">{x.notes}</p>{x.source_url&&<a className="text-xs underline" href={x.source_url} target="_blank" rel="noreferrer">Source</a>}</div><span>{x.due_date?formatDate(x.due_date):"No date"}</span><span>{x.status.replaceAll("_"," ")}</span></div>)}{!r.data?.length&&<p className="py-3 text-sm text-muted-foreground">No verified permit or owner milestones recorded.</p>}</div>}</section></div>;
}

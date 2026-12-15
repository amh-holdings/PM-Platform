import { loadPipeline } from "@/lib/bd-load";
import { createClient } from "@/lib/supabase/server";
import { bdClient } from "@/lib/bd-db";
import { todayIso } from "@/lib/bd";
import { phaseLabel } from "@/lib/preconstruction";
import { formatDate } from "@/lib/format";
import { Card, Empty, TextLink, tdClass, thClass } from "../_components/fields";
export default async function WorkPage({searchParams}:{searchParams:{who?:string}}){
  const data=await loadPipeline(),db=bdClient(createClient());
  const result=await db.from("bd_precon_tasks").select("*").neq("status","done").order("due_date");
  const mine=searchParams.who==="mine",today=todayIso();
  const rows=(result.data??[]).filter(t=>!mine || (!!data.me&&t.owner_id===data.me));
  const opps=new Map(data.opps.map(o=>[o.id,o]));
  return <div className="space-y-6"><div><h1 className="text-2xl font-semibold">Preconstruction work queue</h1><p className="text-sm text-muted-foreground">Open and blocked deliverables by deadline.</p><p className="mt-3 flex gap-4 text-sm"><TextLink href="/bd">Client follow-ups</TextLink><TextLink href="/bd/work?who=mine">Mine</TextLink><TextLink href="/bd/work">Everyone</TextLink></p></div>
  {mine&&!data.me&&<p className="text-sm text-muted-foreground">Your email is not linked to a BD owner. Settings can link it.</p>}
  <Card title={`${rows.length} open deliverables`}>{result.error?<Empty>Task records unavailable. Check migration 0107 and access.</Empty>:!rows.length?<Empty>No open deliverables in this view.</Empty>:<div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b">{["Deliverable","Opportunity","Phase","Owner","Due","Status"].map(h=><th key={h} className={thClass}>{h}</th>)}</tr></thead><tbody>{rows.map(t=><tr key={t.id} className="border-b last:border-0"><td className={tdClass}><TextLink href={`/bd/opportunities/${t.opportunity_id}/work`}>{t.title}</TextLink></td><td className={tdClass}><TextLink href={`/bd/opportunities/${t.opportunity_id}`}>{opps.get(t.opportunity_id)?.name??"Opportunity"}</TextLink></td><td className={tdClass}>{phaseLabel(t.phase)}</td><td className={tdClass}>{t.owner_id?data.ownerName.get(t.owner_id)??"Unassigned":"Unassigned"}</td><td className={tdClass}><span className={t.due_date<today?"text-destructive":undefined}>{formatDate(t.due_date)}</span></td><td className={tdClass}>{t.status}</td></tr>)}</tbody></table></div>}</Card></div>;
}

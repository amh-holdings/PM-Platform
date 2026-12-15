import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { bdClient, loadBdOwners } from "@/lib/bd-db";
import { PRECON_PHASES, phaseLabel } from "@/lib/preconstruction";
import { todayIso } from "@/lib/bd";
import { formatDate } from "@/lib/format";
import { ActionForm } from "../../../_components/action-form";
import { Card, Empty, Field, Select, TextArea, TextLink } from "../../../_components/fields";
import { Input } from "@/components/ui/input";
import { addPreconTask, updatePreconTask, assignPortfolio } from "../../../precon-actions";

export default async function OpportunityWorkPage({params}:{params:{id:string}}){
  const supabase=createClient(),db=bdClient(supabase);
  const {data:opp}=await db.from("bd_opportunities").select("*").eq("id",params.id).maybeSingle();
  if(!opp)notFound();
  const [tasks,portfolios,owners]=await Promise.all([db.from("bd_precon_tasks").select("*").eq("opportunity_id",opp.id).order("due_date"),db.from("bd_portfolios").select("id,name").eq("company_id",opp.company_id).order("name"),loadBdOwners(supabase)]);
  const ownerOptions=owners.map(o=>({value:o.id,label:o.name}));
  const today=todayIso(),rows=tasks.data??[],complete=rows.filter(t=>t.status==="done").length;
  return <div className="space-y-6">
    <header><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Execution planning</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Work plan</h1><p className="mt-1 text-sm text-muted-foreground">Manage deliverables, ownership and deadlines independently of the commercial stage.</p></header>
    <section className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-950 p-5 text-white"><div className="grid gap-4 sm:grid-cols-4">{[{label:"Deliverables",n:rows.length},{label:"Complete",n:complete},{label:"Overdue",n:rows.filter(t=>t.status!=="done"&&t.due_date<today).length},{label:"Blocked",n:rows.filter(t=>t.status==="blocked").length}].map(x=><div key={x.label}><p className="text-xs uppercase tracking-wider text-slate-400">{x.label}</p><p className="mt-1 text-3xl font-semibold tabular-nums">{tasks.error?"-":x.n}</p></div>)}</div><div className="mt-4 h-2 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-sky-400" style={{width:(rows.length?100*complete/rows.length:0)+"%"}}/></div></section>
    {portfolios.error ? <Card title="Portfolio"><Empty>Portfolio records are unavailable. Check migration 0107 and access.</Empty></Card> : <Card title="Portfolio" action={<TextLink href="/bd/portfolios">Manage portfolios</TextLink>}><ActionForm action={assignPortfolio.bind(null,opp.id)} submitLabel="Save portfolio"><Field label="Portfolio" htmlFor="portfolio_id"><Select name="portfolio_id" defaultValue={opp.portfolio_id} blank="Standalone opportunity" options={(portfolios.data??[]).map(p=>({value:p.id,label:p.name}))}/></Field></ActionForm></Card>}
    {tasks.error ? <Card title="Work plan"><Empty>Task records are unavailable. Check migration 0107 and access.</Empty></Card> : <>
    <Card title={`Work plan - ${complete} of ${rows.length} deliverables complete`}>
      {!rows.length ? <Empty>No deliverables yet. Add the first below.</Empty> : <div className="space-y-4">{Object.entries(PRECON_PHASES).map(([phase,label])=>{const list=rows.filter(t=>t.phase===phase);if(!list.length)return null;return <section key={phase}><h3 className="mb-2 text-sm font-semibold">{label}</h3><div className="space-y-2">{list.map(t=><details key={t.id} className="rounded-xl border bg-muted/20 p-4"><summary className="cursor-pointer text-sm"><span className="font-medium">{t.title}</span><span className="ml-2 text-muted-foreground">{t.status} / {owners.find(o=>o.id===t.owner_id)?.name??"Unassigned"}</span><span className={`ml-2 ${t.status!=="done"&&t.due_date<today?"text-destructive":"text-muted-foreground"}`}>{formatDate(t.due_date)}</span></summary><div className="mt-4"><ActionForm action={updatePreconTask.bind(null,opp.id,t.id)} submitLabel="Save task"><div className="grid gap-3 sm:grid-cols-3"><Field label="Status" htmlFor={`status_${t.id}`}><Select id={`status_${t.id}`} name="status" defaultValue={t.status} options={[{value:"open",label:"Open"},{value:"blocked",label:"Blocked"},{value:"done",label:"Done"}]}/></Field><Field label="Owner" htmlFor={`owner_${t.id}`}><Select id={`owner_${t.id}`} name="owner_id" required blank="Choose owner" defaultValue={t.owner_id} options={ownerOptions}/></Field><Field label="Due date" htmlFor={`due_${t.id}`}><Input id={`due_${t.id}`} name="due_date" type="date" defaultValue={t.due_date} required/></Field><Field label="Notes / evidence" htmlFor={`notes_${t.id}`} className="sm:col-span-3"><TextArea id={`notes_${t.id}`} name="notes" defaultValue={t.notes}/></Field></div></ActionForm></div></details>)}</div></section>})}</div>}
    </Card>
    <details className="rounded-xl border bg-card p-5" open={!rows.length}><summary className="cursor-pointer text-base font-semibold">Add deliverable</summary><div className="mt-4"><ActionForm action={addPreconTask.bind(null,opp.id)} submitLabel="Add task"><div className="grid gap-4 sm:grid-cols-2"><Field label="Phase" htmlFor="phase" required><Select name="phase" options={Object.keys(PRECON_PHASES).map(value=>({value,label:phaseLabel(value)}))}/></Field><Field label="Deliverable" htmlFor="title" required><Input id="title" name="title" required placeholder="Confirm drawing revision and issue bid package"/></Field><Field label="Owner" htmlFor="owner_id" required><Select name="owner_id" blank="Choose owner" required options={ownerOptions} defaultValue={opp.bd_owner_id}/></Field><Field label="Due date" htmlFor="due_date" required><Input name="due_date" id="due_date" type="date" required/></Field><Field label="Notes / evidence" htmlFor="notes" className="sm:col-span-2"><TextArea name="notes"/></Field></div></ActionForm></div></details>
    </>}
  </div>;
}

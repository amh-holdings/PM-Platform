import { getEffectiveRole } from "@/lib/roles-server";
import { createClient } from "@/lib/supabase/server";
import { bdClient } from "@/lib/bd-db";
import { loadPipeline, oppLite } from "@/lib/bd-load";
import { latestBidByOpp, pipeline, formatCompactUsd, STAGE_LABEL, type BdStage } from "@/lib/bd";
import { formatDate } from "@/lib/format";
import { Input } from "@/components/ui/input";
import { ActionForm } from "../_components/action-form";
import { Card, Empty, Field, Select, TextArea, TextLink, StagePill } from "../_components/fields";
import { createPortfolio } from "../precon-actions";

export default async function PortfoliosPage(){
  const [data,result,role]=await Promise.all([loadPipeline(),bdClient(createClient()).from("bd_portfolios").select("*").order("name"),getEffectiveRole()]);
  const latest=latestBidByOpp(data.bids);
  return <div className="space-y-6"><div><h1 className="text-2xl font-semibold">Portfolios</h1><p className="text-sm text-muted-foreground">Group sites under one client pursuit. Site-level bids and outcomes remain the only records counted in the pipeline.</p><p className="mt-2 text-sm"><TextLink href="/bd/pipeline">All opportunities</TextLink></p></div>
  {result.error?<Card><Empty>Portfolio records unavailable. Check migration 0107 and access.</Empty></Card>:<>
  {(result.data??[]).map(p=>{const sites=data.opps.filter(o=>o.portfolio_id===p.id),totals=pipeline(sites.map(oppLite),latest);return <Card key={p.id} title={p.name}><div className="mb-3 text-sm text-muted-foreground">{data.companyName.get(p.company_id)??"Client"} / {sites.length} sites / {formatCompactUsd(totals.total)} open / {formatCompactUsd(totals.weighted)} weighted{p.due_date?` / Due ${formatDate(p.due_date)}`:""}</div>{role.effective==="full"&&<p className="mb-3 text-sm"><TextLink href={"/bd/portfolios/"+p.id+"/report"}>Delivery report</TextLink></p>}{p.notes&&<p className="mb-3 whitespace-pre-wrap text-sm">{p.notes}</p>}{!sites.length?<Empty>No sites assigned. Open an opportunity work plan to attach it.</Empty>:<div className="divide-y">{sites.map(o=><div key={o.id} className="flex flex-wrap justify-between gap-3 py-3 text-sm"><TextLink href={`/bd/opportunities/${o.id}`}>{o.name}</TextLink><StagePill stage={o.stage} label={STAGE_LABEL[o.stage as BdStage]??o.stage}/><span>{latest.get(o.id)?formatCompactUsd(latest.get(o.id)!.price):"No submitted price"}</span><TextLink href={`/bd/opportunities/${o.id}/work`}>Work plan</TextLink></div>)}</div>}</Card>})}
  <Card title="New portfolio"><ActionForm action={createPortfolio} submitLabel="Create portfolio"><div className="grid gap-4 sm:grid-cols-2"><Field label="Portfolio name" htmlFor="name" required><Input name="name" id="name" required/></Field><Field label="Client" htmlFor="company_id" required><Select name="company_id" required blank="Choose client" options={data.companies.map(c=>({value:c.id,label:c.name}))}/></Field><Field label="Proposal deadline" htmlFor="due_date"><Input name="due_date" id="due_date" type="date"/></Field><Field label="Commercial notes" htmlFor="notes"><TextArea name="notes"/></Field></div></ActionForm></Card></>}
  </div>;
}

import { bdClient } from "@/lib/bd-db";
import { createClient } from "@/lib/supabase/server";
import { loadPipeline } from "@/lib/bd-load";
import { formatCompactUsd, STAGE_LABEL, REVISION_LABEL, type BdStage, latestBidByOpp } from "@/lib/bd";
import { formatDate } from "@/lib/format";
import { can } from "@/lib/roles";
import { getEffectiveRole } from "@/lib/roles-server";
import { Card, Empty, StagePill, TextLink, tdClass, thClass } from "../_components/fields";

export default async function ProposalsPage() {
  const [data, {effective}, drafts] = await Promise.all([loadPipeline(), getEffectiveRole(),bdClient(createClient()).from("bd_proposal_drafts").select("id,opportunity_id,status,price").in("status",["draft","review","approved"])]);
  const opps = new Map(data.opps.map(o=>[o.id,o]));
  const latest = latestBidByOpp(data.bids);
  const handoffs = data.opps.filter(o=>o.stage==="won" && !o.project_id);
  const canTransfer = can(effective,"transferBdToProject");
  return <div className="space-y-6">
    <div><h1 className="text-2xl font-semibold">Proposals</h1><p className="text-sm text-muted-foreground">Recorded submissions and revisions. The live estimate stays in Estimating.</p></div>
    <Card title="Drafts and approvals">{drafts.error ? <Empty>Approval records unavailable. Check migration 0108.</Empty> : !drafts.data?.length ? <Empty>No open proposal snapshots.</Empty> : <div className="divide-y">{drafts.data.map(d=><div key={d.id} className="flex flex-wrap justify-between gap-3 py-3 text-sm"><TextLink href={`/bd/opportunities/${d.opportunity_id}/proposals`}>{opps.get(d.opportunity_id)?.name ?? "Opportunity"}</TextLink><span>{d.status}</span><span>{formatCompactUsd(Number(d.price))}</span></div>)}</div>}</Card>
    <Card title={`Won awaiting project handoff (${handoffs.length})`}>
      {!handoffs.length ? <Empty>No outstanding handoffs.</Empty> : <div className="divide-y">{handoffs.map(o=><div key={o.id} className="flex flex-wrap justify-between gap-2 py-3 text-sm"><TextLink href={`/bd/opportunities/${o.id}`}>{o.name}</TextLink>{canTransfer ? <TextLink href={`/bd/opportunities/${o.id}/transfer`}>Transfer to project</TextLink> : <span className="text-muted-foreground">Awaiting authorized transfer</span>}</div>)}</div>}
    </Card>
    <Card title={`Submitted revisions (${data.bids.length})`}>
      {!data.bids.length ? <Empty>No submitted bids recorded.</Empty> : <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b">{["Opportunity","Client","Revision","Submitted","Price","Stage","Expected decision","Proposal"].map(h=><th key={h} className={thClass}>{h}</th>)}</tr></thead><tbody>
      {data.bids.map(b=>{const o=opps.get(b.opportunity_id);if(!o)return null;return <tr key={b.id} className="border-b last:border-0"><td className={tdClass}><TextLink href={`/bd/opportunities/${o.id}#bids`}>{o.name}</TextLink></td><td className={tdClass}>{data.companyName.get(o.company_id) ?? "-"}</td><td className={tdClass}>{REVISION_LABEL[b.revision_type as keyof typeof REVISION_LABEL] ?? b.revision_type}{latest.get(o.id)?.id===b.id && <span className="ml-1 text-xs text-muted-foreground">(latest)</span>}</td><td className={tdClass}>{formatDate(b.submitted_on)}</td><td className={tdClass}>{formatCompactUsd(Number(b.price))}</td><td className={tdClass}><StagePill stage={o.stage} label={STAGE_LABEL[o.stage as BdStage] ?? o.stage}/></td><td className={tdClass}>{o.expected_decision_date ? formatDate(o.expected_decision_date) : "-"}</td><td className={tdClass}>{b.proposal_url && /^https?:\/\//i.test(b.proposal_url) ? <a className="underline" href={b.proposal_url} target="_blank" rel="noreferrer">Open</a> : "-"}</td></tr>})}
      </tbody></table></div>}
    </Card>
  </div>;
}

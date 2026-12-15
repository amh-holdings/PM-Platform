import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { bdClient } from "@/lib/bd-db";
import { REVISION_TYPES,REVISION_LABEL,EQUIPMENT_BASES,EQUIPMENT_LABEL,isOpenStage,todayIso } from "@/lib/bd";
import { formatCurrency,formatDate } from "@/lib/format";
import { can } from "@/lib/roles";
import { getEffectiveRole } from "@/lib/roles-server";
import { Input } from "@/components/ui/input";
import { ActionForm } from "../../../_components/action-form";
import { Card,Empty,Field,Select,TextArea,TextLink } from "../../../_components/fields";
import { createProposalDraft,transitionProposal } from "../../../proposal-actions";

export default async function OpportunityProposalsPage({params}:{params:{id:string}}){
  const db=bdClient(createClient());
  const {data:opp}=await db.from("bd_opportunities").select("*").eq("id",params.id).maybeSingle();
  if(!opp)notFound();
  const [result,{effective}]=await Promise.all([db.from("bd_proposal_drafts").select("id,status,revision_type,price,margin_pct,equipment_basis,expected_decision_date,exclusions,breakdown,proposal_url,created_at,approved_at,submitted_on").eq("opportunity_id",opp.id).order("created_at",{ascending:false}),getEffectiveRole()]);
  const approval=can(effective,"transferBdToProject"),open=isOpenStage(opp.stage);
  return <div className="space-y-6"><div><TextLink href={`/bd/opportunities/${opp.id}`}>Back to opportunity</TextLink><h1 className="mt-2 text-2xl font-semibold">{opp.name} - Proposal approvals</h1><p className="text-sm text-muted-foreground">Freeze an estimate, request review, approve and record actual submission. Drafts never count as submitted bids.</p></div>
  {result.error?<Card><Empty>Proposal approval records unavailable. Check migration 0108 and access.</Empty></Card>:<>
    {open&&<Card title="Freeze current estimate" action={<TextLink href={`/bd/opportunities/${opp.id}/bid-sheet`}>Open estimate</TextLink>}><ActionForm action={createProposalDraft.bind(null,opp.id)} submitLabel="Create frozen draft"><div className="grid gap-4 sm:grid-cols-3"><Field label="Revision" htmlFor="revision_type"><Select name="revision_type" defaultValue="final" options={REVISION_TYPES.map(value=>({value,label:REVISION_LABEL[value]}))}/></Field><Field label="Equipment basis" htmlFor="equipment_basis"><Select name="equipment_basis" options={EQUIPMENT_BASES.map(value=>({value,label:EQUIPMENT_LABEL[value]}))}/></Field><Field label="Expected decision" htmlFor="expected_decision_date"><Input id="expected_decision_date" name="expected_decision_date" type="date" defaultValue={opp.expected_decision_date??""}/></Field><Field label="Proposal exclusions" htmlFor="exclusions" className="sm:col-span-3"><TextArea name="exclusions"/></Field></div></ActionForm></Card>}
    {(result.data??[]).map(d=><Card key={d.id} title={`${d.revision_type} / ${d.status} / ${formatCurrency(Number(d.price))}`}><div className="space-y-3 text-sm"><p>Frozen {formatDate(d.created_at.slice(0,10))} / Margin {d.margin_pct??"-"}% / Equipment {d.equipment_basis}</p>{d.exclusions&&<p className="whitespace-pre-wrap">Exclusions: {d.exclusions}</p>}<details><summary className="cursor-pointer">Frozen price breakdown</summary><div className="mt-2 divide-y">{Array.isArray(d.breakdown)&&d.breakdown.map((line,i)=>{if(!line||typeof line!=="object"||Array.isArray(line))return null;return <div key={i} className="flex justify-between gap-2 py-2"><span>{String(line.label??"")}</span><span>{formatCurrency(Number(line.amount??0))}</span></div>;})}</div></details>
    {d.status==="submitted"&&<p>Submitted {d.submitted_on?formatDate(d.submitted_on):"-"} {d.proposal_url&&/^https?:\/\//i.test(d.proposal_url)&&<a href={d.proposal_url} target="_blank" rel="noreferrer" className="ml-2 underline">Proposal</a>}</p>}
    {open&&d.status==="draft"&&<ActionForm action={transitionProposal.bind(null,opp.id,d.id,"review")} submitLabel="Request review"><p className="text-muted-foreground">Send the frozen snapshot for internal review.</p></ActionForm>}
    {open&&d.status==="review"&&(approval?<ActionForm action={transitionProposal.bind(null,opp.id,d.id,"approve")} submitLabel="Approve price"><p className="text-muted-foreground">Approval applies only to this frozen revision.</p></ActionForm>:<p className="text-muted-foreground">Awaiting authorized approval.</p>)}
    {open&&d.status==="approved"&&<ActionForm action={transitionProposal.bind(null,opp.id,d.id,"submit")} submitLabel="Record actual submission"><div className="grid gap-3 sm:grid-cols-2"><Field label="Submitted date" htmlFor={`date_${d.id}`} required><Input id={`date_${d.id}`} name="submitted_on" type="date" max={todayIso()} required/></Field><Field label="Sent proposal link" htmlFor={`url_${d.id}`} required><Input id={`url_${d.id}`} name="proposal_url" type="url" required/></Field></div><label className="flex items-start gap-2"><input type="checkbox" name="confirm_submitted" required/> I confirm this approved proposal was sent to the client.</label></ActionForm>}
    {open&&["draft","review","approved"].includes(d.status)&&(d.status!=="approved"||approval)&&<ActionForm action={transitionProposal.bind(null,opp.id,d.id,"supersede")} submitLabel="Supersede snapshot"><p className="text-muted-foreground">Keep this revision in the record, but prevent submission.</p></ActionForm>}</div></Card>)}
    {!result.data?.length&&<Card><Empty>No frozen drafts yet.</Empty></Card>}
  </>}</div>;
}

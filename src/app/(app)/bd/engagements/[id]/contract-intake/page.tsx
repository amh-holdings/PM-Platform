import Link from "next/link";
import { notFound } from "next/navigation";
import { bdClient } from "@/lib/bd-db";
import { createClient } from "@/lib/supabase/server";
import { readDbRole } from "@/lib/roles-server";
import { resolveEngagementOpportunity } from "@/lib/engagement-links";
import { sumSov } from "@/lib/rapid-contract-intake";
import { formatCurrency } from "@/lib/format";
import { Card, Empty } from "../../../_components/fields";
import { ContractReviewForm } from "./review-form";

export default async function ContractIntakePage({params}: {params:{id:string}}) {
  if (await readDbRole() !== "phil") notFound();
  const client = createClient(), db = bdClient(client);
  const [engagement, reviews, scopes] = await Promise.all([
    db.from("service_engagements").select("*").eq("id", params.id).maybeSingle(),
    db.from("rapid_contract_reviews").select("*").eq("engagement_id", params.id).order("created_at", {ascending:false}),
    db.from("service_package_scopes").select("id",{count:"exact",head:true}).eq("engagement_id",params.id),
  ]);
  if (!engagement.data || engagement.data.engagement_type !== "rapid_precon") notFound();
  const linked = await resolveEngagementOpportunity(db, engagement.data);
  const projectId = engagement.data.project_id ?? linked.data?.project_id ?? null;
  const [billing,documents] = projectId ? await Promise.all([
    client.from("billing_lines").select("id",{count:"exact",head:true}).eq("project_id",projectId),
    client.from("project_documents").select("id,file_name,size_bytes").eq("project_id",projectId).in("category",["prime_contract","amendment","exhibit"]).ilike("file_name","%.pdf").is("superseded_at",null).order("uploaded_at",{ascending:false}),
  ]) : [null,null];
  if (reviews.error || scopes.error || billing?.error || linked.error) return <Card><Empty>Contract review records or linked project are unavailable.</Empty></Card>;
  return <main className="space-y-5"><Link className="text-sm underline" href={`/bd/engagements/${params.id}`}>Engagement dashboard</Link><h1 className="text-2xl font-semibold">Contract intake</h1><p className="text-sm text-muted-foreground">Review agreement terms, source-backed scope, and the owner schedule of values in one place.</p>
    <Card title="Retained reviews">{reviews.data.length === 0 ? <Empty>No contract intake reviewed.</Empty> : reviews.data.map(row => <details key={row.id} className="rounded border p-3 space-y-2"><summary className="cursor-pointer font-semibold">{row.revision} · {row.price_cents == null ? "Price unconfirmed" : formatCurrency(Number(row.price_cents)/100)}</summary><p className="text-sm">Payment terms {row.owner_terms_days??"Unknown"} days · Retainage {row.retainage_pct??"Unknown"}% · Release {row.retainage_release_event?.replaceAll("_"," ")??"unknown"} · {row.sov.length} SOV lines ({formatCurrency(sumSov(row.sov)/100)})</p><p className="text-sm whitespace-pre-wrap">{row.review_note}</p><p className="text-sm">{row.applied_terms ? "Project terms initialized" : "Terms retained for review"} · {row.applied_sov ? "SOV initialized" : "SOV retained for review"}</p><a href={row.source_url} className="text-sm underline">Review evidence</a><ul className="text-sm list-disc pl-5">{row.source_manifest.map(file => <li key={file.sha256}>{file.name} · {file.pages} pages</li>)}</ul>{row.scope_notes.map(note => <div key={note.service_code} className="border-t pt-2 text-sm"><strong>{note.service_code}</strong><p className="whitespace-pre-wrap">{note.notes}</p></div>)}{row.sov.length>0 && <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left"><th>Item</th><th>Description</th><th className="text-right">Value</th></tr></thead><tbody>{row.sov.map(line=><tr className="border-t" key={line.item_number}><td>{line.item_number}</td><td>{line.description}</td><td className="text-right">{formatCurrency(line.amount_cents/100)}</td></tr>)}</tbody></table></div>}</details>)}</Card>
    <Card title="Prepare contract intake"><ContractReviewForm engagementId={params.id} services={engagement.data.service_codes} projectId={projectId} canCreateScope={!scopes.count} hasBilling={!!billing?.count} documents={documents?.data??[]} documentError={!!documents?.error}/></Card>
  </main>;
}

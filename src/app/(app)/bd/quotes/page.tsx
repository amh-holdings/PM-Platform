import { guardCapability } from "@/lib/roles-server";
import { createClient } from "@/lib/supabase/server";
import { rfpClient } from "@/lib/rfp-db";
import { todayIso, addDays, formatCompactUsd } from "@/lib/bd";
import { formatDate } from "@/lib/format";
import { Card, Empty, TextLink, tdClass, thClass } from "../_components/fields";

export default async function QuotesPage({searchParams}:{searchParams:{opportunity?:string}}) {
  await guardCapability("runRfp");
  const db = rfpClient(createClient());
  const [rounds,bidders,opps] = await Promise.all([db.from("rfp_rounds").select("*"),db.from("rfp_bidders").select("*").order("validity_date",{ascending:true,nullsFirst:false}),db.from("bd_opportunities").select("id,name")]);
  const byRound = new Map((rounds.data ?? []).map(r=>[r.id,r]));
  const byOpp = new Map((opps.data ?? []).map(o=>[o.id,o.name]));
  const today=todayIso(),soon=addDays(today,30);
  const rows=(bidders.data ?? []).filter(b=>!searchParams.opportunity || byRound.get(b.round_id)?.opportunity_id===searchParams.opportunity);
  const expiring=rows.filter(b=>byRound.get(b.round_id)?.status==="open" && (b.status==="received" || b.status==="carried") && b.validity_date && b.validity_date<=soon);
  const unconfirmed=rows.filter(b=>!!b.extracted_at && !b.lines_confirmed_at);
  return <div className="space-y-6">
    <div><h1 className="text-2xl font-semibold">Bids &amp; Quotes</h1><p className="text-sm text-muted-foreground">Incoming subcontractor and supplier pricing from bid rounds. No duplicate quote records.</p>
    {searchParams.opportunity && <p className="mt-2 text-sm">Opportunity: <TextLink href={`/bd/opportunities/${searchParams.opportunity}`}>{byOpp.get(searchParams.opportunity) ?? "Selected opportunity"}</TextLink> / <TextLink href="/bd/quotes">All quotes</TextLink></p>}</div>
    {(rounds.error || bidders.error || opps.error) && <p role="alert" className="rounded-md border p-3 text-sm">Some bid round records could not be loaded.</p>}
    <div className="grid gap-3 sm:grid-cols-3">{[{label:"Bidder records",value:rows.length},{label:"Validity within 30 days / expired (open rounds)",value:expiring.length},{label:"Extracted bids awaiting confirmation",value:unconfirmed.length}].map(x=><div key={x.label} className="rounded-lg border bg-card p-4"><div className="text-xs text-muted-foreground">{x.label}</div><div className="mt-1 text-2xl font-semibold">{x.value}</div></div>)}</div>
    <Card title="Vendor pricing register">
      {!rows.length ? <Empty>No bidder records in this view. <TextLink href="/rfp">Open bid rounds</TextLink>.</Empty> : <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b">{["Firm","Round / opportunity","Package","Kind","Status","Price","Valid until","Extraction"].map(h=><th key={h} className={thClass}>{h}</th>)}</tr></thead><tbody>{rows.map(b=>{const r=byRound.get(b.round_id);return <tr key={b.id} className="border-b last:border-0"><td className={tdClass}>{b.firm}</td><td className={tdClass}><TextLink href={`/rfp/${b.round_id}#bidders`}>{r?.label ?? "Round"}</TextLink>{r?.opportunity_id && <div className="text-xs text-muted-foreground">{byOpp.get(r.opportunity_id)}</div>}</td><td className={tdClass}>{b.package}</td><td className={tdClass}>{b.kind}</td><td className={tdClass}>{b.status}</td><td className={tdClass}>{b.bid_total==null ? "-" : formatCompactUsd(Number(b.bid_total))}</td><td className={tdClass}><span className={b.validity_date && b.validity_date<today ? "text-destructive" : undefined}>{b.validity_date ? formatDate(b.validity_date) : "-"}</span></td><td className={tdClass}>{b.lines_confirmed_at ? "Confirmed" : b.extracted_at ? "Needs review" : "-"}{b.lines_confirmed_at && r?.opportunity_id && (b.status==="received"||b.status==="carried") && <div className="mt-1"><TextLink href={`/bd/opportunities/${r.opportunity_id}/quote-import?bidder=${b.id}`}>Map to estimate</TextLink></div>}</td></tr>})}</tbody></table></div>}
    </Card>
  </div>;
}

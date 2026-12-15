import { guardCapability } from "@/lib/roles-server";
import { createClient } from "@/lib/supabase/server";
import { rfpClient } from "@/lib/rfp-db";
import { formatCurrency } from "@/lib/format";
import { Card, Empty, TextLink, tdClass, thClass } from "../_components/fields";

export default async function HistoricalPricingPage({searchParams}:{searchParams:{q?:string;state?:string}}) {
  await guardCapability("runRfp");
  const db=rfpClient(createClient());
  const [rounds,bidders,lines]=await Promise.all([db.from("rfp_rounds").select("id,label,state"),db.from("rfp_bidders").select("id,round_id,firm,package,validity_date,wage_basis,lines_confirmed_at,source_file_name").not("lines_confirmed_at","is",null),db.from("rfp_bid_lines").select("*").order("created_at",{ascending:false}).limit(1000)]);
  const byRound=new Map((rounds.data ?? []).map(r=>[r.id,r]));
  const byBidder=new Map((bidders.data ?? []).map(b=>[b.id,b]));
  const q=(searchParams.q ?? "").trim().toLowerCase(),state=(searchParams.state ?? "").trim().toUpperCase();
  const rows=(lines.data ?? []).flatMap(l=>{const b=byBidder.get(l.bidder_id);if(!b || l.amount==null)return [];const r=byRound.get(b.round_id);if(state && r?.state?.toUpperCase()!==state)return [];if(q && ![l.description,l.package,b.firm,l.unit].join(" ").toLowerCase().includes(q))return [];return [{l,b,r}];});
  return <div className="space-y-6">
    <div><h1 className="text-2xl font-semibold">Historical Pricing</h1><p className="mt-2 text-sm"><TextLink href="/bd/historical-pricing/rates">Master reference rates &amp; benchmarks</TextLink> / <TextLink href="/bd/historical-pricing/versions">Confirmed quote revisions</TextLink></p><p className="text-sm text-muted-foreground">Confirmed vendor quote lines, including unsuccessful bids. Reference only: scope, labor basis, quantities and validity still need checking before reuse. Shows up to the 1,000 most recently recorded lines before filtering.</p></div>
    {(rounds.error || bidders.error || lines.error) && <p role="alert" className="rounded-md border p-3 text-sm">Some source records could not be loaded.</p>}
    <form className="flex flex-wrap gap-3"><input name="q" aria-label="Search pricing" placeholder="Scope, firm or unit" defaultValue={searchParams.q ?? ""} className="rounded-md border bg-background px-3 py-2 text-sm"/><input name="state" aria-label="State" placeholder="State (DE)" maxLength={2} defaultValue={searchParams.state ?? ""} className="w-28 rounded-md border bg-background px-3 py-2 text-sm"/><button className="rounded-md border px-4 py-2 text-sm">Filter</button><TextLink href="/bd/historical-pricing">Clear</TextLink></form>
    <Card title={`Confirmed pricing lines (${rows.length})`}>{!rows.length ? <Empty>No confirmed quote lines in this view.</Empty> : <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b">{["Description","Package","Firm","State","Quantity","Unit","Amount","Unit rate","Wage basis","Validity","Source"].map(h=><th key={h} className={thClass}>{h}</th>)}</tr></thead><tbody>{rows.map(({l,b,r})=><tr key={l.id} className="border-b last:border-0"><td className={tdClass}>{l.description}</td><td className={tdClass}>{l.package}</td><td className={tdClass}>{b.firm}</td><td className={tdClass}>{r?.state ?? "-"}</td><td className={tdClass}>{l.quantity ?? "-"}</td><td className={tdClass}>{l.unit ?? "-"}</td><td className={tdClass}>{formatCurrency(Number(l.amount))}</td><td className={tdClass}>{l.quantity!=null && Number(l.quantity)>0 ? formatCurrency(Number(l.amount)/Number(l.quantity)) : "-"}</td><td className={tdClass}>{b.wage_basis ?? "-"}</td><td className={tdClass}>{b.validity_date ?? "-"}</td><td className={tdClass}><TextLink href={`/rfp/${b.round_id}#bidders`}>{b.source_file_name ?? r?.label ?? "Bid round"}</TextLink>{l.source_ref && <div className="text-xs text-muted-foreground">{l.source_ref}</div>}</td></tr>)}</tbody></table></div>}</Card>
  </div>;
}

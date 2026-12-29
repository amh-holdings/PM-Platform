import Link from "next/link";
import { loadPipeline } from "@/lib/bd-load";
import { isOpenStage, STAGE_LABEL, todayIso, type BdStage } from "@/lib/bd";
import { bidSheetClient } from "@/lib/bid-sheet-db";
import { takeoffClient } from "@/lib/takeoff-db";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/format";
import { Card, Empty, StagePill, TextLink, tdClass, thClass } from "../_components/fields";

export default async function EstimatingPage() {
  const data = await loadPipeline();
  const supabase = createClient();
  const [sheets, takeoffs] = await Promise.all([
    bidSheetClient(supabase).from("bid_sheets").select("opportunity_id"),
    takeoffClient(supabase).from("takeoff_items").select("*").eq("is_pay_item", true),
  ]);
  const sheetIds = new Set((sheets.data ?? []).map(s => s.opportunity_id));
  const quantityCounts = new Map<string, number>();
  for (const t of takeoffs.data ?? []) if(t.opportunity_id&&t.needs_review!==true) quantityCounts.set(t.opportunity_id, (quantityCounts.get(t.opportunity_id) ?? 0)+1);
  const today = todayIso();
  const jobs = data.opps.filter(o => isOpenStage(o.stage)).sort((a,b)=>(a.bid_due_date ?? "9999").localeCompare(b.bid_due_date ?? "9999"));
  return <div className="space-y-6">
    <div><h1 className="text-2xl font-semibold">Estimating</h1><p className="text-sm text-muted-foreground">Live takeoffs, bid sheets and deadlines, one record per opportunity.</p></div>
    {(sheets.error || takeoffs.error) && <p role="alert" className="rounded-md border p-3 text-sm">Some estimating records could not be loaded; unavailable status is shown below.</p>}
    <Card title={`Open opportunities (${jobs.length})`}>
      {!jobs.length ? <Empty>No open opportunities.</Empty> : <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b">{["Opportunity","Client","Stage","Bid due","Owner","Takeoff","Estimate","Next step"].map(h=><th key={h} className={thClass}>{h}</th>)}</tr></thead><tbody>
      {jobs.map(o=><tr key={o.id} className="border-b last:border-0"><td className={tdClass}><TextLink href={`/bd/opportunities/${o.id}`}>{o.name}</TextLink></td><td className={tdClass}>{data.companyName.get(o.company_id) ?? "-"}</td><td className={tdClass}><StagePill stage={o.stage} label={STAGE_LABEL[o.stage as BdStage] ?? o.stage}/></td><td className={tdClass}><span className={o.bid_due_date && o.bid_due_date < today ? "text-destructive" : undefined}>{o.bid_due_date ? formatDate(o.bid_due_date) : "-"}</span></td><td className={tdClass}>{o.bd_owner_id ? data.ownerName.get(o.bd_owner_id) ?? "Unassigned" : "Unassigned"}</td><td className={tdClass}><Link className="underline" href={`/bd/opportunities/${o.id}/takeoff`}>{takeoffs.error ? "Open" : quantityCounts.get(o.id) ? `${quantityCounts.get(o.id)} quantities` : "Start"}</Link></td><td className={tdClass}><Link className="underline" href={`/bd/opportunities/${o.id}/bid-sheet`}>{sheets.error ? "Open" : sheetIds.has(o.id) ? "Open estimate" : "Start estimate"}</Link></td><td className={tdClass}>{o.next_step || "-"}</td></tr>)}
      </tbody></table></div>}
    </Card>
  </div>;
}

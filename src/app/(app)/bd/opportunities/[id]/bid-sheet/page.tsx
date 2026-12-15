import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";

import { bidSheetClient, loadBidSheet } from "@/lib/bid-sheet-db";
import { createClient } from "@/lib/supabase/server";
import { getEffectiveRole } from "@/lib/roles-server";
import { canWith } from "@/lib/roles";
import { Card, Empty } from "../../../_components/fields";
import { BidSheetEditor } from "./bid-sheet-editor";
import { StartBidSheet } from "./start-bid-sheet";

export const metadata = { title: "Bid sheet - Business Development" };

export default async function BidSheetPage({ params }: { params: { id: string } }) {
  const db = bidSheetClient(createClient());
  const { data: opp } = await db.from("bd_opportunities").select("id, name, size_mw_dc, bid_due_date").eq("id", params.id).maybeSingle();
  if (!opp) notFound();

  const s = await loadBidSheet(db, opp.id);
  const {effective,grants}=await getEffectiveRole();
  const notReady = !!s.error;

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground"><Link href={`/bd/opportunities/${opp.id}`} className="inline-flex items-center gap-1 hover:text-foreground"><ArrowLeft className="h-3 w-3"/> {opp.name}</Link><ChevronRight className="h-3 w-3"/> Estimating</div>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight">Estimate workspace</h1>
          <p className="mt-1 text-sm text-muted-foreground">{opp.name}{opp.size_mw_dc!=null?` | ${Number(opp.size_mw_dc).toLocaleString("en-US")} MWdc`:""}{opp.bid_due_date?` | Bid due ${opp.bid_due_date}`:""}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canWith(effective,grants,"runRfp")&&<Button asChild variant="outline" size="sm"><Link href={`/bd/opportunities/${opp.id}/benchmarks`}>Historical pricing</Link></Button>}
          <Button asChild size="sm"><Link href={`/bd/opportunities/${opp.id}/proposals`}>Review proposal</Link></Button>
        </div>
      </header>

      {notReady ? (
        <Card>
          <Empty>The bid sheet could not be loaded. Check the database setup and access before editing.</Empty>
        </Card>
      ) : !s.sheet ? (
        <Card>
          <StartBidSheet opportunityId={opp.id} />
        </Card>
      ) : (
        <BidSheetEditor
          opportunityId={opp.id}
          canRunRfp={canWith(effective,grants,"runRfp")}
          mwDc={opp.size_mw_dc == null ? null : Number(opp.size_mw_dc)}
          sheet={s.sheet}
          lines={s.lines}
          bidders={s.bidders}
          bids={s.bids}
          gc={s.gc}
        />
      )}
    </div>
  );
}

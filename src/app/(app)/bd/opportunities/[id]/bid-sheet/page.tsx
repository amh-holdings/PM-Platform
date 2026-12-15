import Link from "next/link";
import { notFound } from "next/navigation";

import { bidSheetClient, loadBidSheet } from "@/lib/bid-sheet-db";
import { createClient } from "@/lib/supabase/server";
import { Card, Empty } from "../../../_components/fields";
import { BidSheetEditor } from "./bid-sheet-editor";
import { StartBidSheet } from "./start-bid-sheet";

export const metadata = { title: "Bid sheet - Business Development" };

export default async function BidSheetPage({ params }: { params: { id: string } }) {
  const db = bidSheetClient(createClient());
  const { data: opp } = await db.from("bd_opportunities").select("id, name, size_mw_dc").eq("id", params.id).maybeSingle();
  if (!opp) notFound();

  const s = await loadBidSheet(db, opp.id);
  const notReady = !!s.error;

  return (
    <div className="space-y-5">
      <div>
        <Link href={`/bd/opportunities/${opp.id}`} className="text-sm text-muted-foreground underline-offset-4 hover:underline">
          &larr; {opp.name}
        </Link>
        <h1 className="mt-2 text-xl font-semibold">Bid sheet</h1>
        <Link href={`/bd/opportunities/${opp.id}/proposals`} className="mt-2 inline-block text-sm underline">Freeze estimate / proposal approvals</Link>
        <p className="mt-0.5 text-sm text-muted-foreground">
          AHC&apos;s RFP Bid Leveling template: every line by code, sub prices by bidder, carried low, average, high or
          your own estimate, with the general conditions built from the schedule.
        </p>
      </div>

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

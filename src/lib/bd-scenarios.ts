import type { Json } from "@/lib/database.types";
import { priceLines, rollup, type Carry } from "@/lib/bid-sheet";
import type { BidSheet, BidSheetBid, BidSheetBidder, BidSheetGcRow, BidSheetLine } from "@/lib/bid-sheet-db";

export type ScenarioBasis = {
  fingerprint: string;
  stage: string;
  sheet: BidSheet;
  lines: BidSheetLine[];
  bidders: BidSheetBidder[];
  bids: BidSheetBid[];
  gc: BidSheetGcRow[];
};

export type ScenarioApplication = {
  id: string;
  opportunity_id: string;
  request_id: string;
  reviewed_at: string;
  review_note: string;
  applied_inputs: Json;
  schedule_source: string | null;
  escalation_source: string | null;
};

export function reviewableScenario(raw: Json | null) {
  const basis = raw as ScenarioBasis | null;
  if (!basis?.sheet || !basis.fingerprint || !basis.lines.length) return null;
  const entries = new Map(basis.bids.map(bid => [bid.line_id + ":" + bid.bidder_id, bid]));
  const priced = priceLines(basis.lines, basis.bidders,
    (line, bidder) => entries.get(line + ":" + bidder), basis.sheet.default_carry as Carry);
  const prices = basis.lines.map(line => ({ section: line.section, price: priced.get(line.id)! }));
  const totals = rollup(basis.sheet, basis.gc, prices);
  return {
    fingerprint: basis.fingerprint,
    stage: basis.stage,
    sheet: basis.sheet,
    gc: basis.gc,
    prices,
    complete: totals.missing === 0 && totals.selfPending === 0 &&
      Number.isFinite(totals.sell) && totals.sell > 0,
  };
}

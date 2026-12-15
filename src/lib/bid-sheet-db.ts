/**
 * Type overlay for migration 0099 (bid sheets). Same idea as bd-db.ts and takeoff-db.ts:
 * migrations are applied by hand, so the generated types lag.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import type { DatabaseWithTakeoff } from "@/lib/takeoff-db";

export type BidSheet = {
  id: string;
  company_id: string;
  opportunity_id: string;
  precon_weeks: number | string;
  construction_weeks: number | string;
  closeout_weeks: number | string;
  default_carry: string;
  insurance_pct: number | string;
  bond_pct: number | string;
  contingency_pct: number | string;
  overhead_pct: number | string;
  profit_pct: number | string;
  sales_tax_pct: number | string;
  escalation_pct: number | string;
  allowances: number | string;
  // 0100
  state_tax_pct: number | string;
  prevailing_wage: number | string;
  risk_escalation: number | string;
  source_file: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type BidSheetLine = {
  id: string;
  company_id: string;
  sheet_id: string;
  section: string;
  code: string;
  name: string;
  uom: string;
  sort: number;
  qty: number | string | null;
  qty_source: string | null;
  qty_note: string | null;
  install: string;
  material: string;
  epc_material_amount: number | string | null;
  carry: string | null;
  ahc_estimate: number | string | null;
  /** 0100: yes / review / no (template "Required?"). */
  required: string;
  notes: string | null;
  /** 0105: this line carries one bidder, whatever its section carries. */
  carry_bidder_id?: string | null;
  updated_at: string;
};

export type BidSheetBidder = {
  id: string;
  company_id: string;
  sheet_id: string;
  section: string;
  name: string;
  status: string;
  sort: number;
  // 0100
  contact: string | null;
  email: string | null;
  notes: string | null;
  // 0105. Optional: a sheet read before the migration has none of them.
  carried?: boolean;
  exclusions?: string | null;
  proposal_url?: string | null;
  created_at: string;
};

export type BidSheetBid = {
  id: string;
  company_id: string;
  line_id: string;
  bidder_id: string;
  amount: number | string;
  /** 0105: included / excluded / elsewhere. Missing before the migration = included. */
  scope?: string;
  plug?: number | string | null;
  updated_at: string;
};

export type BidSheetGcRow = {
  id: string;
  company_id: string;
  sheet_id: string;
  kind: string;
  code: string;
  item: string;
  weekly_rate: number | string | null;
  pct_precon: number | string | null;
  pct_construction: number | string | null;
  pct_closeout: number | string | null;
  monthly_rate: number | string | null;
  one_time: number | string | null;
  notes: string | null;
  sort: number;
};

type Optional<E> = { [K in keyof E]?: E[K] };
type Table<Row, Required extends keyof Row> = {
  Row: Row;
  Insert: Pick<Row, Required> & Optional<Omit<Row, Required>>;
  Update: Optional<Row>;
  Relationships: [];
};
type Pub = DatabaseWithTakeoff["public"];

export type DatabaseWithBidSheet = Omit<DatabaseWithTakeoff, "public"> & {
  public: Omit<Pub, "Tables"> & {
    Tables: Pub["Tables"] & {
      bid_sheets: Table<BidSheet, "opportunity_id">;
      bid_sheet_lines: Table<BidSheetLine, "sheet_id" | "section" | "code" | "name" | "uom">;
      bid_sheet_bidders: Table<BidSheetBidder, "sheet_id" | "section" | "name">;
      bid_sheet_bids: Table<BidSheetBid, "line_id" | "bidder_id" | "amount">;
      bid_sheet_gc_rows: Table<BidSheetGcRow, "sheet_id" | "kind" | "code" | "item">;
    };
  };
};

export type BidSheetClient = SupabaseClient<DatabaseWithBidSheet, "public">;

/** Re-types an existing client so the bid sheet tables are visible. Same auth, same RLS. */
export function bidSheetClient(supabase: unknown): BidSheetClient {
  return supabase as BidSheetClient;
}

/** Everything one sheet needs, in one round of reads. */
export async function loadBidSheet(db: BidSheetClient, opportunityId: string) {
  const { data: sheet, error } = await db.from("bid_sheets").select("*").eq("opportunity_id", opportunityId).maybeSingle();
  if (error) return { sheet: null, lines: [], bidders: [], bids: [], gc: [], error: error.message };
  if (!sheet) return { sheet: null, lines: [], bidders: [], bids: [], gc: [], error: null };
  const [lines, bidders, gc] = await Promise.all([
    db.from("bid_sheet_lines").select("*").eq("sheet_id", sheet.id).order("sort"),
    db.from("bid_sheet_bidders").select("*").eq("sheet_id", sheet.id).order("sort"),
    db.from("bid_sheet_gc_rows").select("*").eq("sheet_id", sheet.id).order("sort"),
  ]);
  const lineIds = (lines.data ?? []).map((l) => l.id);
  const bids = lineIds.length ? await db.from("bid_sheet_bids").select("*").in("line_id", lineIds) : { data: [] as BidSheetBid[] };
  const readError = lines.error ?? bidders.error ?? gc.error ?? ("error" in bids ? bids.error : null);
  return { sheet, lines: lines.data ?? [], bidders: bidders.data ?? [], bids: bids.data ?? [], gc: gc.data ?? [], error: readError?.message ?? null };
}

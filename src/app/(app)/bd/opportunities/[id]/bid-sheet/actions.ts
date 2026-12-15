"use server";

import {planBid,escalationAllowance,type PhaseInputs} from "@/lib/bid-planning";
import { revalidatePath } from "next/cache";

import { EQUIPMENT_BASES, REVISION_TYPES, todayIso, isOpenStage } from "@/lib/bd";
import { isIsoDate } from "@/lib/preconstruction";
import { afterBidSubmitted } from "@/lib/bd-bid-submitted";
import {
  CATALOG,
  GC_SEED,
  breakdown,
  BID_SCOPES,
  priceLines,
  quantitiesFromTakeoff,
  rollup,
  type BidScope,
  type Carry,
} from "@/lib/bid-sheet";
import {
  bidSheetClient,
  loadBidSheet,
  type BidSheet,
  type BidSheetBidder,
  type BidSheetGcRow,
  type BidSheetLine,
} from "@/lib/bid-sheet-db";
import { SCOPE_BY_CODE } from "@/lib/geo/scopes";
import { can, toEffectiveRole } from "@/lib/roles";
import { readDbRole } from "@/lib/roles-server";
import { createClient } from "@/lib/supabase/server";

type Result<T = true> = { ok: true; data: T } | { ok: false; error: string };
const fail = (error: string) => ({ ok: false as const, error });

async function requireBd(): Promise<string | null> {
  const role = toEffectiveRole(await readDbRole());
  return can(role, "viewBD") ? null : "You do not have access to business development.";
}
function db() {
  return bidSheetClient(createClient());
}
function paths(oppId: string) {
  revalidatePath(`/bd/opportunities/${oppId}`);
  revalidatePath(`/bd/opportunities/${oppId}/bid-sheet`);
}
/** "12,500" or "12500.5" -> number; "" -> null; anything else -> NaN. */
function money(v: unknown): number | null {
  const s = String(v ?? "").replace(/[$,\s]/g, "");
  return s === "" ? null : Number(s);
}
const notMissingError = /bid_sheet|schema cache|does not exist/i;
/** A column 0105 adds, named in a "column does not exist" / schema cache error. */
const levelingMissing = /\b(scope|plug|carried|carry_bidder_id|exclusions|proposal_url)\b/;
const migrationHint = (m: string) =>
  levelingMissing.test(m) && /column|schema cache/i.test(m)
    ? "Bid leveling needs migration 0105_bid_sheet_leveling.sql run in Supabase first."
    : notMissingError.test(m)
      ? "The bid sheet needs migration 0099_bid_sheets.sql run in Supabase first."
      : m;

// ------------------------------------------------------------------ create

/** Takeoff quantity for each template line, from the takeoff's counted lines. */
async function takeoffQuantities(oppId: string) {
  const { data } = await bidSheetClient(createClient())
    .from("takeoff_items")
    .select("scope_code, quantity, unit, is_pay_item, label")
    .eq("opportunity_id", oppId);
  const unitOf = new Map(CATALOG.map((l) => [l.code, l.uom]));
  return quantitiesFromTakeoff(data ?? [], (scope) => {
    const code = SCOPE_BY_CODE.get(scope)?.bidCode ?? null;
    return { code, unit: code ? (unitOf.get(code) ?? null) : null };
  });
}

/**
 * Starts the bid sheet from AHC's template: every line, the A GC Build rows at the
 * template's starter rates, and the takeoff's quantities. AHC subcontracts everything,
 * so lines start as subcontracted with the sub furnishing material; equipment (D) starts
 * as EPC-furnished vendor quotes.
 */
export async function createBidSheet(oppId: string): Promise<Result> {
  const denied = await requireBd();
  if (denied) return fail(denied);
  const client = db();
  const { data: user } = await createClient().auth.getUser();

  const { data: sheet, error } = await client
    .from("bid_sheets")
    .insert({ opportunity_id: oppId, created_by: user.user?.id ?? null })
    .select("id")
    .single();
  if (error || !sheet) return fail(migrationHint(error?.message ?? "Could not start the bid sheet."));

  const qty = await takeoffQuantities(oppId);
  const lines = CATALOG.map((l, i) => {
    const q = qty.get(l.code);
    return {
      sheet_id: sheet.id,
      section: l.section,
      code: l.code,
      name: l.name,
      uom: l.uom,
      sort: i,
      qty: q?.qty ?? (l.uom === "LS" ? 1 : null),
      qty_source: q ? "takeoff" : null,
      qty_note: q?.note ?? null,
      install: "sub",
      material: l.section === "D" ? "epc" : "sub",
    };
  });
  const gc = GC_SEED.map((r, i) => ({ sheet_id: sheet.id, sort: i, ...r }));
  const [a, b] = await Promise.all([client.from("bid_sheet_lines").insert(lines), client.from("bid_sheet_gc_rows").insert(gc)]);
  if (a.error || b.error) {
    await client.from("bid_sheets").delete().eq("id", sheet.id);
    return fail(a.error?.message ?? b.error?.message ?? "Could not start the bid sheet.");
  }
  paths(oppId);
  return { ok: true, data: true };
}

/** Pulls the takeoff's current quantities onto lines the estimator has not typed over. */
export async function refreshFromTakeoff(oppId: string, sheetId: string): Promise<Result<number>> {
  const denied = await requireBd();
  if (denied) return fail(denied);
  const client = db();
  const qty = await takeoffQuantities(oppId);
  const { data: lines } = await client.from("bid_sheet_lines").select("id, code, qty_source").eq("sheet_id", sheetId);
  let n = 0;
  for (const l of lines ?? []) {
    const q = qty.get(l.code);
    if (!q || l.qty_source === "entered") continue;
    await client.from("bid_sheet_lines").update({ qty: q.qty, qty_source: "takeoff", qty_note: q.note }).eq("id", l.id);
    n++;
  }
  paths(oppId);
  return { ok: true, data: n };
}

// ------------------------------------------------------------------ edits

const LINE_FIELDS = ["qty", "install", "material", "epc_material_amount", "carry", "ahc_estimate", "notes"] as const;
type LineField = (typeof LINE_FIELDS)[number];

export async function updateLine(oppId: string, lineId: string, field: LineField, value: string): Promise<Result> {
  const denied = await requireBd();
  if (denied) return fail(denied);
  if (!LINE_FIELDS.includes(field)) return fail("That field cannot be changed here.");
  const patch: Partial<BidSheetLine> = {};
  if (field === "qty" || field === "epc_material_amount" || field === "ahc_estimate") {
    const v = money(value);
    if (v !== null && (!Number.isFinite(v) || v < 0)) return fail("Enter a number of 0 or more.");
    patch[field] = v;
    if (field === "qty") patch.qty_source = v === null ? null : "entered";
  } else if (field === "install") {
    if (!["sub", "self", "ns"].includes(value)) return fail("Unknown choice.");
    patch.install = value;
  } else if (field === "material") {
    if (!["sub", "epc", "owner"].includes(value)) return fail("Unknown choice.");
    patch.material = value;
  } else if (field === "carry") {
    if (value && !["low", "avg", "high", "ahc"].includes(value)) return fail("Unknown carry basis.");
    patch.carry = value || null;
  } else {
    patch.notes = value.trim() || null;
  }
  const client = db();
  const { error } = await client.from("bid_sheet_lines").update(patch).eq("id", lineId);
  if (error) return fail(error.message);
  // A line carries one thing: picking a basis drops a bidder the line had picked. Before
  // 0105 there is no such column and nothing to drop, so that error is not an error.
  if (field === "carry" && value) {
    const { error: e2 } = await client.from("bid_sheet_lines").update({ carry_bidder_id: null }).eq("id", lineId);
    if (e2 && !levelingMissing.test(e2.message)) return fail(e2.message);
  }
  paths(oppId);
  return { ok: true, data: true };
}

/**
 * One bidder's price on one line, with what it covers (0105). An included price left
 * blank removes the entry; an exclusion or "in another line" is kept with no price, since
 * that is exactly what leveling needs to know.
 */
export async function setBidEntry(
  oppId: string,
  lineId: string,
  bidderId: string,
  entry: { amount: string; scope: string; plug: string },
): Promise<Result> {
  const denied = await requireBd();
  if (denied) return fail(denied);
  if (!(BID_SCOPES as string[]).includes(entry.scope)) return fail("Unknown scope.");
  const scope = entry.scope as BidScope;
  const amount = money(entry.amount);
  const plug = money(entry.plug);
  if (amount !== null && (!Number.isFinite(amount) || amount < 0)) return fail("Enter the bid as a dollar amount.");
  if (plug !== null && (!Number.isFinite(plug) || plug < 0)) return fail("Enter the plug as a dollar amount.");
  const client = db();
  if (scope === "included" && !amount) {
    const { error } = await client.from("bid_sheet_bids").delete().eq("line_id", lineId).eq("bidder_id", bidderId);
    if (error) return fail(error.message);
  } else {
    const row: { line_id: string; bidder_id: string; amount: number; scope: string; plug: number | null } = {
      line_id: lineId,
      bidder_id: bidderId,
      amount: amount ?? 0,
      scope,
      plug: scope === "excluded" ? plug : null,
    };
    const { error } = await client.from("bid_sheet_bids").upsert(row, { onConflict: "line_id,bidder_id" });
    if (error) return fail(migrationHint(error.message));
  }
  paths(oppId);
  return { ok: true, data: true };
}

/** Carries one bidder across a section, or none (null) to go back to the carry basis. */
export async function carryBidder(oppId: string, sheetId: string, section: string, bidderId: string | null): Promise<Result> {
  const denied = await requireBd();
  if (denied) return fail(denied);
  const client = db();
  const { error } = await client.from("bid_sheet_bidders").update({ carried: false }).eq("sheet_id", sheetId).eq("section", section).eq("carried", true);
  if (error) return fail(migrationHint(error.message));
  if (bidderId) {
    const { error: e2 } = await client.from("bid_sheet_bidders").update({ carried: true }).eq("id", bidderId).eq("sheet_id", sheetId).eq("section", section);
    if (e2) return fail(migrationHint(e2.message));
  }
  paths(oppId);
  return { ok: true, data: true };
}

/** One line carries one bidder of its own, or none (null) to follow its section again. */
export async function carryLineBidder(oppId: string, lineId: string, bidderId: string | null): Promise<Result> {
  const denied = await requireBd();
  if (denied) return fail(denied);
  const patch = bidderId ? { carry_bidder_id: bidderId, carry: null } : { carry_bidder_id: null };
  const { error } = await db().from("bid_sheet_lines").update(patch).eq("id", lineId);
  if (error) return fail(migrationHint(error.message));
  paths(oppId);
  return { ok: true, data: true };
}

export async function addBidder(oppId: string, sheetId: string, section: string, name: string): Promise<Result<BidSheetBidder>> {
  const denied = await requireBd();
  if (denied) return fail(denied);
  const clean = name.trim();
  if (!clean) return fail("Enter the bidder's name.");
  const client = db();
  const { count } = await client.from("bid_sheet_bidders").select("id", { count: "exact", head: true }).eq("sheet_id", sheetId).eq("section", section);
  const { data, error } = await client
    .from("bid_sheet_bidders")
    .insert({ sheet_id: sheetId, section, name: clean, sort: count ?? 0 })
    .select("*")
    .single();
  if (error || !data) return fail(error?.message ?? "Could not add the bidder.");
  paths(oppId);
  return { ok: true, data };
}

const BIDDER_STATUSES = ["invited", "intent", "received", "at_risk", "declined", "awarded"];
export async function updateBidder(
  oppId: string,
  bidderId: string,
  field: "name" | "status" | "exclusions" | "proposal_url",
  value: string,
): Promise<Result> {
  const denied = await requireBd();
  if (denied) return fail(denied);
  const v = value.trim();
  let patch: Partial<BidSheetBidder>;
  if (field === "name") {
    if (!v) return fail("A bidder needs a name.");
    patch = { name: v };
  } else if (field === "status") {
    if (!BIDDER_STATUSES.includes(value)) return fail("Unknown status.");
    patch = { status: value };
  } else if (field === "exclusions") {
    patch = { exclusions: v || null };
  } else if (field === "proposal_url") {
    if (v && !/^https?:\/\//i.test(v)) return fail("Paste the full link to the proposal, starting with https://");
    patch = { proposal_url: v || null };
  } else return fail("That field cannot be changed here.");
  const { error } = await db().from("bid_sheet_bidders").update(patch).eq("id", bidderId);
  if (error) return fail(migrationHint(error.message));
  paths(oppId);
  return { ok: true, data: true };
}

export async function removeBidder(oppId: string, bidderId: string): Promise<Result> {
  const denied = await requireBd();
  if (denied) return fail(denied);
  const { error } = await db().from("bid_sheet_bidders").delete().eq("id", bidderId);
  if (error) return fail(error.message);
  paths(oppId);
  return { ok: true, data: true };
}

const SHEET_NUMBERS = [
  "precon_weeks", "construction_weeks", "closeout_weeks", "insurance_pct", "bond_pct", "contingency_pct",
  "overhead_pct", "profit_pct", "sales_tax_pct", "escalation_pct", "allowances",
  "state_tax_pct", "prevailing_wage", "risk_escalation",
] as const;
export async function updateSheet(oppId: string, sheetId: string, field: string, value: string): Promise<Result> {
  const denied = await requireBd();
  if (denied) return fail(denied);
  const patch: Partial<BidSheet> = {};
  if ((SHEET_NUMBERS as readonly string[]).includes(field)) {
    const v = money(value) ?? 0;
    if (!Number.isFinite(v) || v < 0) return fail("Enter a number of 0 or more.");
    if (field.endsWith("_pct") && v >= 100) return fail("Enter a percent below 100.");
    patch[field as (typeof SHEET_NUMBERS)[number]] = v;
  } else if (field === "default_carry") {
    if (!["low", "avg", "high", "ahc"].includes(value)) return fail("Unknown carry basis.");
    patch.default_carry = value;
  } else if (field === "notes") patch.notes = value.trim() || null;
  else return fail("That field cannot be changed here.");
  const { error } = await db().from("bid_sheets").update(patch).eq("id", sheetId);
  if (error) return fail(error.message);
  paths(oppId);
  return { ok: true, data: true };
}

const GC_FIELDS = ["code", "item", "weekly_rate", "pct_precon", "pct_construction", "pct_closeout", "monthly_rate", "one_time", "notes"];
export async function updateGcRow(oppId: string, rowId: string, field: string, value: string): Promise<Result> {
  const denied = await requireBd();
  if (denied) return fail(denied);
  if (!GC_FIELDS.includes(field)) return fail("That field cannot be changed here.");
  let v: unknown = value.trim();
  if (!["code", "item", "notes"].includes(field)) {
    const m = money(value);
    if (m !== null && (!Number.isFinite(m) || m < 0)) return fail("Enter a number of 0 or more.");
    if (field.startsWith("pct_") && m !== null && m > 100) return fail("A share of time is 0 to 100%.");
    v = m;
  } else if (field !== "notes" && !v) return fail("This cannot be blank.");
  const patch = { [field]: field === "notes" ? v || null : v } as Partial<BidSheetGcRow>;
  const { error } = await db().from("bid_sheet_gc_rows").update(patch).eq("id", rowId);
  if (error) return fail(error.message);
  paths(oppId);
  return { ok: true, data: true };
}

export async function addGcRow(oppId: string, sheetId: string, kind: "staff" | "facility"): Promise<Result<BidSheetGcRow>> {
  const denied = await requireBd();
  if (denied) return fail(denied);
  const client = db();
  const { count } = await client.from("bid_sheet_gc_rows").select("id", { count: "exact", head: true }).eq("sheet_id", sheetId);
  const row =
    kind === "staff"
      ? { kind, code: "A-", item: "New role", weekly_rate: 0, pct_precon: 0, pct_construction: 100, pct_closeout: 0 }
      : { kind, code: "A-", item: "New cost", monthly_rate: 0, one_time: 0 };
  const { data, error } = await client.from("bid_sheet_gc_rows").insert({ sheet_id: sheetId, sort: (count ?? 0) + 100, ...row }).select("*").single();
  if (error || !data) return fail(error?.message ?? "Could not add the row.");
  paths(oppId);
  return { ok: true, data };
}

export async function removeGcRow(oppId: string, rowId: string): Promise<Result> {
  const denied = await requireBd();
  if (denied) return fail(denied);
  const { error } = await db().from("bid_sheet_gc_rows").delete().eq("id", rowId);
  if (error) return fail(error.message);
  paths(oppId);
  return { ok: true, data: true };
}

// ------------------------------------------------------------------ save as a bid revision

/**
 * Prices the sheet on the server (never trusting the page's numbers), saves the result as
 * a bid revision with its breakdown, and does what BD does when a price goes out.
 */
export async function saveAsBidRevision(oppId: string, formData: FormData): Promise<Result<{ price: number }>> {
  const denied = await requireBd();
  if (denied) return fail(denied);
  if (formData.get("confirm_submitted") !== "on") return fail("Confirm the proposal was actually sent before recording it.");
  const client = db();
  const s = await loadBidSheet(client, oppId);
  if (s.error || !s.sheet) return fail(s.error ? migrationHint(s.error) : "Start the bid sheet first.");

  const revision = String(formData.get("revision_type") ?? "final");
  if (!(REVISION_TYPES as readonly string[]).includes(revision)) return fail("Choose the revision type.");
  const submittedOn = String(formData.get("submitted_on") ?? "");
  if (!isIsoDate(submittedOn) || submittedOn > todayIso()) return fail("Enter the actual submission date, no later than today.");
  const decision = String(formData.get("expected_decision_date") ?? "").trim() || null;
  if (revision !== "indicative" && !decision) return fail("Enter the expected decision date. A best guess is fine.");
  const basis = String(formData.get("equipment_basis") ?? "epc_furnished");
  if (!(EQUIPMENT_BASES as readonly string[]).includes(basis)) return fail("Choose the equipment basis.");

  const entries = new Map(s.bids.map((b) => [`${b.line_id}:${b.bidder_id}`, b]));
  const priced = priceLines(s.lines, s.bidders, (lineId, bidderId) => entries.get(`${lineId}:${bidderId}`), s.sheet.default_carry as Carry);
  const prices = s.lines.map((l) => ({ code: l.code, section: l.section, price: priced.get(l.id)! }));
  const r = rollup(s.sheet, s.gc, prices);
  if ((r.missing || r.selfPending) && formData.get("allow_missing") !== "on") {
    return fail(`${r.missing + r.selfPending} line${r.missing + r.selfPending === 1 ? " has" : "s have"} no price yet. Price them, mark them not in scope, or tick "Save anyway".`);
  }
  const price = Math.round(r.sell * 100) / 100;

  const { data: opp, error: oppError } = await client.from("bd_opportunities").select("company_id, stage").eq("id", oppId).single();
  if (oppError || !opp) return fail(oppError?.message ?? "That bid no longer exists.");
  if (!isOpenStage(opp.stage)) return fail("Reopen the opportunity before recording a new submission.");
  const { data: user } = await createClient().auth.getUser();
  const me = user.user?.id ?? null;

  const { data: bid, error } = await client
    .from("bd_bids")
    .insert({
      opportunity_id: oppId,
      revision_type: revision,
      submitted_on: submittedOn,
      price,
      margin_pct: Number(s.sheet.profit_pct),
      equipment_basis: basis,
      exclusions: String(formData.get("exclusions") ?? "").trim() || null,
      notes: "From the bid sheet",
      created_by: me,
    })
    .select("id")
    .single();
  if (error || !bid) return fail(error?.message ?? "Could not save the bid.");

  const lines = breakdown(r, prices.filter((p) => p.section === "D").map((p) => ({ code: p.code, amount: p.price.amount ?? 0 })));
  const { error: lineError } = await client.from("bd_bid_cost_lines").insert(
    lines.map((l, i) => ({ bid_id: bid.id, category: l.category, label: l.label, amount: l.amount, source_file: "Bid sheet", source_row: i + 1 })),
  );
  if (lineError) return fail(`Bid saved, but its breakdown did not: ${lineError.message}`);

  await afterBidSubmitted(client, { oppId, opp, submittedOn, revision, decision, price, loggedBy: me });
  paths(oppId);
  revalidatePath(`/bd/clients/${opp.company_id}`);
  return { ok: true, data: { price } };
}

/** Atomic, opportunity-scoped update of the three GC duration inputs. */
export async function applyPricingSchedule(oppId:string,sheetId:string,input:PhaseInputs,basis:string):Promise<Result>{
 const denied=await requireBd();if(denied)return fail(denied);
 if(!basis.trim()||basis.length>4000)return fail("Provide a concise verified schedule basis.");
 if(!input.permitReview||!input.civil||!input.mechanical||!input.electrical||!input.commissioning)return fail("Confirm all key durations before applying.");
 let plan;try{plan=planBid(input)}catch{return fail("Invalid schedule inputs.");}
 const client=db(),{data:old,error:readError}=await client.from("bid_sheets").select("notes,updated_at").eq("id",sheetId).eq("opportunity_id",oppId).single();
 if(readError||!old)return fail("Estimate not found.");
 const note="Reviewed pricing schedule "+todayIso()+": "+basis.trim()+" | Inputs "+JSON.stringify(input);
 const {data,error}=await client.from("bid_sheets").update({precon_weeks:plan.pricing.precon,construction_weeks:plan.pricing.construction,closeout_weeks:plan.pricing.closeout,notes:[old.notes,note].filter(Boolean).join("\n")}).eq("id",sheetId).eq("opportunity_id",oppId).eq("updated_at",old.updated_at).select("id").single();
 if(error||!data)return fail(error?.message??"Estimate changed. Reload and retry.");
 paths(oppId);revalidatePath("/bd/opportunities/"+oppId+"/schedule");return {ok:true,data:true};
}
export async function applyEscalationScenario(oppId:string,sheetId:string,rows:{label:string;source:string;oldIndex:number;newIndex:number;months:number;exposureMonths:number;exposedCost:number}[]):Promise<Result>{
 const denied=await requireBd();if(denied)return fail(denied);
 if(!rows.length||rows.length>30||rows.some(r=>!r.label.trim()||!/^https?:\/\/[^\s]+$/i.test(r.source)||r.label.length>150||r.source.length>1000))return fail("Provide a category and source URL for every exposure.");
 let total:number;try{total=rows.reduce((sum,r)=>sum+escalationAllowance(r).allowance,0)}catch{return fail("Invalid escalation inputs.");}
 if(!Number.isFinite(total)||total>1e10)return fail("Allowance exceeds supported limits.");
 const client=db(),{data:old,error:readError}=await client.from("bid_sheets").select("notes,updated_at,escalation_pct").eq("id",sheetId).eq("opportunity_id",oppId).single();
 if(readError||!old)return fail("Estimate not found.");
 if(Number(old.escalation_pct)!==0)return fail("A flat escalation rate is already carried. Resolve it in commercial inputs before applying a separate scenario.");
 const {data,error}=await client.from("bid_sheets").update({risk_escalation:Math.round(total*100)/100,notes:[old.notes,"Reviewed escalation "+todayIso()+": "+JSON.stringify(rows)].filter(Boolean).join("\n")}).eq("id",sheetId).eq("opportunity_id",oppId).eq("updated_at",old.updated_at).select("id").single();
 if(error||!data)return fail(error?.message??"Estimate changed. Reload and retry.");
 paths(oppId);revalidatePath("/bd/opportunities/"+oppId+"/registers");return {ok:true,data:true};
}

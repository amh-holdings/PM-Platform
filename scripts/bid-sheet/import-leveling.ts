// Loads AHC leveling workbooks into BD bid sheets, then reads each sheet back and checks
// it prices to the workbook's own sell price. Dry run unless --apply.
//
//   npx tsx scripts/bid-sheet/import-leveling.ts <plan.json> [--apply] [--replace]
//
// plan.json: [{ "file": "...xlsx", "opportunityId": "uuid" | null, "create": {...} | null,
//              "updateSize": true }]
// "create" makes the BD opportunity first (fields as bd_opportunities columns).
// An opportunity that already has a bid sheet is skipped unless --replace.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { linePrice, rollup, type Carry } from "../../src/lib/bid-sheet";
import { readLeveling, type Leveling } from "./leveling-xlsx";

const ENV = Object.fromEntries(
  readFileSync(join(process.env.PM_ENV_DIR ?? process.cwd(), ".env.local"), "utf8")
    .split("\n")
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^"|"$/g, "")]),
);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db: any = createClient(ENV.NEXT_PUBLIC_SUPABASE_URL, ENV.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const CARRY: Record<string, Carry> = { Low: "low", Average: "avg", High: "high", "AHC Estimate": "ahc" };
const STATUS: Record<string, string> = {
  "bid received": "received", received: "received", "intent confirmed": "intent", intent: "intent", invited: "invited",
  "at risk": "at_risk", declined: "declined", awarded: "awarded",
};
const cents = (v: number) => Math.round(v * 100) / 100;
const pct = (v: number) => Math.round(v * 10000) / 100; // 0.08 -> 8
const money = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 });

/** Workbook line -> platform line fields. Same mapping check-leveling proves out. */
function lineFields(l: Leveling["lines"][number]) {
  const ownerCarry = l.carry === "Owner Furnished";
  return {
    install: l.required === "No" || l.carry === "Not in Scope" || (ownerCarry && l.section !== "D") ? "ns" : "sub",
    material: ownerCarry ? "owner" : l.furnish === "AHC" ? "epc" : "sub",
    carry: CARRY[l.carry] ?? null,
    required: ({ Yes: "yes", Review: "review", No: "no" } as Record<string, string>)[l.required] ?? "yes",
  };
}

async function must<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>, what: string): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
}

type PlanItem = { file: string; opportunityId: string | null; create?: Record<string, unknown> | null; updateSize?: boolean };

async function importOne(item: PlanItem, apply: boolean, replace: boolean, createdBy: string | null) {
  const lv = readLeveling(item.file);
  const mw = Number(lv.project.mwdc);
  console.log(`\n===== ${lv.file} -> ${item.opportunityId ?? `NEW "${item.create?.name}"`}`);
  if (!apply) {
    console.log(`  would load ${lv.lines.length} lines, ${lv.lines.reduce((s, l) => s + l.bids.length, 0)} prices, ${lv.gc.length} GC rows; workbook sell ${money(lv.sheetTotals.sell)}`);
    return;
  }

  let oppId = item.opportunityId;
  if (!oppId && item.create) {
    const row = await must(db.from("bd_opportunities").insert({ ...item.create, created_by: createdBy }).select("id").single(), "create opportunity");
    oppId = (row as { id: string }).id;
    console.log(`  created BD opportunity ${oppId}`);
  }
  if (!oppId) throw new Error("No opportunity.");
  if (item.updateSize && Number.isFinite(mw)) {
    const before = await must(db.from("bd_opportunities").select("size_mw_dc").eq("id", oppId).single(), "read size");
    await must(db.from("bd_opportunities").update({ size_mw_dc: mw }).eq("id", oppId), "update size");
    console.log(`  size ${(before as { size_mw_dc: unknown }).size_mw_dc ?? "blank"} -> ${mw} MWdc`);
  }

  const existing = (await must(db.from("bid_sheets").select("id").eq("opportunity_id", oppId), "find sheet")) as { id: string }[];
  if (existing.length && !replace) return console.log("  SKIPPED: already has a bid sheet (use --replace)");
  if (existing.length) await must(db.from("bid_sheets").delete().eq("opportunity_id", oppId), "delete old sheet");

  const r = lv.rates;
  const sheet = (await must(
    db.from("bid_sheets").insert({
      opportunity_id: oppId,
      precon_weeks: lv.schedule.precon, construction_weeks: lv.schedule.construction, closeout_weeks: lv.schedule.closeout,
      default_carry: CARRY[r.carry] ?? "avg",
      insurance_pct: pct(r.insurance), bond_pct: pct(r.bond), contingency_pct: pct(r.contingency), overhead_pct: pct(r.overhead), profit_pct: pct(r.profit),
      sales_tax_pct: pct(r.salesTax), escalation_pct: pct(r.escalationPct), state_tax_pct: pct(r.stateTax),
      allowances: cents(r.allowances), prevailing_wage: cents(r.prevailingWage), risk_escalation: cents(lv.riskEscalation),
      source_file: lv.file,
      notes: `Imported from ${lv.file} on ${new Date().toISOString().slice(0, 10)}. Workbook sell ${money(lv.sheetTotals.sell)}.`,
      created_by: createdBy,
    }).select("id").single(),
    "insert sheet",
  )) as { id: string };

  const lineRows = (await must(
    db.from("bid_sheet_lines").insert(
      lv.lines.map((l, i) => ({
        sheet_id: sheet.id, section: l.section, code: l.code, name: l.name || l.code, uom: l.uom || "LS", sort: i,
        qty: l.qty, qty_source: l.qty == null ? null : "entered",
        ahc_estimate: l.ahcEstimate == null ? null : cents(l.ahcEstimate), notes: l.notes || null, ...lineFields(l),
      })),
    ).select("id, code"),
    "insert lines",
  )) as { id: string; code: string }[];
  const lineId = new Map(lineRows.map((x) => [x.code, x.id]));

  // One bidder per (section, column name), described from the Bidders tab when it lists them.
  const tab = new Map(lv.bidders.map((b) => [b.name, b]));
  const keys: { section: string; name: string }[] = [];
  for (const l of lv.lines) for (const b of l.bids) if (!keys.some((k) => k.section === l.section && k.name === b.bidder)) keys.push({ section: l.section, name: b.bidder });
  const bidderRows = (await must(
    db.from("bid_sheet_bidders").insert(
      keys.map((k, i) => {
        const t = tab.get(k.name);
        return {
          sheet_id: sheet.id, section: k.section, name: k.name, sort: i,
          status: STATUS[(t?.status ?? "").toLowerCase()] ?? "received",
          contact: t?.contact || null, email: t?.email || null, notes: t?.notes || null,
        };
      }),
    ).select("id, section, name"),
    "insert bidders",
  )) as { id: string; section: string; name: string }[];
  const bidderId = new Map(bidderRows.map((b) => [`${b.section}|${b.name}`, b.id]));

  const bids = lv.lines.flatMap((l) => l.bids.map((b) => ({ line_id: lineId.get(l.code), bidder_id: bidderId.get(`${l.section}|${b.bidder}`), amount: cents(b.amount) })));
  if (bids.length) await must(db.from("bid_sheet_bids").insert(bids), "insert bids");

  await must(
    db.from("bid_sheet_gc_rows").insert(
      lv.gc.map((g, i) =>
        g.kind === "staff"
          ? { sheet_id: sheet.id, kind: "staff", code: g.code, item: g.item, weekly_rate: g.weekly, pct_precon: pct(g.precon), pct_construction: pct(g.construction), pct_closeout: pct(g.closeout), notes: g.notes || null, sort: i }
          : { sheet_id: sheet.id, kind: "facility", code: g.code, item: g.item, monthly_rate: g.monthly, one_time: g.oneTime, notes: g.notes || null, sort: i },
      ),
    ),
    "insert GC rows",
  );

  // Read back exactly as the app does and price it.
  const s = await must(db.from("bid_sheets").select("*").eq("id", sheet.id).single(), "read sheet");
  const lines = (await must(db.from("bid_sheet_lines").select("*").eq("sheet_id", sheet.id), "read lines")) as { id: string; section: string }[];
  const bidRows = (await must(db.from("bid_sheet_bids").select("line_id, amount").in("line_id", lines.map((l) => l.id)), "read bids")) as { line_id: string; amount: string }[];
  const gc = await must(db.from("bid_sheet_gc_rows").select("*").eq("sheet_id", sheet.id), "read gc");
  const byLine = new Map<string, number[]>();
  for (const b of bidRows) byLine.set(b.line_id, [...(byLine.get(b.line_id) ?? []), Number(b.amount)]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sx = s as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const roll = rollup(sx, gc as any, lines.map((l: any) => ({ section: l.section, price: linePrice(l, byLine.get(l.id) ?? [], sx.default_carry) })));
  const diff = roll.sell - lv.sheetTotals.sell;
  console.log(`  loaded ${lines.length} lines, ${bidRows.length} prices, ${bidderRows.length} bidders, ${(gc as unknown[]).length} GC rows`);
  console.log(`  platform sell ${money(roll.sell)} | workbook ${money(lv.sheetTotals.sell)} | difference ${money(diff)} ${Math.abs(diff) < 1 ? "TIES" : "DOES NOT TIE"}`);
}

const args = process.argv.slice(2);
const plan = JSON.parse(readFileSync(args[0], "utf8")) as PlanItem[];
const apply = args.includes("--apply");
const replace = args.includes("--replace");
(async () => {
  const createdBy = (ENV.IMPORT_CREATED_BY as string) || process.env.IMPORT_CREATED_BY || null;
  for (const item of plan) await importOne(item, apply, replace, createdBy);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * Sussex: move the released 90% electrical design forecast to January 2027.
 *
 * December's AFP was taken off on 12/22 because the work slipped. Undo leaves
 * the released entry sitting on the month it was planned for, which left a
 * forecast on December for a bill everyone knows is not going out.
 *
 * January is where it belongs: the AFP's own note put the Pure Power 90%
 * submittal at 12/23 with the DE page turn on 1/6/27, and the billing follows
 * the page turn.
 *
 * Only the month moves. planned_amount and actual_amount stay as they are,
 * which is how every other entry on this project looks, forecast rows
 * included, because the schedule-driven "Bill this period" flow writes both.
 * Zeroing one here would make this row the odd one out and understate the
 * line's remaining value.
 *
 * Usage:
 *   npx tsx scripts/billing/sussex-move-electrical-90-to-january-2026-12-22.mts
 *   npx tsx scripts/billing/sussex-move-electrical-90-to-january-2026-12-22.mts --apply
 */
import { createClient } from "@supabase/supabase-js";

const APPLY = process.argv.includes("--apply");
const PROJECT_ID = "39154377-bd1a-48ea-acdc-5d9b568863c9";
const ITEM = "1.01.8";
const FROM = "2026-12-01";
const TO = "2027-01-01";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });

type Line = { id: string; item_number: string; description: string };
type Entry = {
  id: string; billing_line_id: string; period_month: string;
  planned_amount: number | null; actual_amount: number | null;
  status: string; pay_application_id: string | null; notes: string | null;
};

const { data: linesRaw, error: lineErr } = await db
  .from("billing_lines")
  .select("id, item_number, description")
  .eq("project_id", PROJECT_ID);
if (lineErr) {
  console.error(`Could not read billing lines: ${lineErr.message}`);
  process.exit(1);
}
const lines = (linesRaw ?? []) as Line[];
const line = lines.find((l) => l.item_number === ITEM);
if (!line) {
  console.error(`No billing line ${ITEM} on this project.`);
  process.exit(1);
}

const { data: entriesRaw } = await db
  .from("billing_entries")
  .select("id, billing_line_id, period_month, planned_amount, actual_amount, status, pay_application_id, notes")
  .eq("billing_line_id", line.id);
const entries = (entriesRaw ?? []) as Entry[];
const row = entries.find((e) => e.period_month === FROM);

console.log(`\nSussex ${ITEM} ${line.description} - ${APPLY ? "APPLY" : "DRY RUN"}`);
console.log("=".repeat(78));

if (!row) {
  const already = entries.find((e) => e.period_month === TO);
  console.log(already ? `Already on ${TO}. Nothing to do.` : `No entry on ${FROM}. Nothing to move.`);
  process.exit(0);
}

// Moving a billed entry would rewrite history. Only a forecast moves.
if (row.status !== "forecast" || row.pay_application_id) {
  console.error(`REFUSED: this entry is ${row.status}${row.pay_application_id ? " and sits on a pay application" : ""}. Only an unbilled forecast moves.`);
  process.exit(1);
}
if (entries.some((e) => e.period_month === TO)) {
  console.error(`REFUSED: ${ITEM} already has an entry on ${TO}. Merge them by hand rather than making a second one.`);
  process.exit(1);
}

console.log(`  month    ${FROM} -> ${TO}`);
console.log(`  planned  ${Number(row.planned_amount ?? 0).toFixed(2)}  (unchanged)`);
console.log(`  actual   ${Number(row.actual_amount ?? 0).toFixed(2)}  (unchanged)`);
console.log(`  status   ${row.status}  (unchanged)`);
console.log("=".repeat(78));

if (!APPLY) {
  console.log("\nDry run. Nothing written. Re-run with --apply.");
  process.exit(0);
}

const why = `Moved from ${FROM} to ${TO} on 12/22: December was not billed, and the 90% design bills after the DE page turn on 1/6/27.`;
const { error } = await db
  .from("billing_entries")
  .update({ period_month: TO, notes: [row.notes, why].filter(Boolean).join(" | ") })
  .eq("id", row.id);
if (error) {
  console.error(`Update refused: ${error.message}`);
  process.exit(1);
}
console.log(`  OK   ${ITEM} moved to ${TO}`);

const { data: after } = await db
  .from("billing_entries")
  .select("period_month, planned_amount, actual_amount, status, billing_line_id")
  .in("billing_line_id", lines.map((l) => l.id))
  .order("period_month");
const label = new Map(lines.map((l) => [l.id, `${l.item_number} ${l.description}`]));
console.log("\nSussex billing entries now:");
for (const e of (after ?? []) as Entry[]) {
  console.log(
    `  ${e.period_month}  ${String(e.status).padEnd(11)} ${Number(e.actual_amount ?? e.planned_amount ?? 0).toFixed(2).padStart(11)}  ${String(label.get(e.billing_line_id)).slice(0, 34)}`,
  );
}

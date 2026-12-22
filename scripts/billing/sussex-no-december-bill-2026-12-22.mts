/**
 * Sussex: no bill is going out for December 2026.
 *
 * AFP 5 was a pencil copy, and its own note said what to do if the work did
 * not land: "Take it off if it slips." Zarina confirmed on 12/22 that we are
 * not submitting for this month, so this takes it off.
 *
 * It does exactly what the app's own Undo does (undoPayApplication in
 * pay-app-actions.ts), rather than inventing a status:
 *
 *   1. every billing entry on the AFP goes back to pay_application_id null
 *      and status 'forecast', so the money is released rather than lost
 *   2. the pay_applications row is deleted, and its lines cascade
 *
 * There is no "not billed this month" status to set instead. The status
 * column is free text with no constraint, and the billing pages only know
 * draft, submitted, approved and paid, so a word invented here would render
 * as an unknown state or slip through a filter as something it is not.
 *
 * The same undo rules are applied first: an AFP that was submitted, approved
 * or paid is refused. AFP 5 is a draft that never went out.
 *
 * The AFP's note is carried onto the released entry before the row goes, so
 * the reason December was skipped survives the delete.
 *
 * Deliberately NOT done: moving the released entry off December. It reverts
 * to a forecast sitting on the month it was planned for, which is what Undo
 * does. Where that forecast belongs now is a judgement about when the 90%
 * electrical design actually bills, and that is Zarina's call, not a
 * side effect of cancelling an AFP.
 *
 * Usage:
 *   npx tsx scripts/billing/sussex-no-december-bill-2026-12-22.mts
 *   npx tsx scripts/billing/sussex-no-december-bill-2026-12-22.mts --apply
 */
import { createClient } from "@supabase/supabase-js";

import { canUndoPayApplication } from "../../src/lib/pay-app-undo";

const APPLY = process.argv.includes("--apply");
const PROJECT_ID = "39154377-bd1a-48ea-acdc-5d9b568863c9";
const APP_NUMBER = "AFP 5";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });

type App = {
  id: string; app_number: string; status: string; period_start: string; period_end: string;
  total_completed: number | null; amount_due: number | null; notes: string | null;
  submitted_at: string | null; approved_at: string | null; paid_at: string | null;
};
type Entry = {
  id: string; billing_line_id: string; period_month: string;
  planned_amount: number | null; actual_amount: number | null; status: string; notes: string | null;
};

const { data: appRow, error } = await db
  .from("pay_applications")
  .select("id, app_number, status, period_start, period_end, total_completed, amount_due, notes, submitted_at, approved_at, paid_at")
  .eq("project_id", PROJECT_ID)
  .eq("app_number", APP_NUMBER)
  .maybeSingle();
if (error) {
  console.error(`Could not read ${APP_NUMBER}: ${error.message}`);
  process.exit(1);
}
if (!appRow) {
  console.log(`${APP_NUMBER} is not there. Nothing to take off.`);
  process.exit(0);
}
const app = appRow as App;

// The app's own rule, not a second copy of it.
const check = canUndoPayApplication({
  app_number: app.app_number,
  status: app.status,
  submitted_at: app.submitted_at,
  approved_at: app.approved_at,
  paid_at: app.paid_at,
});

console.log(`\nSussex - no December bill - ${APPLY ? "APPLY" : "DRY RUN"}`);
console.log("=".repeat(86));
console.log(`  ${app.app_number}  ${app.status}  ${app.period_start} to ${app.period_end}`);
console.log(`  completed ${Number(app.total_completed ?? 0).toFixed(2)}, due ${Number(app.amount_due ?? 0).toFixed(2)}`);
console.log(`  submitted ${app.submitted_at ?? "never"}, approved ${app.approved_at ?? "never"}, paid ${app.paid_at ?? "never"}`);
if (!check.ok) {
  console.error(`\n  REFUSED: ${check.reason}`);
  process.exit(1);
}
console.log("  Undo check: passes, this is a draft that never went out.");

const { data: entriesRaw } = await db
  .from("billing_entries")
  .select("id, billing_line_id, period_month, planned_amount, actual_amount, status, notes")
  .eq("pay_application_id", app.id);
const entries = (entriesRaw ?? []) as Entry[];

const { data: linesRaw } = await db
  .from("billing_lines")
  .select("id, item_number, description")
  .eq("project_id", PROJECT_ID);
const lineLabel = new Map(
  ((linesRaw ?? []) as { id: string; item_number: string; description: string }[]).map((l) => [l.id, `${l.item_number} ${l.description}`]),
);

console.log(`\n  ${entries.length} billing entr${entries.length === 1 ? "y" : "ies"} to release back to forecast:`);
for (const e of entries) {
  console.log(
    `    ${e.period_month}  ${String(lineLabel.get(e.billing_line_id) ?? "?").slice(0, 36).padEnd(37)} ${Number(e.actual_amount ?? e.planned_amount ?? 0).toFixed(2).padStart(11)}  ${e.status} -> forecast`,
  );
}
console.log("=".repeat(86));
console.log(`\nThen ${app.app_number} is deleted. Its lines cascade.`);
console.log("The released entries stay on their planned month. Moving them is a separate call.");

if (!APPLY) {
  console.log("\nDry run. Nothing written. Re-run with --apply.");
  process.exit(0);
}

// Carry the AFP's reasoning onto the entries before the row that holds it goes.
const why = `December 2026 not billed, confirmed 12/22. From ${app.app_number}: ${(app.notes ?? "").trim()}`;
for (const e of entries) {
  const { error: nErr } = await db
    .from("billing_entries")
    .update({ notes: [e.notes, why].filter(Boolean).join(" | ") })
    .eq("id", e.id);
  if (nErr) console.log(`  ! could not carry the note onto ${e.id}: ${nErr.message}`);
}

const { data: released, error: relErr } = await db
  .from("billing_entries")
  .update({ pay_application_id: null, status: "forecast" })
  .eq("pay_application_id", app.id)
  .select("id");
if (relErr) {
  console.error(`Release failed, nothing deleted: ${relErr.message}`);
  process.exit(1);
}
console.log(`  OK   released ${(released ?? []).length} entr${(released ?? []).length === 1 ? "y" : "ies"} back to forecast`);

const { error: delErr } = await db
  .from("pay_applications")
  .delete()
  .eq("id", app.id)
  .eq("project_id", PROJECT_ID);
if (delErr) {
  console.error(`  FAIL could not delete ${app.app_number}: ${delErr.message}`);
  console.error("  The entries are already released, so re-run is safe once this is fixed.");
  process.exit(1);
}
console.log(`  OK   ${app.app_number} removed`);

const { data: after } = await db
  .from("pay_applications")
  .select("app_number, status, period_start, period_end, amount_due")
  .eq("project_id", PROJECT_ID)
  .order("period_end");
console.log("\nSussex pay applications now:");
for (const a of (after ?? []) as App[]) {
  console.log(`  ${String(a.app_number).padEnd(7)} ${String(a.status).padEnd(10)} ${a.period_start} to ${a.period_end}  ${Number(a.amount_due ?? 0).toFixed(2).padStart(11)}`);
}

/**
 * Sussex: line the app's cost code numbers up with IBT's.
 *
 * Maria Esparza confirmed on 12/22 what the job cost report is: "The JC
 * report is showing all the cost codes for the project (the full list),
 * there's no alternate list of cost codes for the project." So the report is
 * the authoritative IBT chart, and anywhere our number disagrees with theirs
 * for the same scope, ours is the one to move.
 *
 * Two scopes carry a different number in each system. Same work, same name,
 * different code:
 *
 *   Structural Design              ours 100-1030, theirs 200-1030
 *   Racking, Mounting & Trackers   ours 200-1030, theirs 200-1035
 *
 * They interlock, which is why this is one script and not two. 200-1030 is
 * occupied on our side by Racking, so Racking moves to 200-1035 first and
 * Structural Design follows it into the vacated 200-1030. Done in the other
 * order, the second move collides with the first.
 *
 * Renumbering is safe here because nothing joins on the code text. Linked
 * tasks, the purchase order, subcontractors, cost forecasts, change order
 * lines and the RFP round all reference cost_code_id, so they travel with
 * the row and the estimates and actuals are untouched.
 *
 * NOT done here, because they are scope decisions rather than numbering:
 *
 *   200-1050  ours Switchboards & MV Switchgear, theirs AC/MV Cabling &
 *             Conductors. Two different scopes on one number, and ours
 *             carries a real estimate.
 *   800-1030  ours TVIG Annex A - LNTP, theirs Project Management. Our three
 *             Annex A lines are AHC's own and have no counterpart on IBT's
 *             books, so they are sitting on numbers IBT uses for something
 *             else.
 *
 * Usage:
 *   npx tsx scripts/project-financials/sussex-match-ibt-cost-codes-2026-12-22.mts
 *   npx tsx scripts/project-financials/sussex-match-ibt-cost-codes-2026-12-22.mts --apply
 */
import { createClient } from "@supabase/supabase-js";

const APPLY = process.argv.includes("--apply");
const PROJECT_ID = "39154377-bd1a-48ea-acdc-5d9b568863c9";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });

/** In order. Each step frees the number the next one needs. */
const MOVES: { from: string; to: string; expectName: string }[] = [
  { from: "200-1030", to: "200-1035", expectName: "Racking, Mounting & Trackers" },
  { from: "100-1030", to: "200-1030", expectName: "Structural Design" },
];

type Row = {
  id: string; code: string; name: string;
  estimated_cost: number | null; actual_cost: number | null;
  linked_task_wbs_codes: string[] | null; procurement_order_id: string | null; subcontractor_id: string | null;
};

const { data: raw, error } = await db
  .from("cost_codes")
  .select("id, code, name, estimated_cost, actual_cost, linked_task_wbs_codes, procurement_order_id, subcontractor_id")
  .eq("project_id", PROJECT_ID);
if (error) {
  console.error(`Could not read cost codes: ${error.message}`);
  process.exit(1);
}
const rows = raw as Row[];
const byCode = new Map(rows.map((r) => [r.code, r]));

console.log(`\nSussex cost code numbering against IBT's chart - ${APPLY ? "APPLY" : "DRY RUN"}`);
console.log("=".repeat(92));

const problems: string[] = [];
const planned: { row: Row; to: string }[] = [];
// Codes this run will free up, so a later move onto one is not a false clash.
const freed = new Set<string>();

for (const m of MOVES) {
  const row = byCode.get(m.from);
  if (!row) {
    const already = byCode.get(m.to);
    if (already && already.name === m.expectName) {
      console.log(`  ${m.to.padEnd(10)} ${m.expectName.slice(0, 32).padEnd(33)} already on IBT's number`);
      freed.add(m.from);
      continue;
    }
    problems.push(`${m.from}: not on this project, and ${m.to} does not hold "${m.expectName}" either`);
    continue;
  }
  // The number alone proves nothing. The name has to say it is the same scope.
  if (row.name !== m.expectName) {
    problems.push(`${m.from}: we call it "${row.name}", this move expects "${m.expectName}" - skipped`);
    continue;
  }
  const occupant = byCode.get(m.to);
  if (occupant && !freed.has(m.to)) {
    problems.push(`${m.to}: still held by "${occupant.name}" - skipped`);
    continue;
  }
  console.log(`  ${m.from} -> ${m.to}  ${row.name}`);
  console.log(
    `${" ".repeat(14)}est ${Number(row.estimated_cost ?? 0).toFixed(2)}, act ${Number(row.actual_cost ?? 0).toFixed(2)}, ` +
      `${(row.linked_task_wbs_codes ?? []).length} linked task(s)${row.procurement_order_id ? ", a purchase order" : ""}${row.subcontractor_id ? ", a subcontractor" : ""} - all carried, nothing re-keyed`,
  );
  planned.push({ row, to: m.to });
  freed.add(m.from);
}

console.log("=".repeat(92));
for (const p of problems) console.log(`  ! ${p}`);
console.log(`\n${planned.length} code(s) to renumber. No estimate, actual or link changes.`);

if (!planned.length || !APPLY) {
  if (!APPLY) console.log("\nDry run. Nothing written. Re-run with --apply.");
  process.exit(problems.length ? 1 : 0);
}

for (const p of planned) {
  const { error: e } = await db.from("cost_codes").update({ code: p.to }).eq("id", p.row.id);
  console.log(e ? `  FAIL ${p.row.code} -> ${p.to}: ${e.message}` : `  OK   ${p.row.code} -> ${p.to}  ${p.row.name}`);
}

const { data: after } = await db
  .from("cost_codes")
  .select("code, name, estimated_cost, actual_cost")
  .eq("project_id", PROJECT_ID)
  .in("code", ["100-1030", "200-1030", "200-1035", "200-1050", "800-1030"])
  .order("code");
console.log("\nThe numbers that were in question:");
for (const r of (after ?? []) as Row[]) {
  console.log(`  ${r.code.padEnd(10)} ${r.name.slice(0, 36).padEnd(37)} est ${Number(r.estimated_cost ?? 0).toFixed(2)}`);
}

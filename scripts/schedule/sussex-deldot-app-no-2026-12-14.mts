/**
 * Sussex DelDOT entrance: record the permit application number, 2026-12-14.
 *
 * The entrance permit runs through DelDOT application 0000077656 with James
 * Smith, the Entrance Permit Supervisor, and that number appears nowhere in
 * the app. It is the number anyone chasing this permit has to quote, and
 * today it only exists inside an email thread.
 *
 * No dates change. The record confirms the dates rather than moving them:
 * DelDOT returned comments 12/04, accepted the reduced-cover alternative
 * 12/10, and the revised Rev I set went back to James on 12/14.
 *
 * Usage:
 *   npx tsx scripts/schedule/sussex-deldot-app-no-2026-12-14.mts
 *   npx tsx scripts/schedule/sussex-deldot-app-no-2026-12-14.mts --apply
 */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const APPLY = process.argv.includes("--apply");
const PROJECT_ID = "39154377-bd1a-48ea-acdc-5d9b568863c9";

function env(): Record<string, string> {
  const e: Record<string, string> = {};
  let t = "";
  try { t = readFileSync(".env.local", "utf8"); } catch { return e; }
  for (const l of t.split("\n")) {
    const s = l.trim();
    if (!s || s.startsWith("#")) continue;
    const i = s.indexOf("=");
    if (i === -1) continue;
    e[s.slice(0, i)] = s.slice(i + 1);
  }
  return e;
}
const fe = env();
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? fe.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? fe.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { console.error("Missing Supabase env."); process.exit(1); }
const db = createClient(url, key, { auth: { persistSession: false } });

const NOTE =
  "DelDOT application 0000077656, James Smith, Entrance Permit Supervisor, 302-853-1342. " +
  "12/04 DelDOT review: 15 in RCP and paved entrance to their detail, plus a schedule for the entrance work. " +
  "12/10 DelDOT accepted a 15 in Class V RCP with reduced cover. " +
  "12/14 Rev I entrance plan submitted (sheet C05.5). " +
  "Still owed to DelDOT: the entrance work schedule.";

const PLAN: [string, string][] = [["2.2.2.5", NOTE]];

const { data: rows, error } = await db
  .from("schedule_tasks")
  .select("id, wbs_code, task_name, description, status, start_date, end_date")
  .eq("project_id", PROJECT_ID)
  .in("wbs_code", PLAN.map(([w]) => w));
if (error) { console.error(error.message); process.exit(1); }

console.log(`\nSussex DelDOT notes - ${APPLY ? "APPLY" : "DRY RUN"}`);
console.log("=".repeat(76));
const changes: { id: string; wbs: string; note: string }[] = [];
for (const [wbs, note] of PLAN) {
  const r = (rows as { id: string; wbs_code: string; task_name: string; description: string | null; status: string; start_date: string; end_date: string }[]).find((x) => x.wbs_code === wbs);
  if (!r) { console.log(`  ! ${wbs} not found`); continue; }
  console.log(`${wbs}  ${r.task_name}`);
  console.log(`  status ${r.status}, ${r.start_date} -> ${r.end_date} (unchanged)`);
  console.log(`  note now: ${r.description ?? "(none)"}`);
  console.log(`  note new: ${note}`);
  if ((r.description ?? "") !== note) changes.push({ id: r.id, wbs, note });
}
console.log("=".repeat(76));
console.log(`${changes.length} note(s) to write. No dates and no statuses change.`);
if (!changes.length || !APPLY) {
  if (!APPLY) console.log("\nDry run. Nothing written. Re-run with --apply.");
  process.exit(0);
}
for (const c of changes) {
  const { error: e2 } = await db.from("schedule_tasks").update({ description: c.note }).eq("id", c.id);
  console.log(e2 ? `  FAIL ${c.wbs}: ${e2.message}` : `  OK   ${c.wbs}`);
}

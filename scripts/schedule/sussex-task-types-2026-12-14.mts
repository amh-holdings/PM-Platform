/**
 * Five Sussex rows that nobody can mark Complete, 2026-12-14.
 *
 * The Type column decides where a row's percent is allowed to come from.
 * Construction takes it only from an approved daily report, and an
 * unclassified row is locked outright - both on purpose, so a civil activity
 * cannot be called done with no report behind it. The cost of getting the
 * type wrong is that the status goes green and the progress stays on "No
 * report", which is what Zarina hit on DEQ Inspection.
 *
 * Mark's civil schedule carries four hold points and inspections inside
 * section 4, all typed Construction, so none of them can ever be signed off.
 * Two of them are the hold points he specifically flagged: "get controls
 * signed off before clearing." A fifth row, County Site Plan Approval, is
 * already sitting at status Complete with a null percent - the stuck state,
 * live on the page today.
 *
 * Types follow the convention already in this project rather than a new one:
 *
 *   deliverable  something received or released, signed off by a person.
 *                2.2.6 All Permits Received and 3.21 Equipment pads accepted
 *                and released are both typed this way.
 *   inspection   a third-party or owner visit that passes. 4.5.04, 4.5.05,
 *                4.5.10 and 4.5.12 are all typed this way.
 *
 * Deliberately NOT touched: 4.0 Bat Restriction Period, which is also blank.
 * A seasonal no-clearing window is none of the four kinds - it is a
 * constraint, not work, and nobody ever marks it complete. Blank means locked,
 * and locked is the right answer for a row that should never be signed off.
 *
 * Also not touched: 4.2.3.8 CIVIL COMPLETE, 4.6, 4.7 and 4.8, which are
 * milestones typed Construction. Those are completion markers at the end of
 * construction work, and their percent following the work beneath them is
 * correct. The four here are gates at the START of work, which is the
 * difference.
 *
 * Usage:
 *   npx tsx scripts/schedule/sussex-task-types-2026-12-14.mts
 *   npx tsx scripts/schedule/sussex-task-types-2026-12-14.mts --apply
 */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

import { progressFromStatus } from "../../src/lib/schedule-task-type";

const APPLY = process.argv.includes("--apply");
const PROJECT_ID = "39154377-bd1a-48ea-acdc-5d9b568863c9";

function loadEnvLocal(): Record<string, string> {
  const env: Record<string, string> = {};
  let text = "";
  try {
    text = readFileSync(".env.local", "utf8");
  } catch {
    return env;
  }
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq === -1) continue;
    env[t.slice(0, eq)] = t.slice(eq + 1);
  }
  return env;
}

const fileEnv = loadEnvLocal();
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? fileEnv.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? fileEnv.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });

/** [wbs, expected current type (null = blank), new type, why] */
const PLAN: [string, string | null, "deliverable" | "inspection", string][] = [
  ["2.2.1.2", null, "deliverable", "already Complete with no percent - the stuck row"],
  ["4.2.1.01", "construction", "deliverable", "permits in hand + SCD pre-con, same as 2.2.6"],
  ["4.2.1.05", "construction", "inspection", "SCD / CCR inspect the controls"],
  ["4.2.2.06", "construction", "deliverable", "a release gate, same as 3.21"],
  ["4.2.3.7", "construction", "inspection", "final stabilization inspection"],
];

const { data: rows, error } = await db
  .from("schedule_tasks")
  .select("id, wbs_code, task_name, task_type, status, pct_complete, status_source, is_milestone")
  .eq("project_id", PROJECT_ID)
  .in("wbs_code", PLAN.map(([w]) => w));
if (error) {
  console.error(`Could not read the schedule: ${error.message}`);
  process.exit(1);
}

type Row = {
  id: string;
  wbs_code: string;
  task_name: string;
  task_type: string | null;
  status: string | null;
  pct_complete: number | null;
  status_source: string | null;
};
const byWbs = new Map((rows as Row[]).map((r) => [r.wbs_code, r]));

console.log(`\nSussex task types - ${APPLY ? "APPLY" : "DRY RUN"}`);
console.log("=".repeat(104));
console.log(
  `${"WBS".padEnd(10)}  ${"Task".padEnd(44)}  ${"Now".padEnd(13)}  ${"Becomes".padEnd(12)}  ${"Status".padEnd(12)}  Pct`,
);
console.log("-".repeat(104));

type Change = { row: Row; to: string; pct: number | null; source: string | null; pctChanges: boolean };
const changes: Change[] = [];
const problems: string[] = [];

for (const [wbs, expected, to, why] of PLAN) {
  const row = byWbs.get(wbs);
  if (!row) {
    problems.push(`${wbs}: not in the schedule`);
    continue;
  }
  // Refuse a row that is not in the state this change was reasoned about.
  // Anything else means somebody has edited it since, and a blind overwrite
  // would undo their work.
  if ((row.task_type ?? null) !== expected) {
    problems.push(
      `${wbs}: expected type ${expected ?? "(blank)"}, found ${row.task_type ?? "(blank)"} - skipped`,
    );
    continue;
  }

  // The same rule the UI uses, not a second copy of it: once the row is typed,
  // what would a status of Complete imply for its percent?
  const implied = progressFromStatus({ taskType: to, status: row.status, currentPct: row.pct_complete });
  const pct = implied ? implied.pct_complete : row.pct_complete;
  const source = implied ? implied.status_source : row.status_source;

  console.log(
    `${wbs.padEnd(10)}  ${String(row.task_name).slice(0, 44).padEnd(44)}  ` +
      `${String(row.task_type ?? "(blank)").padEnd(13)}  ${to.padEnd(12)}  ` +
      `${String(row.status ?? "-").padEnd(12)}  ${row.pct_complete ?? "null"}` +
      `${implied ? ` -> ${implied.pct_complete ?? "null"}` : ""}`,
  );
  console.log(`${" ".repeat(12)}${why}`);
  changes.push({ row, to, pct, source, pctChanges: Boolean(implied) });
}

console.log("-".repeat(104));
for (const p of problems) console.log(`  ! ${p}`);
console.log(
  `\n${changes.length} row(s) to retype, ${changes.filter((c) => c.pctChanges).length} of which also get a percent.`,
);
console.log("4.0 Bat Restriction Period stays blank on purpose - a seasonal window is not work.");

if (!changes.length) process.exit(problems.length ? 1 : 0);

if (!APPLY) {
  console.log("\nDry run. Nothing written. Re-run with --apply.");
  process.exit(0);
}

let done = 0;
for (const c of changes) {
  const patch: Record<string, unknown> = { task_type: c.to };
  if (c.pctChanges) {
    patch.pct_complete = c.pct;
    patch.status_source = c.source;
  }
  const { error: upErr } = await db.from("schedule_tasks").update(patch).eq("id", c.row.id);
  if (upErr) {
    console.log(`  FAIL ${c.row.wbs_code}: ${upErr.message}`);
    continue;
  }
  done += 1;
  console.log(`  OK   ${c.row.wbs_code} -> ${c.to}${c.pctChanges ? ` (pct ${c.pct ?? "null"})` : ""}`);
}

const { data: after } = await db
  .from("schedule_tasks")
  .select("wbs_code, task_type, status, pct_complete")
  .eq("project_id", PROJECT_ID)
  .in("wbs_code", PLAN.map(([w]) => w))
  .order("wbs_code");
console.log(`\nApplied ${done} of ${changes.length}.`);
for (const r of (after ?? []) as Row[]) {
  console.log(`  ${r.wbs_code.padEnd(10)} ${String(r.task_type ?? "(blank)").padEnd(13)} ${String(r.status).padEnd(12)} pct=${r.pct_complete ?? "null"}`);
}
process.exit(done === changes.length ? 0 : 1);

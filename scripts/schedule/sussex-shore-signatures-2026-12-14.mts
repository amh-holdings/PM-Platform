/**
 * Sussex 2.2.2.3 Shore signatures: complete, 2026-12-01.
 *
 * Mark Wooley sent the executed Shore Properties, Incorporated documents to
 * Phil on 1 December at 2:59 PM Eastern, subject "Power of attorney". Zarina
 * opened the file and confirmed both landowner forms are there and the notary
 * block is executed, which is the thing John flagged on 11/30: "please note
 * that one of those forms requires a notary!"
 *
 * The row has been reading ten days late on a task that was actually finished
 * three days before its planned date. The only copy of the proof lives in an
 * inbox rather than in Drive or the app, which is exactly the gap the
 * Documents sync is being built to close.
 *
 * Finishing early pulls the date in, so the script prints the reflow before
 * writing anything. 2.2.2.5 is already In Progress with its own actual start
 * of 12/02, so its finish-to-start link is spent and it should not move.
 * Printing the plan is how that gets checked rather than assumed.
 *
 * Usage:
 *   npx tsx scripts/schedule/sussex-shore-signatures-2026-12-14.mts
 *   npx tsx scripts/schedule/sussex-shore-signatures-2026-12-14.mts --apply
 */
import { readFileSync } from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { progressFromStatus } from "../../src/lib/schedule-task-type";

const APPLY = process.argv.includes("--apply");
const PROJECT_ID = "39154377-bd1a-48ea-acdc-5d9b568863c9";
const WBS = "2.2.2.3";
const ACTUAL_FINISH = "2026-12-01";

function envLocal(): Record<string, string> {
  const e: Record<string, string> = {};
  let t = "";
  try {
    t = readFileSync(".env.local", "utf8");
  } catch {
    return e;
  }
  for (const line of t.split("\n")) {
    const s = line.trim();
    if (!s || s.startsWith("#")) continue;
    const i = s.indexOf("=");
    if (i === -1) continue;
    e[s.slice(0, i)] = s.slice(i + 1);
  }
  return e;
}
const fe = envLocal();
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? fe.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? fe.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}
const db: SupabaseClient = createClient(url, key, { auth: { persistSession: false } });

const { loadScheduleContext, syncScheduleDates } = await import("../../src/lib/schedule-sync-server");
const { planScheduleSync } = await import("../../src/lib/schedule-sync");

type Row = {
  id: string;
  wbs_code: string;
  task_name: string;
  status: string | null;
  task_type: string | null;
  pct_complete: number | null;
  status_source: string | null;
  start_date: string;
  end_date: string;
  duration_days: number | null;
};

const { data, error } = await db
  .from("schedule_tasks")
  .select("id, wbs_code, task_name, status, task_type, pct_complete, status_source, start_date, end_date, duration_days")
  .eq("project_id", PROJECT_ID)
  .eq("wbs_code", WBS)
  .maybeSingle();
if (error || !data) {
  console.error(`Could not read ${WBS}: ${error?.message ?? "not found"}`);
  process.exit(1);
}
const row = data as Row;

// The same rule the app uses, not a second copy of it.
const implied = progressFromStatus({
  taskType: row.task_type,
  status: "Complete",
  currentPct: row.pct_complete,
});

console.log(`\nSussex ${WBS} ${row.task_name} - ${APPLY ? "APPLY" : "DRY RUN"}`);
console.log("=".repeat(78));
console.log(`  status    ${row.status} -> Complete`);
console.log(`  finish    ${row.end_date} -> ${ACTUAL_FINISH}  (start ${row.start_date} unchanged)`);
console.log(`  percent   ${row.pct_complete ?? "null"} -> ${implied ? implied.pct_complete : "unchanged"}`);
console.log(`  type      ${row.task_type ?? "(blank)"}`);
if (!implied) {
  console.log(`\n  ! Complete implies no percent on a ${row.task_type ?? "blank"} row. Check the type first.`);
  process.exit(1);
}

// What finishing three days early does to everything downstream. Computed on
// the schedule as it WOULD be, not as it is, so the answer is about this
// change rather than about drift that was already there.
const ctx = await loadScheduleContext(db as never, PROJECT_ID);
if (!ctx) {
  console.error("Could not load the schedule for the reflow preview.");
  process.exit(1);
}
const tasks = (ctx.tasks as unknown as Record<string, unknown>[]).map((t) =>
  t.wbs_code === WBS
    ? { ...t, status: "Complete", pct_complete: 100, end_date: ACTUAL_FINISH }
    : t,
);
const moves = planScheduleSync(tasks as never, { calendar: ctx.calendar, dataDate: ctx.dataDate });

console.log("-".repeat(78));
if (!moves.length) {
  console.log("Reflow: nothing downstream moves.");
} else {
  console.log(`Reflow: ${moves.length} row(s) would move.`);
  const byWbs = new Map(
    (ctx.tasks as unknown as { wbs_code: string; task_name: string; start_date: string; end_date: string }[]).map((t) => [t.wbs_code, t]),
  );
  for (const m of moves) {
    const was = byWbs.get(m.wbs_code);
    console.log(
      `  ${m.wbs_code.padEnd(10)} ${String(was?.task_name ?? "").slice(0, 42).padEnd(43)} ` +
        `${was?.start_date} -> ${was?.end_date}   becomes   ${m.start} -> ${m.end}`,
    );
  }
}
console.log("=".repeat(78));

if (!APPLY) {
  console.log("\nDry run. Nothing written. Re-run with --apply.");
  process.exit(0);
}

const { error: upErr } = await db
  .from("schedule_tasks")
  .update({
    status: "Complete",
    end_date: ACTUAL_FINISH,
    pct_complete: implied.pct_complete,
    status_source: implied.status_source,
  })
  .eq("id", row.id);
if (upErr) {
  console.error(`Update refused: ${upErr.message}`);
  process.exit(1);
}
console.log(`  OK   ${WBS} -> Complete, finished ${ACTUAL_FINISH}, ${implied.pct_complete}%`);

const changed = await syncScheduleDates(db as never, PROJECT_ID);
console.log(`  sync moved ${changed} row(s).`);

const { data: after } = await db
  .from("schedule_tasks")
  .select("wbs_code, task_name, status, pct_complete, start_date, end_date")
  .eq("project_id", PROJECT_ID)
  .in("wbs_code", ["2.2.2.3", "2.2.2.5", "2.2.2.1", "2.2.2.4", "2.2.6"])
  .order("wbs_code");
console.log("\nDelDOT chain now:");
for (const r of (after ?? []) as Row[]) {
  console.log(
    `  ${r.wbs_code.padEnd(10)} ${String(r.task_name).slice(0, 42).padEnd(43)} ${String(r.status).padEnd(12)} ${r.start_date} -> ${r.end_date}`,
  );
}

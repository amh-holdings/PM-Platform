// The building permit waits on the decommissioning bond, 2026-12-02.
//
// Zarina: "Add the bond predecessor to the building permit."
//
// Sussex County P&Z (Ashley Paugh) on 11/24: "Sussex County Building Permits
// are not permitted to be issued until an original signed and sealed Solar
// Decommissioning Bond Agreement Form has been submitted and accepted by the
// Sussex County Planning & Zoning Department." Both applications, 202615657
// and 202615703, were withdrawn over exactly this. 2.2.1.1 carried no
// predecessor at all, so nothing in the schedule knew.
//
// WHY FF AND NOT FS. The obvious edit is a plain finish-to-start link, and it
// would do nothing. Two reasons:
//
//   1. It is not true. The building permit task has already started - the
//      application went in on 11/19. A finish-to-start link says the work
//      cannot BEGIN until the bond is done, and it began a fortnight ago.
//   2. The engine would ignore it. schedule-cpm drops FS and SS links on a
//      task that hasStarted(): "the start happened, so FS and SS have nothing
//      left to say." The link would sit in the data looking like protection
//      and drive nothing.
//
// What the county actually constrains is the ISSUE date, not the application
// date, and that is a finish-to-finish link: the permit cannot be issued
// before the bond is accepted. FF survives the start - "FF and SF still bound
// the FINISH" - so if the bond slips, the permit slips with it, which is the
// whole point of recording this.
//
// No lag. The county's chain after the bond arrives (allocated to Director
// Jamie Whitehouse, reviewed, accepted, notice to Building Permits) has no
// stated duration, and 2.2.4.4's own name already carries acceptance inside
// it: "Decommissioning bond to Planning and Zoning (Dimension mails by 12/4,
// county accepts)". A lag here would be invented.
//
//   npx tsx scripts/schedule/sussex-building-permit-bond-link-2026-12-02.mts
//   npx tsx scripts/schedule/sussex-building-permit-bond-link-2026-12-02.mts --apply
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { findCycleWith, parsePredecessors, serializeLinks } from "../../src/lib/schedule-cpm";

const APPLY = process.argv.includes("--apply");
const TASK = "2.2.1.1"; // Building Permit - Sussex County
const BOND = "2.2.4.4"; // Decommissioning bond to Planning and Zoning

const env: Record<string, string> = { ...(process.env as Record<string, string>) };
try {
  for (const l of readFileSync(".env.local", "utf8").split("\n")) {
    const t = l.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    env[t.slice(0, i)] = t.slice(i + 1);
  }
} catch {
  // Cloud session: the environment's own variables are the source.
}
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});

const { data: projects, error: pErr } = await sb
  .from("projects").select("id, name").ilike("name", "%ussex%");
if (pErr) throw pErr;
if ((projects ?? []).length !== 1) throw new Error(`Expected one Sussex project, got ${(projects ?? []).length}`);
const PID = projects![0].id;

const { data: rows, error } = await sb
  .from("schedule_tasks")
  .select("id, wbs_code, task_name, status, start_date, end_date, predecessors")
  .eq("project_id", PID)
  .limit(2000);
if (error) throw error;
const all = rows ?? [];
const task = all.find((r) => r.wbs_code === TASK);
const bond = all.find((r) => r.wbs_code === BOND);
if (!task) throw new Error(`${TASK} not found`);
if (!bond) throw new Error(`${BOND} not found`);

console.log(`Project: ${projects![0].name}\n`);
console.log(`Task  ${TASK}  ${task.task_name}`);
console.log(`      ${task.status}, ${task.start_date} -> ${task.end_date}`);
console.log(`      predecessors now: ${task.predecessors ?? "(none)"}`);
console.log(`Bond  ${BOND}  ${bond.task_name}`);
console.log(`      ${bond.status}, ${bond.start_date} -> ${bond.end_date}\n`);

const existing = parsePredecessors(task.predecessors);
if (existing.some((l) => l.pred === BOND)) {
  console.log("The link is already there. Nothing to do.");
  process.exit(0);
}
const next = [...existing, { pred: BOND, type: "FF" as const, lag: 0 }];
const serialized = serializeLinks(next);

// Refuse to write a loop. The engine stops calculating the whole schedule on a
// cycle, so this is checked before the write, not after.
const cycle = findCycleWith(
  all.map((r) => ({ wbs_code: r.wbs_code, predecessors: r.predecessors })),
  TASK,
  next,
);
if (cycle) {
  console.error(`REFUSED: this would close a loop through ${cycle.join(" -> ")}`);
  process.exit(1);
}
console.log("Cycle check: clean.");
console.log(`predecessors: ${task.predecessors ?? "(none)"}  ->  ${serialized}\n`);

if (!APPLY) {
  console.log("Dry run. Nothing written. Pass --apply.");
  process.exit(0);
}
const { error: upErr } = await sb
  .from("schedule_tasks")
  .update({ predecessors: serialized })
  .eq("id", task.id);
if (upErr) throw upErr;
console.log(`Linked. ${TASK} now cannot finish before ${BOND} does.`);

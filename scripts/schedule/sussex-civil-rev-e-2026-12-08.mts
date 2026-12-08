// Sussex civil section updated from the Civil Working Schedule, 2026-12-08.
//
// Source: Sussex_CSG_1_Civil_Schedule_3.xlsx, "Sussex CSG 1 Solar - Civil
// Working Schedule (Rev E IFP plans, 10/22/26)". It numbers civil 5.1.x, the
// way the 2026-11-12 rebuild did; on Sussex that is 4.2.x, mapped straight
// across (5.1.1 -> 4.2.1, 5.1.2 -> 4.2.2, 5.1.3 -> 4.2.3).
//
// What it changes, in place (row ids kept, so 4.3.02 Pile Unloading,
// 4.4.01 Electrical field start, 3.21 pads and 4.3 Racking keep their links):
//   - durations, to the sheet's crew durations (working days)
//   - predecessors, including the sheet's lags (GABC cure: +1, +2, +2)
//   - silt fence now follows survey (not the entrance), tree clearing waits
//     on the E&S perimeter inspection, vegetation follows permanent matting
//   - 4.2.1.05 becomes the sheet's M-2 "E&S perimeter controls inspected",
//     a one-day hold point before clearing, instead of a phase-end milestone
//   - adds M-1 (NTP / permits / SCD pre-con), M-5 (final stabilization
//     inspection / NOT) and M-6 (CIVIL COMPLETE)
//   - M-3, the DNREC tax ditch approval, stays wired to 2.2.3.5 LONO, the
//     real permit row, rather than a second copy of it
//
// Not dates: the sheet's dates hang off an NTP input of 1/4/27. The app's
// hang off 4.1 Mobilization and the permits, so only logic and durations
// come across and the app recomputes the dates.
//
// Three rows differ from the sheet and are decisions, not data. Defaults
// keep the app as it is; pass a flag to follow the sheet:
//   --drop-ug-trench   delete 4.2.2.7.1-.3 (UG trench, not in the sheet)
//   --drop-asbuilts    delete 4.2.3.6 As-builts and closeout (not in the sheet)
//   --drop-pv-gate     final grade no longer waits on 4.3.15 Module Installation
//
//   npx tsx scripts/schedule/sussex-civil-rev-e-2026-12-08.mts            (dry run)
//   npx tsx scripts/schedule/sussex-civil-rev-e-2026-12-08.mts --apply
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { loadScheduleContext, syncScheduleDates } from "@/lib/schedule-sync-server";
import { planScheduleSync } from "@/lib/schedule-sync";
import type { CpmInput } from "@/lib/schedule-cpm";

const APPLY = process.argv.includes("--apply");
const DROP_UG = process.argv.includes("--drop-ug-trench");
const DROP_ASB = process.argv.includes("--drop-asbuilts");
const DROP_PV = process.argv.includes("--drop-pv-gate");
const PID = "39154377-bd1a-48ea-acdc-5d9b568863c9";

const env: Record<string, string> = { ...(process.env as Record<string, string>) };
try {
  for (const l of readFileSync(".env.local", "utf8").split("\n")) {
    const t = l.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    env[t.slice(0, i)] = t.slice(i + 1);
  }
} catch {
  // No .env.local; the environment is the source.
}
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

type Spec = { wbs: string; days: number; pred: string; name?: string; milestone?: boolean; sheet: string; after?: string };
const UG = DROP_UG ? "" : "4.2.2.7.3, ";
const PV = DROP_PV ? "" : ", 4.3.15";

// Every civil row the sheet carries, in the sheet's order. `sheet` is its code.
const SPECS: Spec[] = [
  { sheet: "M-1", wbs: "4.2.1.01", days: 0, milestone: true, pred: "4.1SS", after: "4.2.1",
    name: "NTP / permits in hand / SCD pre-construction meeting" },
  { sheet: "5.1.1.1", wbs: "4.2.1.1", days: 3, pred: "4.1, 4.2.1.01" },
  { sheet: "5.1.1.2", wbs: "4.2.1.2", days: 2, pred: "4.2.1.1" },
  { sheet: "5.1.1.3", wbs: "4.2.1.3", days: 1, pred: "4.2.1.2" },
  { sheet: "5.1.1.4.1", wbs: "4.2.1.4.1", days: 5, pred: "4.2.1.1" },
  { sheet: "5.1.1.4.2", wbs: "4.2.1.4.2", days: 1, pred: "4.2.1.4.1" },
  { sheet: "5.1.1.4.3", wbs: "4.2.1.4.3", days: 2, pred: "4.2.1.3" },
  { sheet: "M-2", wbs: "4.2.1.05", days: 1, milestone: false, pred: "4.2.1.4.2, 4.2.1.4.3",
    name: "E&S perimeter controls inspected (SCD / CCR)" },
  { sheet: "5.1.1.5", wbs: "4.2.1.5", days: 1, pred: "4.2.1.4.2, 4.2.1.4.3" },
  { sheet: "5.1.1.6.1", wbs: "4.2.1.6.1", days: 2, pred: "4.2.1.05" },
  { sheet: "5.1.1.6.2", wbs: "4.2.1.6.2", days: 3, pred: "4.2.1.6.1" },
  { sheet: "5.1.1.7.1", wbs: "4.2.1.7.1", days: 4, pred: "4.2.1.6.2" },
  { sheet: "5.1.1.7.2", wbs: "4.2.1.7.2", days: 1, pred: "4.2.1.7.1" },
  { sheet: "5.1.1.8.1", wbs: "4.2.1.8.1", days: 2, pred: "4.2.1.6.2" },
  { sheet: "5.1.1.8.2", wbs: "4.2.1.8.2", days: 1, pred: "4.2.1.8.1" },
  { sheet: "5.1.1.8.3", wbs: "4.2.1.8.3", days: 3, pred: "4.2.1.8.2FS+1" },
  { sheet: "5.1.1.9", wbs: "4.2.1.9", days: 2, pred: "4.2.1.7.2" },

  { sheet: "5.1.2.1.1", wbs: "4.2.2.1.1", days: 1, pred: "4.2.1.8.3" },
  { sheet: "5.1.2.1.2", wbs: "4.2.2.1.2", days: 1, pred: "4.2.2.1.1" },
  { sheet: "5.1.2.1.3", wbs: "4.2.2.1.3", days: 1, pred: "4.2.2.1.2" },
  { sheet: "5.1.2.1.4", wbs: "4.2.2.1.4", days: 1, pred: "4.2.2.1.3" },
  { sheet: "5.1.2.1.5", wbs: "4.2.2.1.5", days: 1, pred: "4.2.2.1.3" },
  { sheet: "5.1.2.2.1", wbs: "4.2.2.2.1", days: 3, pred: "4.2.2.1.4, 4.2.2.1.5" },
  { sheet: "5.1.2.2.2", wbs: "4.2.2.2.2", days: 1, pred: "4.2.2.2.1" },
  { sheet: "5.1.2.2.3", wbs: "4.2.2.2.3", days: 4, pred: "4.2.2.2.2FS+2" },
  { sheet: "5.1.2.3", wbs: "4.2.2.3", days: 2, pred: "4.2.2.2.3" },
  // M-3 DNREC / tax ditch approval = 2.2.3.5 LONO.
  { sheet: "5.1.2.4.1", wbs: "4.2.2.4.1", days: 2, pred: "4.2.2.2.3, 2.2.3.5" },
  { sheet: "5.1.2.4.2", wbs: "4.2.2.4.2", days: 2, pred: "4.2.2.4.1" },
  { sheet: "5.1.2.4.3", wbs: "4.2.2.4.3", days: 2, pred: "4.2.2.4.2" },
  { sheet: "5.1.2.4.4", wbs: "4.2.2.4.4", days: 2, pred: "4.2.2.4.3" },
  { sheet: "5.1.2.4.5", wbs: "4.2.2.4.5", days: 2, pred: "4.2.2.4.4" },
  { sheet: "5.1.2.4.6", wbs: "4.2.2.4.6", days: 1, pred: "4.2.2.4.4" },
  { sheet: "5.1.2.5.1", wbs: "4.2.2.5.1", days: 4, pred: "4.2.2.4.5, 4.2.2.4.6" },
  { sheet: "5.1.2.5.2", wbs: "4.2.2.5.2", days: 2, pred: "4.2.2.5.1" },
  { sheet: "5.1.2.5.3", wbs: "4.2.2.5.3", days: 6, pred: "4.2.2.5.2FS+2" },
  { sheet: "5.1.2.6.1", wbs: "4.2.2.6.1", days: 5, pred: "4.2.2.5.3" },
  { sheet: "5.1.2.6.2", wbs: "4.2.2.6.2", days: 3, pred: "4.2.2.6.1" },
  { sheet: "5.1.2.6.3", wbs: "4.2.2.6.3", days: 2, pred: "4.2.2.6.1" },
  { sheet: "5.1.2.8", wbs: "4.2.2.8", days: 2, pred: "4.2.2.6.2, 4.2.2.6.3" },

  { sheet: "5.1.3.1.1", wbs: "4.2.3.1.1", days: 10, pred: "4.2.2.5.3" },
  { sheet: "5.1.3.1.2", wbs: "4.2.3.1.2", days: 8, pred: "4.2.3.1.1" },
  { sheet: "5.1.3.1.3", wbs: "4.2.3.1.3", days: 2, pred: "4.2.3.1.2, 4.2.2.3" },
  { sheet: "5.1.3.1.4", wbs: "4.2.3.1.4", days: 3, pred: "4.2.3.1.3" },
  { sheet: "5.1.3.2", wbs: "4.2.3.2", days: 3, pred: "4.2.2.5.3" },
  { sheet: "5.1.3.3.1", wbs: "4.2.3.3.1", days: 5, pred: `${UG}4.2.2.8, 4.2.3.1.4${PV}` },
  { sheet: "5.1.3.3.2", wbs: "4.2.3.3.2", days: 3, pred: "4.2.3.3.1" },
  { sheet: "5.1.3.4.1", wbs: "4.2.3.4.1", days: 3, pred: "4.2.3.3.2" },
  { sheet: "5.1.3.4.2", wbs: "4.2.3.4.2", days: 3, pred: "4.2.3.4.1" },
  { sheet: "5.1.3.4.3", wbs: "4.2.3.4.3", days: 2, pred: "4.2.3.4.2" },
  { sheet: "5.1.3.4.4", wbs: "4.2.3.4.4", days: 3, pred: "4.2.3.4.3" },
  { sheet: "O-3", wbs: "4.2.3.4.5", days: 38, pred: "4.2.3.4.4" },
  { sheet: "5.1.3.5", wbs: "4.2.3.5", days: 4, pred: "4.2.3.4.4, 4.2.3.4.5" },
  { sheet: "M-5", wbs: "4.2.3.7", days: 1, pred: "4.2.3.5", after: "4.2.3.5",
    name: "Final stabilization inspection / Notice of Termination" },
  { sheet: "M-6", wbs: "4.2.3.8", days: 0, milestone: true, pred: "4.2.3.7", after: "4.2.3.7",
    name: "CIVIL COMPLETE" },
];

const ctx = await loadScheduleContext(sb as never, PID);
if (!ctx) throw new Error("No schedule");
type T = { id: string; wbs_code: string; task_name: string; sort_order: number | null; start_date: string | null;
  end_date: string | null; duration_days: number | null; predecessors: string | null; is_milestone: boolean | null;
  phase: string | null; task_type: string | null; status: string | null };
const tasks = ctx.tasks as unknown as T[];
const byWbs = new Map(tasks.map((t) => [t.wbs_code, t]));

const updates: { t: T; patch: Record<string, unknown>; why: string[] }[] = [];
const inserts: (Spec & { sort: number; phase: string | null; type: string | null })[] = [];
for (const s of SPECS) {
  const t = byWbs.get(s.wbs);
  if (!t) {
    const anchor = byWbs.get(s.after ?? "");
    const sample = tasks.find((x) => x.wbs_code.startsWith(s.wbs.split(".").slice(0, 3).join(".") + "."));
    inserts.push({ ...s, sort: -1, phase: sample?.phase ?? null, type: sample?.task_type ?? "construction" });
    continue;
  }
  const patch: Record<string, unknown> = {};
  const why: string[] = [];
  const days = s.milestone ? 0 : s.days;
  if (Number(t.duration_days ?? 0) !== days) { patch.duration_days = days; why.push(`dur ${t.duration_days} -> ${days}`); }
  if ((t.predecessors ?? "") !== s.pred) { patch.predecessors = s.pred; why.push(`pred [${t.predecessors ?? ""}] -> [${s.pred}]`); }
  if (s.name && t.task_name !== s.name) { patch.task_name = s.name; why.push(`name -> ${s.name}`); }
  if (s.milestone !== undefined && Boolean(t.is_milestone) !== s.milestone) { patch.is_milestone = s.milestone; why.push(`milestone -> ${s.milestone}`); }
  if (why.length) updates.push({ t, patch, why });
}
const deletes = tasks.filter((t) =>
  (DROP_UG && t.wbs_code.startsWith("4.2.2.7.")) || (DROP_ASB && t.wbs_code === "4.2.3.6"));

// Preview through the same forecast the schedule page runs.
const sim = tasks
  .filter((t) => !deletes.some((d) => d.id === t.id))
  .map((t) => { const u = updates.find((x) => x.t.id === t.id); return u ? { ...t, ...u.patch } : t; })
  .concat(inserts.map((s, i) => ({ id: `new-${i}`, wbs_code: s.wbs, task_name: s.name!, predecessors: s.pred,
    duration_days: s.milestone ? 0 : s.days, is_milestone: !!s.milestone, start_date: ctx.dataDate, end_date: ctx.dataDate,
    status: "Not Started", pct_complete: 0, sort_order: s.sort, phase: s.phase, task_type: s.type } as never)));
const plan = new Map(planScheduleSync(sim as unknown as CpmInput[], { calendar: ctx.calendar, dataDate: ctx.dataDate }).map((u) => [u.wbs, u]));
const when = (w: string) => { const p = plan.get(w); const t = sim.find((x) => (x as T).wbs_code === w) as T | undefined;
  return `${p?.start ?? t?.start_date} -> ${p?.end ?? t?.end_date}`; };

console.log(`UPDATES (${updates.length})`);
for (const u of updates) console.log(`  ${u.t.wbs_code.padEnd(10)} ${u.t.task_name.slice(0, 40).padEnd(40)} ${u.why.join("; ")}`);
console.log(`\nNEW (${inserts.length})`);
for (const s of inserts) console.log(`  ${s.wbs.padEnd(10)} ${s.name}  [${s.pred}]  ${when(s.wbs)}`);
console.log(`\nDELETED (${deletes.length})`);
for (const d of deletes) console.log(`  ${d.wbs_code.padEnd(10)} ${d.task_name}`);
console.log("\nKEY DATES");
for (const w of ["4.2", "4.2.1", "4.2.2", "4.2.2.06", "4.2.3", "4.2.3.3.1", "4.2.3.8", "4.2.3.6"]) if (byWbs.has(w) || plan.has(w)) {
  const t = byWbs.get(w);
  console.log(`  ${w.padEnd(10)} ${(t?.task_name ?? inserts.find((s) => s.wbs === w)?.name ?? "").slice(0, 40).padEnd(40)} was ${t?.start_date} -> ${t?.end_date}   now ${when(w)}`);
}
console.log("\nKNOCK-ON outside civil");
let moved = 0;
for (const t of tasks) {
  if (t.wbs_code.startsWith("4.2")) continue;
  const p = plan.get(t.wbs_code);
  if (!p || (p.start === t.start_date && p.end === t.end_date)) continue;
  moved++;
  console.log(`  ${t.wbs_code.padEnd(10)} ${t.task_name.slice(0, 40).padEnd(40)} ${t.start_date} -> ${t.end_date}   now ${p.start} -> ${p.end}`);
}
if (!moved) console.log("  none");

if (!APPLY) { console.log("\nDry run. Nothing written. Pass --apply to write."); process.exit(0); }

for (const u of updates) {
  const { error } = await sb.from("schedule_tasks").update(u.patch as never).eq("id", u.t.id);
  if (error) throw error;
}
if (inserts.length) {
  // sort_order is an integer. Civil's rows are numbered back to back, so
  // each new row takes the slot after its anchor and the rows between it and
  // the next free number move down one. Sections are spaced, so the shift
  // stays inside civil.
  const sortOf = new Map(tasks.map((t) => [t.id, Number(t.sort_order ?? 0)]));
  const shifted = new Set<string>();
  for (const s of inserts) {
    const newAnchor = inserts.find((x) => x.wbs === s.after && x !== s);
    const anchorTask = byWbs.get(s.after ?? "");
    const a = newAnchor ? newAnchor.sort : (anchorTask ? sortOf.get(anchorTask.id)! : Math.max(...sortOf.values()));
    const taken = new Set([...sortOf.values(), ...inserts.filter((x) => x !== s && x.sort > 0).map((x) => x.sort)]);
    let free = a + 1;
    while (taken.has(free)) free++;
    for (const [id, v] of sortOf) if (v > a && v < free) { sortOf.set(id, v + 1); shifted.add(id); }
    for (const x of inserts) if (x !== s && x.sort > a && x.sort < free) x.sort += 1;
    s.sort = a + 1;
  }
  for (const id of shifted) {
    const { error } = await sb.from("schedule_tasks").update({ sort_order: sortOf.get(id) } as never).eq("id", id);
    if (error) throw error;
  }
  const { error } = await sb.from("schedule_tasks").insert(inserts.map((s) => ({
    project_id: PID, wbs_code: s.wbs, task_name: s.name, parent_wbs_code: s.wbs.slice(0, s.wbs.lastIndexOf(".")),
    level_code: s.wbs.split(".").length, sort_order: s.sort, predecessors: s.pred, duration_days: s.milestone ? 0 : s.days,
    is_milestone: !!s.milestone, start_date: ctx.dataDate, end_date: ctx.dataDate, status: "Not Started", pct_complete: 0,
    phase: s.phase, task_type: s.type,
  })) as never);
  if (error) throw error;
}
for (const d of deletes) {
  const { error } = await sb.from("schedule_tasks").delete().eq("id", d.id);
  if (error) throw error;
}
const written = await syncScheduleDates(sb as never, PID);
console.log(`\nUpdated ${updates.length}, added ${inserts.length}, deleted ${deletes.length}, synced ${written} dates.`);

// Sussex cost codes, 2026-12-15 (Phil, reviewing why the cash flow goes negative).
//
// The forecast now times each code from its linked schedule tasks
// (src/lib/cost-forecast-plan.ts). This sets the links and terms that rule
// reads:
//
//   200-1050  Is the GridPower LV switchboards + MV switchgear (bid sheet D-8,
//             D-11), not cable - the cable is in the electrical sub's price.
//             Renamed, and linked to 3.5.3 "Delivery, receive and stage", the
//             switchgear delivery the owner pays 5.06 on. A vendor purchase,
//             so no retainage.
//   300-xxxx  Sub retainage placeholder 10% -> 5% until the subcontracts are
//             signed (Phil: push for 10%, assume 5%).
//   800-1010  Annex A staffing, and 800-1160 Insurance: fixed payment
//             schedules, not work. Unlinked so they keep their own months
//             instead of following construction.
//
// Changes cost_codes only. No billing, schedule, PO or cost_forecasts row.
// Dry run by default; --apply to write.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const APPLY = process.argv.includes("--apply");
const PID = "39154377-bd1a-48ea-acdc-5d9b568863c9";
const env: Record<string, string> = {};
for (const l of readFileSync(".env.local", "utf8").split("\n")) {
  const t = l.trim();
  if (!t || t.startsWith("#")) continue;
  const i = t.indexOf("=");
  env[t.slice(0, i)] = t.slice(i + 1);
}
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const { data: codes, error } = await sb.from("cost_codes").select("*").eq("project_id", PID);
if (error) throw error;
const byCode = new Map((codes ?? []).map((c) => [c.code, c]));
const { data: t353 } = await sb
  .from("schedule_tasks")
  .select("wbs_code, task_name, start_date, end_date")
  .eq("project_id", PID)
  .eq("wbs_code", "3.5.3")
  .maybeSingle();
if (!t353) throw new Error("task 3.5.3 missing");

const changes: { code: string; set: Record<string, unknown> }[] = [
  {
    code: "200-1050",
    set: { name: "Switchboards & MV Switchgear", linked_task_wbs_codes: ["3.5.3"], retainage_pct: null },
  },
  { code: "800-1010", set: { linked_task_wbs_codes: [] } },
  { code: "800-1160", set: { linked_task_wbs_codes: [] } },
];
for (const c of codes ?? []) {
  if (c.code.startsWith("300-") && Number(c.retainage_pct) === 10) {
    changes.push({ code: c.code, set: { retainage_pct: 5 } });
  }
}

console.log(`3.5.3 ${t353.task_name} ${t353.start_date}..${t353.end_date}\n`);
for (const ch of changes) {
  const c = byCode.get(ch.code);
  if (!c) throw new Error(`no cost code ${ch.code}`);
  const before = Object.fromEntries(Object.keys(ch.set).map((k) => [k, c[k]]));
  console.log(ch.code.padEnd(9), JSON.stringify(before), "->", JSON.stringify(ch.set));
}
if (!APPLY) {
  console.log("\nDry run. Pass --apply to write.");
  process.exit(0);
}
for (const ch of changes) {
  const { error: e } = await sb.from("cost_codes").update(ch.set).eq("id", byCode.get(ch.code)!.id);
  if (e) throw e;
}
console.log(`\nWrote ${changes.length} cost codes.`);

// Sussex expected case, 2026-12-15 (Phil: "make these changes").
//
//   Material on delivery - the electrical sub bills the DC collection material
//     when it has it, and AHC bills the owner for it the same month. $258,522,
//     the GPS eBOS figure (bid sheet D-6), on 7.02 AC/DC Wire and 300-1050 DC
//     Electrical, delivered at the start of DC install (the earliest of
//     4.4.04-4.4.06). Replace with the sub's SOV material value once signed.
//   Sub retainage 10% on the construction codes (300-xxxx), what Phil is
//     pushing for.
//
// Needs migration 0106. Dry run by default; --apply to write.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const APPLY = process.argv.includes("--apply");
const PID = "39154377-bd1a-48ea-acdc-5d9b568863c9";
const MATERIAL = 258522;
const RETAINAGE = 10;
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

const { data: tasks } = await sb
  .from("schedule_tasks")
  .select("wbs_code, task_name, start_date")
  .eq("project_id", PID)
  .in("wbs_code", ["4.4.04", "4.4.05", "4.4.06"]);
const first = (tasks ?? []).filter((t) => t.start_date).sort((a, b) => a.start_date.localeCompare(b.start_date))[0];
if (!first) throw new Error("no dated DC install task");

const { data: line } = await sb.from("billing_lines").select("*").eq("project_id", PID).eq("item_number", "7.02").single();
const { data: codes } = await sb.from("cost_codes").select("*").eq("project_id", PID);
const dc = (codes ?? []).find((c) => c.code === "300-1050");
if (!line || !dc) throw new Error("7.02 or 300-1050 missing");
if (!("forecast_material_amount" in line) || !("forecast_material_amount" in dc)) {
  throw new Error("Run migration 0106 first.");
}
if (line.billing_method !== "progress") throw new Error(`7.02 is ${line.billing_method}, not progress`);

console.log(`Delivery: ${first.wbs_code} ${first.task_name} starts ${first.start_date}`);
console.log(`7.02 ${line.description}: material ${line.forecast_material_amount} -> ${MATERIAL} of ${line.scheduled_value}`);
console.log(`300-1050 ${dc.name}: material ${dc.forecast_material_amount} -> ${MATERIAL} of ${dc.estimated_cost}`);
const ret = (codes ?? []).filter((c) => c.code.startsWith("300-") && Number(c.retainage_pct) !== RETAINAGE);
for (const c of ret) console.log(`${c.code} retainage ${c.retainage_pct}% -> ${RETAINAGE}%`);
if (!APPLY) {
  console.log("\nDry run. Pass --apply to write.");
  process.exit(0);
}
const set = { forecast_material_amount: MATERIAL, forecast_material_task_wbs: first.wbs_code };
let e = (await sb.from("billing_lines").update(set).eq("id", line.id)).error;
if (e) throw e;
e = (await sb.from("cost_codes").update(set).eq("id", dc.id)).error;
if (e) throw e;
for (const c of ret) {
  e = (await sb.from("cost_codes").update({ retainage_pct: RETAINAGE }).eq("id", c.id)).error;
  if (e) throw e;
}
console.log("\nWritten.");

// Sussex weekly progress report: name Dimension's Construction Manager.
//
// Zarina: "For the weekly progress report, Put John Merriman as Dimension
// Construction Manager."
//
// The report header has a "Dimension Construction Manager" field and on Sussex
// it has always been empty. Sweet Springs has carried "Matt Clark" in it since
// September; Sussex has one report, week ending 11/22, and it went out on
// 11/24 with the line blank.
//
// WHY WRITING AN ISSUED REPORT IS SAFE HERE. The 11/22 report is issued, and an
// issued report is deliberately immutable: weeklySheet() reads it back out of
// issued_payload, so "the report we sent Dimension on the 24th" stays exactly
// what was sent even when the live data behind it changes. That frozen payload
// holds header.dimensionCm = "" and this script does not touch it. The document
// Dimension received is unchanged and will keep printing blank, which is
// correct - it is a record of what was sent, not of what we wish we had sent.
//
// What the dimension_cm COLUMN does instead is seed the next week.
// loadWeeklyReport reads `o.dimension_cm ?? prev?.dimension_cm ?? ""`, where
// prev is the latest report before the week being opened. So writing the column
// on 11/22 puts John Merriman in the header of the next Sussex report and every
// one after it, the same way Matt Clark carries on Sweet Springs. That is the
// whole fix: one row, and the field stops being blank forever.
//
//   npx tsx scripts/weekly-report/sussex-dimension-cm-2026-12-02.mts
//   npx tsx scripts/weekly-report/sussex-dimension-cm-2026-12-02.mts --apply
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const APPLY = process.argv.includes("--apply");
const NAME = "John Merriman";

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

// Only the latest report needs it: it is the one every future week reads as
// `prev`. Older ones would be rewriting history for no gain.
const { data: reports, error } = await sb
  .from("weekly_progress_reports")
  .select("id, week_ending, status, issued_at, dimension_cm, epc_reporting_manager, issued_payload")
  .eq("project_id", PID)
  .order("week_ending", { ascending: false })
  .limit(1);
if (error) throw error;
const latest = (reports ?? [])[0];
if (!latest) {
  console.log("No Sussex weekly report exists yet, so there is nothing to carry forward from.");
  console.log(`Type "${NAME}" into the Dimension Construction Manager box on the first one and it carries itself after that.`);
  process.exit(0);
}

const frozen = (latest.issued_payload as { header?: { dimensionCm?: string } } | null)?.header;
console.log(`Project: ${projects![0].name}`);
console.log(`Latest report: week ending ${latest.week_ending}, ${latest.status}${latest.issued_at ? `, issued ${latest.issued_at.slice(0, 10)}` : ""}`);
console.log(`  dimension_cm column        : ${JSON.stringify(latest.dimension_cm)}  ->  ${JSON.stringify(NAME)}`);
console.log(`  issued_payload header      : ${frozen ? JSON.stringify(frozen.dimensionCm) : "(none)"}  ->  unchanged, this is what was sent`);
console.log(`  epc_reporting_manager      : ${JSON.stringify(latest.epc_reporting_manager)}  (also blank - not asked for, left alone)`);

if (latest.dimension_cm === NAME) {
  console.log("\nAlready set. Nothing to do.");
  process.exit(0);
}
if (!APPLY) {
  console.log("\nDry run. Nothing written. Pass --apply.");
  process.exit(0);
}

const { error: upErr } = await sb
  .from("weekly_progress_reports")
  .update({ dimension_cm: NAME })
  .eq("id", latest.id);
if (upErr) throw upErr;
console.log(`\nSet. The next Sussex weekly report opens with "${NAME}" in the Dimension Construction Manager field.`);

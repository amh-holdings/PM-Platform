// Sussex weekly report: name the EPC Reporting Manager, 2026-12-07.
//
// Zarina: "Yes set the EPC reporting manager to Phil."
//
// Same mechanism as the Dimension CM in November. The column on the latest
// report is not what an issued report prints - it is what the NEXT one
// inherits, because loadWeeklyReport resolves the header as
// `o.epc_reporting_manager ?? prev?.epc_reporting_manager ?? ""`. One row
// seeds every Sussex week from here on.
//
// "Phil Horwitch" in full, not "Phil". It is what Sweet Springs has carried
// since September and it is a document that goes to the owner.
//
// The 12/06 report was issued at 16:21 today and prints from a frozen copy
// that holds the old blank, so this does not change the sheet she is looking
// at. Reopening and re-issuing it does, and that is hers to do - see the note
// the script prints.
//
//   npx tsx scripts/weekly-report/sussex-epc-manager-2026-12-07.mts
//   npx tsx scripts/weekly-report/sussex-epc-manager-2026-12-07.mts --apply
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const APPLY = process.argv.includes("--apply");
const NAME = "Phil Horwitch";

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

const { data: reports, error } = await sb
  .from("weekly_progress_reports")
  .select("id, week_ending, status, issued_at, dimension_cm, epc_reporting_manager, issued_payload")
  .eq("project_id", projects![0].id)
  .order("week_ending", { ascending: false })
  .limit(1);
if (error) throw error;
const latest = (reports ?? [])[0];
if (!latest) {
  console.log(`No weekly report yet. Type "${NAME}" into the box on the first one and it carries itself after that.`);
  process.exit(0);
}
const frozen = (latest.issued_payload as { header?: { epcReportingManager?: string } } | null)?.header;

console.log(`Project: ${projects![0].name}`);
console.log(`Latest report: week ending ${latest.week_ending}, ${latest.status}${latest.issued_at ? `, issued ${latest.issued_at.slice(0, 16).replace("T", " ")}` : ""}`);
console.log(`  epc_reporting_manager column : ${JSON.stringify(latest.epc_reporting_manager)}  ->  ${JSON.stringify(NAME)}`);
console.log(`  dimension_cm column          : ${JSON.stringify(latest.dimension_cm)}  (left as is)`);
console.log(`  issued_payload header        : ${frozen ? JSON.stringify(frozen.epcReportingManager) : "(none)"}  ->  unchanged`);

if (latest.epc_reporting_manager === NAME) {
  console.log("\nAlready set. Nothing to do.");
  process.exit(0);
}
if (!APPLY) {
  console.log("\nDry run. Nothing written. Pass --apply.");
  process.exit(0);
}
const { error: upErr } = await sb
  .from("weekly_progress_reports")
  .update({ epc_reporting_manager: NAME })
  .eq("id", latest.id);
if (upErr) throw upErr;
console.log(`
Set. The next Sussex weekly report opens with "${NAME}" in EPC Reporting Manager.

The week ending ${latest.week_ending} sheet still prints N/A, because an issued
report reproduces the frozen copy of what was sent rather than today's data.
To put the name on THAT one, reopen it and issue it again - which is worth
doing anyway, since its cover sheet is still missing until the report goes on
a submittal.
`);

// Sussex permitting, from the week's mail, 2026-12-07.
//
// Zarina: "please update permitting section of the sussex schedule based off
// recent emails."
//
// The week's headline is a slip, not a step forward, and it is handled in the
// report rather than here - see the note at the bottom. What follows is the
// part the mail dates without guessing.
//
//   npx tsx scripts/schedule/sussex-permits-2026-12-07.mts
//   npx tsx scripts/schedule/sussex-permits-2026-12-07.mts --apply
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const APPLY = process.argv.includes("--apply");

const CHANGES: { wbs: string; set: Record<string, string | null>; why: string }[] = [
  {
    wbs: "2.2.4.2",
    set: { status: "In Progress", start_date: "2026-12-01" },
    why:
      "The payment and performance bond has been in work since 12/01: Phil asked " +
      "Keyvan for it that day, Keyvan asked Maria to send a copy the same hour, " +
      "and Phil chased it again on 12/03. Finish left at 12/11 - nobody has " +
      "committed to a date, and 12/11 is still ahead.",
  },
];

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
  .select("id, wbs_code, task_name, status, start_date, end_date")
  .eq("project_id", PID)
  .in("wbs_code", CHANGES.map((c) => c.wbs));
if (error) throw error;
const byWbs = new Map((rows ?? []).map((r) => [r.wbs_code, r]));

console.log(`Project: ${projects![0].name}\n`);
let n = 0;
for (const c of CHANGES) {
  const row = byWbs.get(c.wbs);
  if (!row) { console.log(`!! ${c.wbs} NOT FOUND\n`); continue; }
  const diffs = Object.entries(c.set).filter(([k, v]) => (row as Record<string, unknown>)[k] !== v);
  console.log(`${c.wbs}  ${row.task_name}`);
  if (!diffs.length) { console.log("   already matches\n"); continue; }
  for (const [k, v] of diffs) {
    console.log(`   ${k.padEnd(11)} ${String((row as Record<string, unknown>)[k] ?? "(none)").padEnd(13)} ->  ${v}`);
  }
  console.log(`   why: ${c.why.replace(/(.{92}) /g, "$1\n        ")}\n`);
  if (!APPLY) { n++; continue; }
  const { error: e } = await sb.from("schedule_tasks").update(c.set).eq("id", row.id);
  if (e) throw e;
  n++;
}

console.log("=".repeat(70));
console.log(APPLY ? `Updated ${n} rows.` : `Dry run. Would update ${n}. Pass --apply.`);
console.log(`
NOT CHANGED, and why - the week's real news is here:

  2.2.2.5 Entrance plan review - DelDOT, currently 12/02 to 12/16.
     DelDOT did not take two weeks. Application 0000077656 was submitted
     12/02, review started 12/04, and James Smith came back the same day:
     replace the entrance pipe with 15 inch RCP, pave the entrance to his
     detail, and supply a schedule for the entrance work. So the first round
     is over and the permit was NOT approved.
     Exactus is redrawing (Angela Caro, 12/04: "we will review everything with
     the team and follow up to provide the revised stamped set and let you
     know when you can expect it") and SCS is repricing the work. Neither has
     given a date.
     12/16 is now known to be wrong - it assumed one clean round - but every
     replacement would be invented. The finish needs Exactus's date for the
     revised stamped set, and then DelDOT's two weeks from resubmittal.
     Everything behind it rides on this: 2.2.2.1 (12/17), 2.2.2.4 (12/24),
     2.2.3.6 (12/24) and 2.2.6 All Permits Received (2027-01-07) all reflow
     off it automatically once it is set.

  2.2.2.3 Shore signatures, In Progress, 11/19 to 12/04, now overdue.
     Mark returned the signed DelDOT POA on 12/01. The landowner forms went
     to Bill at Bayland Homes by FedEx, due in Culpeper by end of 12/02, one
     needing a notary. No mail confirms they arrived, so the row stays open
     and overdue, which is the truth.

  2.2.4.4 Decommissioning bond, In Progress, 11/24 to 12/04, now overdue.
     Promised mailed and executed by 12/4; nothing since says it was.

  2.2.4.3 / 2.2.4.1 Fire Marshal - still no readout from Mark's Georgetown
     visit, which is what lifts the hold on the row.
`);

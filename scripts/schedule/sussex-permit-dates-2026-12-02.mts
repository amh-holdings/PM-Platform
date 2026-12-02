// Sussex permitting, dated from the email record, 2026-12-02.
//
// Zarina: "Can you update sussex schedule for all the permits going on based
// off dates from emails."
//
// Section 2.2 had every live permit sitting on planned dates invented back
// when the schedule was built. Several are already under way and two had
// already been overtaken by events. Each change below cites the email it came
// from. Nothing here is a guess: where the mail does not say, the row is left
// alone and listed at the end.
//
// HOW THE DATES STICK. schedule-sync reflows start and finish from the CPM on
// every page load, so a hand-typed date on a Not Started row is overwritten on
// the next render. schedule-cpm.hasStarted() is the lever: once a row is In
// Progress its stored start_date IS its actual start and the predecessors stop
// governing it (the FS links are spent), and for a deliverable the stored
// end_date is held as a commitment while it is still ahead of the data date.
// So "status = In Progress plus the real start" is the supported way to record
// that a permit is running, and it survives the sync.
//
//   npx tsx scripts/schedule/sussex-permit-dates-2026-12-02.mts
//   npx tsx scripts/schedule/sussex-permit-dates-2026-12-02.mts --apply
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const APPLY = process.argv.includes("--apply");

type Change = {
  wbs: string;
  set: Record<string, string | null>;
  why: string;
};

// Every change, with the mail it rests on.
const CHANGES: Change[] = [
  {
    wbs: "2.2.1.1",
    set: { status: "In Progress", start_date: "2026-11-19" },
    why:
      "Applied online 11/19 (applications 202615657 and 202615703). Phil to " +
      "John Merriman 11/24: \"We applied online on 11/19, and it will be issued " +
      "after the revised site plan and the Fire Marshal approvals.\" Finish left " +
      "at 12/31 - no mail commits to an issue date, and the county withdrew the " +
      "two applications on 11/24 pending the decommissioning bond.",
  },
  {
    wbs: "2.2.2.3",
    set: { status: "In Progress", start_date: "2026-11-19" },
    why:
      "Phil to John 11/19 sent both forms for Shore Properties: the notarized " +
      "DelDOT Power of Attorney and the landowner authorization letter. John " +
      "same day: \"Received, will do.\" Mark Wooley returned the signed POA on " +
      "12/01 (\"Power of attorney\", Shore Properties, Incorporated.pdf), which " +
      "is what let the DelDOT filing go in on 12/02. Not Complete: this row " +
      "covers both forms and no mail shows the landowner authorization letter " +
      "coming back. Finish left at 12/04.",
  },
  {
    wbs: "2.2.2.5",
    set: { status: "In Progress", start_date: "2026-12-02", end_date: "2026-12-16" },
    why:
      "DelDOT EUS 12/02: \"Your permit application 0000077656 has been submitted " +
      "for review. Please allow two weeks for processing.\" Two weeks from 12/02 " +
      "is 12/16. The run-up is in the same thread: James Smith (Entrance Permit " +
      "Supervisor) sent the portal link and checklist 11/25, and cleared the " +
      "stake-out blocker on 12/02 (\"Just pick todays date and upload this email\").",
  },
  {
    wbs: "2.2.4.4",
    set: {
      status: "In Progress",
      start_date: "2026-11-24",
      end_date: "2026-12-04",
      // No Type at all, which is why this row had no percent box and why the
      // engine would not hold its finish as a commitment. Every sibling in 2.2
      // is a deliverable and so is this.
      task_type: "deliverable",
    },
    why:
      "Phil sent the county bond form 11/24; John Merriman the same day: \"I just " +
      "initiated this bond request and should have it mailed and executed by " +
      "12/4.\" Sussex County P&Z (Ashley Paugh) 11/24 set the amount at 125% of " +
      "the decommissioning estimate and named the chain: bond received, Director " +
      "Jamie Whitehouse reviews and accepts, then notice to Building Permits.",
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
console.log(`Project: ${projects![0].name}\n`);

const { data: rows, error } = await sb
  .from("schedule_tasks")
  .select("id, wbs_code, task_name, status, task_type, start_date, end_date, pct_complete")
  .eq("project_id", PID)
  .in("wbs_code", CHANGES.map((c) => c.wbs));
if (error) throw error;
const byWbs = new Map((rows ?? []).map((r) => [r.wbs_code, r]));

let n = 0;
for (const c of CHANGES) {
  const row = byWbs.get(c.wbs);
  if (!row) { console.log(`!! ${c.wbs} NOT FOUND - skipped\n`); continue; }
  const diffs = Object.entries(c.set).filter(([k, v]) => (row as Record<string, unknown>)[k] !== v);
  console.log(`${c.wbs}  ${row.task_name}`);
  if (!diffs.length) { console.log(`   already matches, nothing to write\n`); continue; }
  for (const [k, v] of diffs) {
    console.log(`   ${k.padEnd(11)} ${String((row as Record<string, unknown>)[k] ?? "(none)").padEnd(13)} ->  ${v}`);
  }
  console.log(`   why: ${c.why.replace(/(.{96}) /g, "$1\n        ")}\n`);
  if (!APPLY) { n++; continue; }
  // Guarded on the row id we just read, so a row somebody edits in between is
  // still written by wbs rather than by a stale snapshot of its contents.
  const { error: e } = await sb.from("schedule_tasks").update(c.set).eq("id", row.id);
  if (e) throw e;
  n++;
}

console.log("=".repeat(70));
console.log(APPLY ? `Updated ${n} rows.` : `Dry run. Would update ${n} rows. Pass --apply.`);
console.log(`
LEFT ALONE, and why:
  2.2.4.3  Fire Marshal site plan review / LONO - the package has been in work
           since 11/19 (entity settled 11/24, signed cover letter 11/30), but
           the row's own name says ON HOLD pending Mark's Georgetown visit and
           whether the 2025 approval still covers us. Phil asked Mark on 12/01
           to send the answers; nothing has come back. A human put that hold on
           the row and only Mark's readout lifts it.
  2.2.4.1  Fire Marshal building review - the signed New Building Application
           went out 11/25 but Viviana was still completing Workers-Comp and the
           two DE Revenue forms, and on 11/30 Maria was still asking for status.
           Preparing an application is not the review starting.
  2.2.4.2  Surety bond, Delaware 6% non-resident - no mail found that dates it.
  2.2.3.6  5-day written notice to the conservation district - no mail found.
  2.2.2.1  Entrance / Driveway Permit, and 2.2.2.4 security posted - both follow
           2.2.2.5 in the logic, so the sync reflows them off the new 12/16.
  2.2.1.2  County Site Plan Approval - already Complete 2025-11-03, which the
           county's own 11/24 email confirms ("Planning Staff granted Final Site
           Plan approval on November 3, 2025").

NOT APPLIED, needs a decision:
  The county stated a hard dependency that the schedule does not carry. Ashley
  Paugh, Sussex County P&Z, 11/24: "Sussex County Building Permits are not
  permitted to be issued until an original signed and sealed Solar
  Decommissioning Bond Agreement Form has been submitted and accepted." The two
  building permit applications were withdrawn over it. 2.2.1.1 Building Permit
  has no predecessors at all today; it should take 2.2.4.4 Decommissioning bond.
  That changes the critical path, so it is left for Phil and Zarina to call.
`);

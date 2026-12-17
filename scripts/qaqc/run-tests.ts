// QA/QC Inspection Engine - known-answer test harness.
//
// Runs entirely locally against embedded Postgres (pglite, WASM). NEVER touches
// the hosted Supabase project. Two layers:
//   1. Integration: applies db/migrations/0021_qaqc_inspections.sql into a real
//      Postgres, seeds a known-answer mock project, and exercises RLS + scoping
//      + the secure-link insert path under SET ROLE authenticated.
//   2. Unit: the pure decision logic the server actions rely on (state machine,
//      approver gate, map geometry, token usability).
//
// Run: npx tsx scripts/qaqc/run-tests.ts
//
// RLS note: pglite's bootstrap user is a superuser and bypasses RLS. We create
// a non-superuser `authenticated` role and SET ROLE to it (mirroring Supabase's
// `to authenticated` policies). auth.uid() is stubbed to read a session GUC.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { PGlite } from "@electric-sql/pglite";

import {
  canTransition,
  nextStatuses,
  isTerminal,
  isLocked,
  isInspectionApprover,
  canReview,
  INSPECTION_STATUSES,
} from "@/lib/inspection-status";
import {
  clientToNormalized,
  normalizedToPercent,
  parsePin,
  basemapSrc,
} from "@/lib/inspection-map";
import { isLinkUsable, generateInspectionToken } from "@/lib/inspection-token";
import { splitPinNotes, joinPinNotes } from "@/lib/pin-notes";
import {
  buildTaskPicker,
  compareScheduleOrder,
  pickerHeadingLabel,
  pickerLeafLabel,
  summaryCodesOf,
  withOutlineHeadings,
} from "@/lib/schedule-picker";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATION = join(__dirname, "..", "..", "db", "migrations", "0021_qaqc_inspections.sql");

// ---- tiny test runner ----
let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail = "") {
  if (cond) {
    passed++;
    console.log(`  PASS  ${name}`);
  } else {
    failed++;
    failures.push(`${name}${detail ? ` - ${detail}` : ""}`);
    console.log(`  FAIL  ${name}${detail ? ` - ${detail}` : ""}`);
  }
}

async function expectBlocked(
  name: string,
  fn: () => Promise<unknown>,
) {
  try {
    await fn();
    check(name, false, "expected the operation to be blocked, but it succeeded");
  } catch {
    check(name, true);
  }
}

// Known-answer fixed UUIDs.
const P1 = "11111111-1111-1111-1111-111111111111";
const SUB_A = "aaaaaaaa-0000-0000-0000-000000000001";
const SUB_B = "bbbbbbbb-0000-0000-0000-000000000002";
const PHIL = "d0000000-0000-0000-0000-000000000001";
const MARK = "d0000000-0000-0000-0000-000000000002";
const ZAR = "d0000000-0000-0000-0000-000000000003";
const FM_A = "d0000000-0000-0000-0000-00000000000a";
const FM_B = "d0000000-0000-0000-0000-00000000000b";
const OWNER = "d0000000-0000-0000-0000-00000000000c";
const TOKEN_A = "tokenA-active";
const TOKEN_EXP = "tokenA-expired";

async function main() {
  const db = new PGlite();

  // ---------- setup: minimal Supabase-shaped schema ----------
  await db.exec(`
    create schema if not exists auth;
    create schema if not exists storage;

    create or replace function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('app.current_uid', true), '')::uuid
    $$;

    create type user_role as enum
      ('phil','zarina','ahc_super','sub_pm','sub_foreman','owner','counsel');

    create table public.profiles (
      id uuid primary key,
      email text unique not null,
      role user_role not null default 'sub_foreman',
      subcontractor_id uuid,
      active boolean default true
    );
    create table public.projects (
      id uuid primary key default gen_random_uuid(),
      name text not null,
      status text default 'active'
    );
    create table public.subcontractors (
      id uuid primary key default gen_random_uuid(),
      project_id uuid references public.projects(id) on delete cascade,
      company_name text not null
    );

    create or replace function public.current_user_role() returns public.user_role
      language sql security definer stable set search_path = public as $$
      select role from public.profiles where id = auth.uid();
    $$;

    -- stub so the migration's storage.objects policies apply
    create table storage.objects (
      id uuid primary key default gen_random_uuid(),
      bucket_id text,
      name text
    );

    create role authenticated;
    grant usage on schema public, auth, storage to authenticated;
  `);

  // ---------- apply the real migration ----------
  const migrationSql = readFileSync(MIGRATION, "utf8");
  await db.exec(migrationSql);
  check("INT-01 migration 0021 applies cleanly into Postgres", true);

  // grants so the authenticated role has a baseline (RLS still gates rows)
  await db.exec(`
    grant select, insert, update, delete on all tables in schema public to authenticated;
    grant select, insert, update, delete on storage.objects to authenticated;
  `);

  // ---------- seed known-answer data (as superuser, bypasses RLS) ----------
  await db.exec(`
    insert into public.projects (id, name) values ('${P1}', 'MOCK - QAQC Test Project');
    insert into public.subcontractors (id, project_id, company_name) values
      ('${SUB_A}', '${P1}', 'Sub A Grading'),
      ('${SUB_B}', '${P1}', 'Sub B Electrical');
    insert into public.profiles (id, email, role, subcontractor_id) values
      ('${PHIL}', 'phil@amh.holdings', 'phil', null),
      ('${ZAR}',  'zarina@x.com',      'zarina', null),
      ('${MARK}', 'mark@ahc.com',      'ahc_super', null),
      ('${FM_A}', 'fa@suba.com',       'sub_foreman', '${SUB_A}'),
      ('${FM_B}', 'fb@subb.com',       'sub_foreman', '${SUB_B}'),
      ('${OWNER}','owner@dev.com',     'owner', null);
    insert into public.inspection_secure_links (id, project_id, subcontractor_id, token, active, expires_at) values
      ('${"cccccccc-0000-0000-0000-000000000001"}', '${P1}', '${SUB_A}', '${TOKEN_A}', true, null),
      ('${"cccccccc-0000-0000-0000-000000000002"}', '${P1}', '${SUB_A}', '${TOKEN_EXP}', true, '2020-01-01T00:00:00Z');
  `);

  // helper: run a fn as a given user under RLS
  async function asUser(uid: string, fn: () => Promise<void>) {
    await db.exec(`select set_config('app.current_uid', '${uid}', false); set role authenticated;`);
    try {
      await fn();
    } finally {
      await db.exec(`reset role; select set_config('app.current_uid', '', false);`);
    }
  }

  // ===== RLS: sub insert scope =====
  await asUser(FM_A, async () => {
    await db.query(
      `insert into public.inspections (project_id, subcontractor_id, title, submitted_by, status)
       values ($1,$2,$3,$4,'submitted')`,
      [P1, SUB_A, "Sub A inspection 1", FM_A],
    );
  });
  check("INT-02 sub_foreman A inserts inspection for own sub (allowed)", true);

  await asUser(FM_A, async () => {
    await expectBlocked(
      "INT-03 sub_foreman A cannot insert for a different sub (RLS with_check)",
      () =>
        db.query(
          `insert into public.inspections (project_id, subcontractor_id, title, submitted_by, status)
           values ($1,$2,$3,$4,'submitted')`,
          [P1, SUB_B, "cross-sub attempt", FM_A],
        ),
    );
  });

  // seed one for sub B via superuser for read-scope tests
  await db.query(
    `insert into public.inspections (project_id, subcontractor_id, title, status)
     values ($1,$2,$3,'submitted')`,
    [P1, SUB_B, "Sub B inspection 1"],
  );

  // ===== RLS: read scoping =====
  await asUser(FM_A, async () => {
    const r = await db.query<{ subcontractor_id: string }>(
      `select subcontractor_id from public.inspections`,
    );
    check(
      "INT-04 sub A reads only its own inspections",
      r.rows.length === 1 && r.rows.every((x) => x.subcontractor_id === SUB_A),
      `saw ${r.rows.length} rows`,
    );
  });
  await asUser(FM_B, async () => {
    const r = await db.query<{ subcontractor_id: string }>(
      `select subcontractor_id from public.inspections`,
    );
    check(
      "INT-05 sub B reads only its own inspections",
      r.rows.length === 1 && r.rows.every((x) => x.subcontractor_id === SUB_B),
      `saw ${r.rows.length} rows`,
    );
  });
  await asUser(MARK, async () => {
    const r = await db.query(`select id from public.inspections`);
    check("INT-06 AHC (Mark/ahc_super) reads all inspections", r.rows.length === 2, `saw ${r.rows.length}`);
  });
  await asUser(PHIL, async () => {
    const r = await db.query(`select id from public.inspections`);
    check("INT-07 AHC (Phil) reads all inspections", r.rows.length === 2, `saw ${r.rows.length}`);
  });

  // ===== RLS: owner read-only =====
  await asUser(OWNER, async () => {
    const r = await db.query(`select id from public.inspections`);
    check("INT-08a owner reads all inspections (read-only portal)", r.rows.length === 2, `saw ${r.rows.length}`);
    await expectBlocked("INT-08b owner cannot insert inspections", () =>
      db.query(
        `insert into public.inspections (project_id, subcontractor_id, title, status) values ($1,$2,$3,'submitted')`,
        [P1, SUB_A, "owner attempt"],
      ),
    );
  });

  // ===== RLS: photos two-sided + scope =====
  const subAInsp = (
    await db.query<{ id: string }>(
      `select id from public.inspections where subcontractor_id = $1 limit 1`,
      [SUB_A],
    )
  ).rows[0].id;
  const subBInsp = (
    await db.query<{ id: string }>(
      `select id from public.inspections where subcontractor_id = $1 limit 1`,
      [SUB_B],
    )
  ).rows[0].id;

  await asUser(FM_A, async () => {
    await db.query(
      `insert into public.inspection_photos (inspection_id, side, storage_path) values ($1,'sub',$2)`,
      [subAInsp, "p/sub1.jpg"],
    );
  });
  check("INT-09a sub adds a 'sub'-side photo to own inspection (allowed)", true);

  await asUser(FM_A, async () => {
    await expectBlocked(
      "INT-09b sub cannot add an 'ahc'-side verification photo",
      () =>
        db.query(
          `insert into public.inspection_photos (inspection_id, side, storage_path) values ($1,'ahc',$2)`,
          [subAInsp, "p/ahc1.jpg"],
        ),
    );
    await expectBlocked(
      "INT-09c sub cannot add a photo to another sub's inspection",
      () =>
        db.query(
          `insert into public.inspection_photos (inspection_id, side, storage_path) values ($1,'sub',$2)`,
          [subBInsp, "p/x.jpg"],
        ),
    );
  });

  // AHC attaches verification photo (ahc side) - the two-sided record
  await asUser(MARK, async () => {
    await db.query(
      `insert into public.inspection_photos (inspection_id, side, storage_path) values ($1,'ahc',$2)`,
      [subAInsp, "p/ahc-verify.jpg"],
    );
  });
  const sides = (
    await db.query<{ side: string }>(
      `select side from public.inspection_photos where inspection_id = $1 order by side`,
      [subAInsp],
    )
  ).rows.map((x) => x.side);
  check(
    "INT-09d one record carries both sub and ahc photo sets",
    sides.includes("sub") && sides.includes("ahc"),
    `sides=${sides.join(",")}`,
  );

  // ===== RLS: secure links AHC-only =====
  await asUser(FM_A, async () => {
    const r = await db.query(`select id from public.inspection_secure_links`);
    check("INT-10a sub cannot read secure links (0 rows under RLS)", r.rows.length === 0, `saw ${r.rows.length}`);
  });
  await asUser(MARK, async () => {
    const r = await db.query(`select id from public.inspection_secure_links`);
    check("INT-10b AHC reads secure links", r.rows.length === 2, `saw ${r.rows.length}`);
  });

  // ===== secure-link submission scoping (admin path) =====
  // The action validates the token and takes project/sub from the STORED link,
  // never the request body. Simulate: insert scoped by the link row.
  const linkA = (
    await db.query<{ project_id: string; subcontractor_id: string }>(
      `select project_id, subcontractor_id from public.inspection_secure_links where token = $1`,
      [TOKEN_A],
    )
  ).rows[0];
  await db.query(
    `insert into public.inspections (project_id, subcontractor_id, title, inspector_name, submitted_via_link, status)
     values ($1,$2,$3,$4,(select id from public.inspection_secure_links where token=$5),'submitted')`,
    [linkA.project_id, linkA.subcontractor_id, "via secure link", "Joe Field", TOKEN_A],
  );
  check(
    "INT-11 secure-link submission is scoped to the link's sub (Sub A)",
    linkA.subcontractor_id === SUB_A,
  );
  // the link-submitted record must be visible to Sub A only, not Sub B
  await asUser(FM_B, async () => {
    const r = await db.query(
      `select id from public.inspections where title = 'via secure link'`,
    );
    check("INT-11b link-submitted record is NOT visible to Sub B", r.rows.length === 0);
  });

  // ===== DB-level state transition + lock =====
  // Approve the Sub A inspection, then prove approved is terminal/locked.
  await db.query(
    `update public.inspections set status='under_review', reviewed_by=$2 where id=$1`,
    [subAInsp, MARK],
  );
  await db.query(
    `update public.inspections set status='approved', decided_by=$2, decided_at=now() where id=$1`,
    [subAInsp, MARK],
  );
  const approved = (
    await db.query<{ status: string }>(`select status from public.inspections where id=$1`, [subAInsp])
  ).rows[0].status;
  check("INT-12a inspection reaches approved", approved === "approved");
  check("INT-12b approved is terminal in the state machine (locked)", isTerminal("approved") && isLocked("approved"));

  // ============ UNIT: state machine ============
  console.log("\n  -- unit: state machine --");
  check("U-01 submitted -> under_review allowed", canTransition("submitted", "under_review"));
  check("U-02 under_review -> approved allowed", canTransition("under_review", "approved"));
  check("U-03 under_review -> rejected allowed", canTransition("under_review", "rejected"));
  check("U-04 rejected -> submitted (resubmit) allowed", canTransition("rejected", "submitted"));
  // The per-item review action validates the CM's own photo before using this edge.
  check("U-05 submitted item can be approved directly by the field review flow", canTransition("submitted", "approved"));
  check("U-06 approved -> anything NOT allowed (locked)", nextStatuses("approved").length === 0);
  check("U-07 under_review -> submitted NOT allowed", !canTransition("under_review", "submitted"));
  check("U-08 all 4 statuses present", INSPECTION_STATUSES.length === 4);

  // ============ UNIT: approver gate ============
  console.log("\n  -- unit: approver gate --");
  check("U-09 Mark (ahc_super) IS the approver", isInspectionApprover({ role: "ahc_super" }));
  check("U-10 Phil IS an approver (included for live testing)", isInspectionApprover({ role: "phil" }));
  check("U-11 Zarina is NOT the approver", !isInspectionApprover({ role: "zarina" }));
  check("U-12 a sub is NOT the approver", !isInspectionApprover({ role: "sub_foreman" }));
  check("U-13 Phil/Zarina/AHC-super can run review", canReview("phil") && canReview("zarina") && canReview("ahc_super"));
  check("U-14 a sub cannot run review", !canReview("sub_foreman"));

  // ============ UNIT: map geometry ============
  console.log("\n  -- unit: map geometry --");
  const rect = { left: 100, top: 50, width: 200, height: 400 };
  const center = clientToNormalized(200, 250, rect);
  check("U-15 center click -> (0.5, 0.5)", Math.abs(center.x - 0.5) < 1e-9 && Math.abs(center.y - 0.5) < 1e-9, `${center.x},${center.y}`);
  const oob = clientToNormalized(5000, -1000, rect);
  check("U-16 out-of-bounds click clamps to 0..1", oob.x === 1 && oob.y === 0, `${oob.x},${oob.y}`);
  const pct = normalizedToPercent({ x: 0.25, y: 0.75 });
  check("U-17 normalized -> percent strings", pct.left === "25%" && pct.top === "75%", `${pct.left},${pct.top}`);
  check("U-18 parsePin rejects out-of-range", parsePin(1.5, 0.5) === null);
  check("U-19 parsePin rejects nulls", parsePin(null, 0.5) === null);
  check("U-20 parsePin accepts valid", parsePin(0.4, 0.6)?.x === 0.4);
  check("U-21 basemapSrc falls back to C2-01 for unknown key", basemapSrc("ZZZ").includes("c2-01"));

  // ============ UNIT: token usability ============
  console.log("\n  -- unit: secure-link token --");
  check("U-22 active, no expiry -> usable", isLinkUsable({ active: true, expires_at: null }));
  check("U-23 inactive -> not usable", !isLinkUsable({ active: false, expires_at: null }));
  check("U-24 active but past expiry -> not usable", !isLinkUsable({ active: true, expires_at: "2020-01-01T00:00:00Z" }));
  check("U-25 active, future expiry -> usable", isLinkUsable({ active: true, expires_at: "2999-01-01T00:00:00Z" }));
  const t1 = generateInspectionToken();
  const t2 = generateInspectionToken();
  check("U-26 token is long & unique & url-safe", t1.length >= 40 && t1 !== t2 && /^[A-Za-z0-9_-]+$/.test(t1));

  // ============ UNIT: pin notes body vs correction trail ============
  // A rejected pin is corrected in full by the sub, and the note body is one of
  // the editable fields. The "[Fix ...]" trail is not: it is what the CM reads
  // to see what moved between rounds, so it has to survive an edited body.
  console.log("\n  -- unit: pin notes --");
  const plain = splitPinNotes("Trenched from MH-3 to MH-4.");
  check("U-27 notes with no trail are all body", plain.body === "Trenched from MH-3 to MH-4." && plain.trail.length === 0);
  const withTrail = splitPinNotes(
    "Trenched from MH-3 to MH-4.\n\n[Fix 2026-09-08] wrong activity\nActivity: 5.1.1 A -> 5.1.2 B",
  );
  check("U-28 trail block splits off the body", withTrail.body === "Trenched from MH-3 to MH-4." && withTrail.trail.length === 1, JSON.stringify(withTrail));
  check("U-29 trail keeps its change lines", withTrail.trail[0].includes("Activity: 5.1.1 A -> 5.1.2 B"));
  const rewritten = joinPinNotes("Rewrote the note entirely", withTrail.trail);
  check("U-30 an edited body cannot drop the trail", rewritten !== null && rewritten.startsWith("Rewrote the note entirely") && rewritten.includes("[Fix 2026-09-08]"), String(rewritten));
  const twoRounds = splitPinNotes("[Fix 2026-09-01] a\n\n[Fix 2026-09-02] b");
  check("U-31 body may be empty with several trail blocks", twoRounds.body === "" && twoRounds.trail.length === 2);
  check("U-32 empty body + empty trail -> null, not a blank string", joinPinNotes("", []) === null);
  check("U-33 splitPinNotes tolerates null", splitPinNotes(null).body === "" && splitPinNotes(null).trail.length === 0);

  // -- unit: work-pin picker outline --
  // A summary row is not pinnable, but the crew calls the scope by its name, so
  // it has to be visible above the leaves it owns. Basin 1 and Basin 2 are the
  // live case: same leaf names, different parents.
  console.log("\n  -- unit: picker outline headings --");
  const basins = [
    { id: "a", wbsCode: "5.1.1.6.1", taskName: "Culvert outflow", currentPct: 90, ancestors: [{ wbsCode: "5.1.1.6", name: "Construct Basin 1 ESC" }] },
    { id: "b", wbsCode: "5.1.1.6.5", taskName: "Embankment", currentPct: 25, ancestors: [{ wbsCode: "5.1.1.6", name: "Construct Basin 1 ESC" }] },
    { id: "c", wbsCode: "5.1.1.7.5", taskName: "Embankment", currentPct: 0, ancestors: [{ wbsCode: "5.1.1.7", name: "Construct Basin 2 ESC" }] },
  ];
  const rows = withOutlineHeadings(basins);
  check("U-34 each parent gets one heading above its leaves", rows.length === 5 && rows[0].kind === "heading" && rows[3].kind === "heading", JSON.stringify(rows.map((r) => r.kind)));
  check("U-35 the heading names the summary row the crew looks for", rows[0].kind === "heading" && rows[0].name === "Construct Basin 1 ESC");
  check("U-36 a second parent does not absorb the first one's leaves", rows[3].kind === "heading" && rows[3].name === "Construct Basin 2 ESC" && rows[4].kind === "task" && rows[4].task.id === "c");
  const sameName = withOutlineHeadings([
    { id: "x", wbsCode: "5.1.1", taskName: "Grading", ancestors: [{ wbsCode: "5.1", name: "Sitework" }] },
    { id: "y", wbsCode: "5.2.1", taskName: "Grading", ancestors: [{ wbsCode: "5.2", name: "Sitework" }] },
  ]);
  check("U-37 two summaries sharing a name stay two headings", sameName.filter((r) => r.kind === "heading").length === 2, JSON.stringify(sameName.map((r) => r.kind)));
  const orphan = withOutlineHeadings([
    { id: "z", wbsCode: "6", taskName: "Commissioning", ancestors: [] },
  ]);
  check("U-38 a top-level leaf gets no heading", orphan.length === 1 && orphan[0].kind === "task");

  // The whole path, not just the immediate parent. Zarina's screenshot: 5.1.2,
  // 5.1.3.1, 5.1.5 and 5.1.6 all sit under Civil Construction, with Phase 2 in
  // between, and the one-level version printed "Civil Construction" twice in
  // eight rows. Carrying the path means it is printed once and Phase 2 nests
  // inside it, which is what the schedule page shows.
  const civil = { wbsCode: "5.1", name: "Civil Construction" };
  const deep = withOutlineHeadings([
    { id: "p", wbsCode: "5.1.2", taskName: "Fencing Installation", ancestors: [civil] },
    { id: "q", wbsCode: "5.1.3.1", taskName: "Full Site Clearing", ancestors: [civil, { wbsCode: "5.1.3", name: "Phase 2" }] },
    { id: "r", wbsCode: "5.1.5", taskName: "DEQ Inspection", ancestors: [civil] },
    { id: "s", wbsCode: "5.1.6", taskName: "DEQ Corrections", ancestors: [civil] },
  ]);
  const headingNames = deep.filter((r) => r.kind === "heading").map((r) => (r.kind === "heading" ? r.name : ""));
  check("U-39 a parent is not re-announced when the list steps back up to it", headingNames.length === 2 && headingNames[0] === "Civil Construction" && headingNames[1] === "Phase 2", JSON.stringify(headingNames));
  check("U-40 a nested heading is indented one level deeper than its parent", deep[0].kind === "heading" && deep[0].depth === 0 && deep[2].kind === "heading" && deep[2].depth === 1, JSON.stringify(deep.map((r) => r.depth)));
  check("U-41 a leaf sits one level inside its deepest heading", deep[3].kind === "task" && deep[3].depth === 2 && deep[4].kind === "task" && deep[4].depth === 1, JSON.stringify(deep.map((r) => r.depth)));
  check("U-42 heading labels carry the WBS code the schedule page shows", pickerHeadingLabel({ name: "Phase 2", wbsCode: "5.1.3", depth: 1 }).trim() === "Phase 2 - 5.1.3");
  check("U-43 an open task is marked rather than moved", pickerLeafLabel({ wbsCode: "5.1.2", taskName: "Fencing Installation", currentPct: 0, group: "open", depth: 1 }).includes("open now"));
  check("U-44 a task that is not in play carries no marker", !pickerLeafLabel({ wbsCode: "5.1.2", taskName: "Fencing Installation", currentPct: 0, group: "other", depth: 1 }).includes("\u2022"));

  // -- unit: picker order matches the schedule grid --
  console.log("\n  -- unit: picker order --");
  check("U-45 sort_order wins over WBS, the way the grid orders rows", compareScheduleOrder({ sortOrder: 1, wbsCode: "5.9" }, { sortOrder: 2, wbsCode: "5.1" }) < 0);
  check("U-46 rows without sort_order fall back to natural WBS order", compareScheduleOrder({ sortOrder: null, wbsCode: "5.1.1.2" }, { sortOrder: null, wbsCode: "5.1.1.10" }) < 0);
  check("U-47 a row with sort_order sorts above one without", compareScheduleOrder({ sortOrder: 3, wbsCode: "9.9" }, { sortOrder: null, wbsCode: "1.1" }) < 0);

  // The regression itself: an in-progress task deep in the outline used to jump
  // to the top of the list. It now stays where the schedule puts it and says it
  // is open instead.
  const scheduleRows = [
    { id: "1", wbsCode: "5.1", taskName: "Civil Construction", phase: null, currentStatus: null, currentPct: null, startDate: null, endDate: null, parentWbsCode: null, sortOrder: 1, parent_wbs_code: null },
    { id: "2", wbsCode: "5.1.2", taskName: "Fencing Installation", phase: null, currentStatus: null, currentPct: 0, startDate: null, endDate: null, parentWbsCode: "5.1", sortOrder: 2, parent_wbs_code: "5.1" },
    { id: "3", wbsCode: "5.1.3", taskName: "Phase 2", phase: null, currentStatus: null, currentPct: null, startDate: null, endDate: null, parentWbsCode: "5.1", sortOrder: 3, parent_wbs_code: "5.1" },
    { id: "4", wbsCode: "5.1.3.1", taskName: "Full Site Clearing", phase: null, currentStatus: "In Progress", currentPct: 40, startDate: null, endDate: null, parentWbsCode: "5.1.3", sortOrder: 4, parent_wbs_code: "5.1.3" },
    { id: "5", wbsCode: "5.1.5", taskName: "DEQ Inspection", phase: null, currentStatus: null, currentPct: 100, startDate: null, endDate: null, parentWbsCode: "5.1", sortOrder: 5, parent_wbs_code: "5.1" },
  ];
  const picked = buildTaskPicker(scheduleRows, summaryCodesOf(scheduleRows), "2026-09-29");
  check("U-48 summary rows are still not offered", picked.every((t) => t.wbsCode !== "5.1" && t.wbsCode !== "5.1.3"), JSON.stringify(picked.map((t) => t.wbsCode)));
  check("U-49 an in-progress task keeps its place in the schedule order", picked.map((t) => t.wbsCode).join(",") === "5.1.2,5.1.3.1,5.1.5", JSON.stringify(picked.map((t) => t.wbsCode)));
  check("U-50 it is still flagged as open", picked.find((t) => t.wbsCode === "5.1.3.1")?.group === "open");
  check("U-51 a leaf carries its whole ancestor path", JSON.stringify(picked.find((t) => t.wbsCode === "5.1.3.1")?.ancestors) === JSON.stringify([{ wbsCode: "5.1", name: "Civil Construction" }, { wbsCode: "5.1.3", name: "Phase 2" }]), JSON.stringify(picked.find((t) => t.wbsCode === "5.1.3.1")?.ancestors));

  await db.close();

  // ---------- summary ----------
  console.log(`\n================ RESULT ================`);
  console.log(`  PASSED: ${passed}`);
  console.log(`  FAILED: ${failed}`);
  if (failures.length) {
    console.log(`  Failures:`);
    for (const f of failures) console.log(`   - ${f}`);
  }
  console.log(`========================================`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("HARNESS ERROR:", e);
  process.exit(2);
});

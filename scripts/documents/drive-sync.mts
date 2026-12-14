/**
 * Nightly: copy final documents from the project's Google Shared Drive into
 * the app's Documents page, and index them for the AI Q&A.
 *
 * Zarina, 2026-12-09: "Keep the Sussex project's Documents page up to date
 * with final documents from the Sussex Google Shared Drive, with no manual
 * uploads." And: "Only approved final documents belong there."
 *
 * Runs on the Mac Mini under launchd, next to the relay, for three reasons:
 * the extractor needs pdf-parse and mammoth, a 50 MB drawing set will not
 * move inside a Vercel function's timeout, and the service role key already
 * lives there. Same box as scripts/missing-dpr-cron.sh.
 *
 * Usage:
 *   npx tsx scripts/documents/drive-sync.mts                  # dry run, Sussex
 *   npx tsx scripts/documents/drive-sync.mts --apply
 *   npx tsx scripts/documents/drive-sync.mts --project <uuid>
 *   npx tsx scripts/documents/drive-sync.mts --limit 20
 *   npx tsx scripts/documents/drive-sync.mts --backfill-pending --apply
 *
 * Dry run is the default and prints the full audit table: every file, the
 * type the folder chose for it, and the reason for every skip. Nothing is
 * written without --apply. Zarina: "Then it waits for my y."
 */
import { readFileSync } from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import {
  classify,
  driveFileChanged,
  shouldEnterFolder,
  siblingLosers,
  syncProjectById,
  SUSSEX_PROJECT_ID,
  type DriveSyncProject,
} from "../../src/lib/drive-sync-config";
import {
  ACCEPTED_MIME_PREFIXES,
  DOCUMENT_BUCKET,
  MAX_FILE_BYTES,
  type DocumentCategory,
} from "../../src/app/(app)/projects/[id]/documents-constants";
import { CATALOG_BY_KEY, deliverableFileName } from "../../src/lib/exhibit-s";
import { extractText } from "./extract-text.mts";

// --- args -------------------------------------------------------------------

const argv = process.argv.slice(2);
const APPLY = argv.includes("--apply");
const BACKFILL_PENDING = argv.includes("--backfill-pending");
const projectArg = argv.indexOf("--project");
const PROJECT_ID = projectArg === -1 ? SUSSEX_PROJECT_ID : (argv[projectArg + 1] ?? SUSSEX_PROJECT_ID);
const limitArg = argv.indexOf("--limit");
const LIMIT = limitArg === -1 ? Infinity : Number(argv[limitArg + 1] ?? Infinity);

// --- env --------------------------------------------------------------------
//
// Same .env.local reader the other scripts use. The three Drive variables have
// to be here too, not only in Vercel: this process does its own OAuth.

function loadEnvLocal(): Record<string, string> {
  const env: Record<string, string> = {};
  let raw = "";
  try {
    raw = readFileSync(".env.local", "utf8");
  } catch {
    return env;
  }
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    env[trimmed.slice(0, eq)] = trimmed.slice(eq + 1);
  }
  return env;
}

const fileEnv = loadEnvLocal();
for (const [k, v] of Object.entries(fileEnv)) {
  if (process.env[k] === undefined) process.env[k] = v;
}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY (.env.local or the environment).");
  process.exit(1);
}

// google-drive.ts reads the three Drive variables off process.env at call
// time, so it has to be imported after .env.local is folded in.
const { driveConfigured, walkDriveFolder, downloadDriveFile } = await import(
  "../../src/lib/google-drive"
);

const db: SupabaseClient = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false },
});

/** The typed client knows nothing of the 0095 columns until types are regenerated. */
const raw = db as unknown as {
  from: (t: string) => any;
};

// --- plumbing ---------------------------------------------------------------

function sanitizeFileName(name: string): string {
  // Same rule as src/app/(app)/projects/[id]/upload-document.ts. Copied
  // rather than imported: that module pulls in a "use server" file, and a
  // script has no business loading server actions.
  return name.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/_{2,}/g, "_");
}

function isAcceptedMime(mime: string | null): boolean {
  if (!mime) return true;
  return ACCEPTED_MIME_PREFIXES.some((p) => mime.startsWith(p));
}

function mb(bytes: number | null): string {
  if (bytes == null) return "?";
  return bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)}K` : `${(bytes / 1024 / 1024).toFixed(1)}M`;
}

function baseName(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? name : name.slice(0, dot);
}

/** Truncate for the audit table, keeping the end of a long path readable. */
function tail(s: string, max: number): string {
  return s.length <= max ? s : `...${s.slice(s.length - max + 3)}`;
}

/**
 * Whether migration 0095 has been applied.
 *
 * Every migration here is run by hand in the SQL editor, so "the code shipped"
 * and "the column exists" are different days. A missing column comes back as
 * Postgres 42703, and the sync has to say which file to run rather than fail
 * with a column name.
 */
async function migrationApplied(): Promise<boolean> {
  const { error } = await raw
    .from("project_documents")
    .select("drive_file_id, drive_md5, drive_modified_at, drive_path, superseded_at, superseded_by")
    .limit(1);
  if (!error) return true;
  if (error.code === "42703" || error.code === "PGRST204" || /does not exist|could not find/i.test(error.message)) {
    return false;
  }
  throw new Error(`Could not read project_documents: ${error.message}`);
}

// --- the plan ---------------------------------------------------------------

type Action = "upload" | "supersede" | "unchanged" | "skip" | "fail";

type PlanRow = {
  action: Action;
  drivePath: string;
  fileName: string;
  category: DocumentCategory | null;
  reason: string | null;
  driveFileId: string;
  md5: string | null;
  modifiedAt: string | null;
  sizeBytes: number | null;
  mimeType: string;
  ownerInvoice: boolean;
  subcontractorName: string | null;
  subcontractorId: string | null;
  exhibitS: boolean;
  /** The row this one replaces, when the Drive file has changed. */
  supersedesId: string | null;
  /** A deliverable whose empty Drive link this file would fill. */
  deliverableId: string | null;
};

type ExistingDoc = {
  id: string;
  drive_file_id: string | null;
  drive_md5: string | null;
  drive_modified_at: string | null;
  file_name: string;
};

async function buildPlan(cfg: DriveSyncProject): Promise<{ plan: PlanRow[]; walk: { foldersVisited: number; truncated: boolean } }> {
  console.log(`Walking Drive under ${cfg.label} (${cfg.rootFolderId})...`);
  const walk = await walkDriveFolder(cfg.rootFolderId, {
    enter: (relPath) => shouldEnterFolder(cfg, relPath),
  });
  console.log(`  ${walk.foldersVisited} folder(s) opened, ${walk.files.length} file(s) found.`);
  if (walk.truncated) {
    console.log("  WARNING: the folder budget ran out, so this is a partial view of the tree.");
  }

  const { data: existingRows, error: existingError } = await raw
    .from("project_documents")
    .select("id, drive_file_id, drive_md5, drive_modified_at, file_name")
    .eq("project_id", cfg.projectId)
    .not("drive_file_id", "is", null)
    .is("superseded_at", null);
  if (existingError) throw new Error(`Could not list existing documents: ${existingError.message}`);
  const existing = new Map<string, ExistingDoc>(
    (existingRows ?? []).map((d: ExistingDoc) => [d.drive_file_id as string, d]),
  );

  // Subcontractors, for the compliance panel. Matched on company name against
  // the folder name, normalised: "Pyramid Electric, LLC" and "Pyramid
  // Electric LLC" are the same company filed two ways.
  const { data: subs } = await raw
    .from("subcontractors")
    .select("id, company_name")
    .eq("project_id", cfg.projectId);
  const normalise = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const subByName = new Map<string, string>(
    (subs ?? []).map((s: { id: string; company_name: string }) => [normalise(s.company_name), s.id]),
  );

  // Exhibit S rows still waiting for a link, keyed by the file name Exhibit S
  // requires. Only rows with an empty link: "only when that row's link is
  // empty and the match is exact." Status is never touched.
  const deliverableByName = new Map<string, string>();
  const { data: project } = await raw.from("projects").select("spv_name").eq("id", cfg.projectId).maybeSingle();
  const spv = (project?.spv_name as string | null)?.trim() || "";
  if (spv) {
    const { data: rows } = await raw
      .from("project_deliverables")
      .select("id, catalog_key, device_id, version_date, file_url")
      .eq("project_id", cfg.projectId);
    for (const r of (rows ?? []) as {
      id: string;
      catalog_key: string;
      device_id: string | null;
      version_date: string | null;
      file_url: string | null;
    }[]) {
      if ((r.file_url ?? "").trim()) continue;
      const item = CATALOG_BY_KEY.get(r.catalog_key);
      if (!item || !r.version_date) continue;
      const name = deliverableFileName({
        spv,
        item,
        versionDate: r.version_date,
        deviceId: r.device_id || null,
      });
      deliverableByName.set(name.toLowerCase(), r.id);
    }
  }

  const plan: PlanRow[] = [];

  for (const f of walk.files) {
    const base: PlanRow = {
      action: "skip",
      drivePath: f.path,
      fileName: f.name,
      category: null,
      reason: null,
      driveFileId: f.id,
      md5: f.md5,
      modifiedAt: f.modifiedAt,
      sizeBytes: f.sizeBytes,
      mimeType: f.mimeType,
      ownerInvoice: false,
      subcontractorName: null,
      subcontractorId: null,
      exhibitS: false,
      supersedesId: null,
      deliverableId: null,
    };

    const verdict = classify(cfg, f.path, f.name);
    if (!verdict.ok) {
      plan.push({ ...base, reason: verdict.reason });
      continue;
    }
    const c = verdict.value;

    // A Google Doc or Sheet has no bytes to copy. Saying so is more use than
    // a 403 that reads like a permission problem.
    if (f.mimeType.startsWith("application/vnd.google-apps.")) {
      plan.push({
        ...base,
        category: c.category,
        reason: `Google ${f.mimeType.split(".").pop()}, no file to copy`,
      });
      continue;
    }
    if (!isAcceptedMime(f.mimeType)) {
      plan.push({ ...base, category: c.category, reason: `type not accepted (${f.mimeType})` });
      continue;
    }
    if (f.sizeBytes != null && f.sizeBytes > MAX_FILE_BYTES) {
      plan.push({ ...base, category: c.category, reason: `over the 50 MB limit (${mb(f.sizeBytes)})` });
      continue;
    }

    let subcontractorId: string | null = null;
    if (c.subcontractorName) {
      subcontractorId = subByName.get(normalise(c.subcontractorName)) ?? null;
      // Not fatal. The document still belongs on the page; it just will not
      // appear on the compliance panel until the sub exists in the app.
    }

    const deliverableId = c.exhibitS
      ? deliverableByName.get(baseName(f.name).toLowerCase()) ?? null
      : null;

    const prior = existing.get(f.id);
    const row: PlanRow = {
      ...base,
      category: c.category,
      ownerInvoice: c.ownerInvoice,
      subcontractorName: c.subcontractorName,
      subcontractorId,
      exhibitS: c.exhibitS,
      deliverableId,
    };

    if (!prior) {
      plan.push({ ...row, action: "upload" });
      continue;
    }

    const changed = driveFileChanged(
      { md5: f.md5, modifiedAt: f.modifiedAt },
      { md5: prior.drive_md5, modifiedAt: prior.drive_modified_at },
    );

    plan.push(
      changed
        ? { ...row, action: "supersede", supersedesId: prior.id }
        : { ...row, action: "unchanged", reason: "already current" },
    );
  }

  // A file can be final by its own name and still lose to a sibling: the
  // unsigned PDF next to the signed one, or the same bytes filed in a second
  // folder. Only new uploads are demoted - a row already in the app stays
  // until somebody retires it, rather than vanishing on a naming change.
  const losers = siblingLosers(
    walk.files.map((f) => ({ key: f.id, folder: f.path, fileName: f.name, md5: f.md5 })),
    new Set(plan.filter((r) => r.action === "upload").map((r) => r.driveFileId)),
    new Set(
      plan
        .filter((r) => r.action === "upload" || r.action === "supersede" || r.action === "unchanged")
        .map((r) => r.driveFileId),
    ),
  );
  for (const [i, r] of plan.entries()) {
    const why = losers.get(r.driveFileId);
    if (why && r.action === "upload") plan[i] = { ...r, action: "skip", reason: why };
  }

  // Newest-looking work first, then alphabetical, so the audit table reads
  // the way she would scan it.
  const rank: Record<Action, number> = { upload: 0, supersede: 1, fail: 2, skip: 3, unchanged: 4 };
  plan.sort(
    (a, b) =>
      rank[a.action] - rank[b.action] ||
      a.drivePath.localeCompare(b.drivePath) ||
      a.fileName.localeCompare(b.fileName),
  );
  return { plan, walk };
}

// --- the audit table --------------------------------------------------------

function printAudit(plan: PlanRow[]): void {
  const cols = [
    ["#", 4],
    ["Action", 10],
    ["Type", 15],
    ["File", 46],
    ["Folder", 44],
    ["Size", 6],
    ["Why / note", 44],
  ] as const;
  const line = cols.map(([, w]) => "-".repeat(w)).join("  ");
  const pad = (v: string, w: number) => (v.length > w ? tail(v, w) : v.padEnd(w));

  console.log("");
  console.log(cols.map(([h, w]) => pad(h, w)).join("  "));
  console.log(line);

  plan.forEach((r, i) => {
    const note =
      r.action === "upload" || r.action === "supersede"
        ? [
            r.deliverableId ? "fills an Exhibit S link" : null,
            r.subcontractorName && !r.subcontractorId
              ? `sub "${r.subcontractorName}" not in the app`
              : r.subcontractorId
                ? `sub ${r.subcontractorName}`
                : null,
            r.ownerInvoice ? "owner invoice" : null,
            r.action === "supersede" ? "replaces the current row" : null,
          ]
            .filter(Boolean)
            .join("; ")
        : (r.reason ?? "");
    console.log(
      [
        pad(String(i + 1), 4),
        pad(r.action, 10),
        pad(r.category ?? "-", 15),
        pad(r.fileName, 46),
        pad(r.drivePath || "(root)", 44),
        pad(mb(r.sizeBytes), 6),
        pad(note, 44),
      ].join("  "),
    );
  });
  console.log(line);
}

function counts(plan: PlanRow[]) {
  const c = { upload: 0, supersede: 0, unchanged: 0, skip: 0, fail: 0 };
  for (const r of plan) c[r.action] += 1;
  return c;
}

/** Skips grouped by reason, because 300 lines of "not on the allow-list" is noise. */
function printSkipSummary(plan: PlanRow[]): void {
  const by = new Map<string, number>();
  for (const r of plan) {
    if (r.action !== "skip") continue;
    const key = (r.reason ?? "unknown").replace(/"[^"]*"/g, '"..."');
    by.set(key, (by.get(key) ?? 0) + 1);
  }
  if (!by.size) return;
  console.log("\nSkipped, by reason:");
  for (const [reason, n] of [...by.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(n).padStart(5)}  ${reason}`);
  }
}

// --- applying ---------------------------------------------------------------

type ApplyResult = { uploaded: number; superseded: number; failed: number; errors: string[] };

async function applyPlan(cfg: DriveSyncProject, plan: PlanRow[]): Promise<ApplyResult> {
  // --limit bounds the writing, not the walk: the audit table still shows the
  // whole picture, so a bounded first run is visibly a part of it.
  const todo = plan
    .filter((r) => r.action === "upload" || r.action === "supersede")
    .slice(0, Number.isFinite(LIMIT) ? LIMIT : undefined);
  const result: ApplyResult = { uploaded: 0, superseded: 0, failed: 0, errors: [] };
  if (Number.isFinite(LIMIT)) {
    console.log(`  --limit ${LIMIT}: writing the first ${todo.length} of them.`);
  }

  for (const [i, r] of todo.entries()) {
    const label = `${i + 1}/${todo.length} ${r.drivePath}/${r.fileName}`;
    // Set once the old row has stepped aside, so a failure further down can
    // put it back rather than leaving the project a document short.
    let steppedAside = false;
    try {
      const { bytes } = await downloadDriveFile(r.driveFileId);
      if (bytes.byteLength > MAX_FILE_BYTES) {
        // Drive omits size for some files, so the real check is here.
        throw new Error(`over the 50 MB limit (${mb(bytes.byteLength)})`);
      }

      // The old row leaves "current" BEFORE the new one arrives: one current
      // row per Drive file is a unique index, and two rows cannot both hold
      // the slot even for the width of one insert.
      if (r.supersedesId) {
        const { error: stepErr } = await raw
          .from("project_documents")
          .update({ superseded_at: new Date().toISOString() })
          .eq("id", r.supersedesId);
        if (stepErr) throw new Error(`could not supersede the current row: ${stepErr.message}`);
        steppedAside = true;
      }

      const documentId = crypto.randomUUID();
      const storagePath = `${cfg.projectId}/${documentId}/${sanitizeFileName(r.fileName)}`;
      const { error: upErr } = await db.storage
        .from(DOCUMENT_BUCKET)
        .upload(storagePath, bytes, { contentType: r.mimeType, upsert: false, cacheControl: "3600" });
      if (upErr) throw new Error(`storage: ${upErr.message}`);

      const text = await extractText(r.fileName, bytes);

      const { error: insErr } = await raw.from("project_documents").insert({
        id: documentId,
        project_id: cfg.projectId,
        storage_path: storagePath,
        file_name: r.fileName,
        mime_type: r.mimeType,
        size_bytes: bytes.byteLength,
        category: r.category,
        owner_invoice: r.ownerInvoice,
        subcontractor_id: r.subcontractorId,
        description: `Synced from Drive: ${r.drivePath || "(project root)"}`,
        extracted_text: text.text,
        pages_count: text.pages,
        text_status: text.status,
        text_error: text.reason,
        drive_file_id: r.driveFileId,
        drive_md5: r.md5,
        drive_modified_at: r.modifiedAt,
        drive_path: r.drivePath,
        drive_synced_at: new Date().toISOString(),
      });
      if (insErr) {
        // The row lost, so the blob has to go too, or the bucket fills with
        // files nothing points at.
        await db.storage.from(DOCUMENT_BUCKET).remove([storagePath]);
        throw new Error(`insert: ${insErr.message}`);
      }

      // Now that the replacement exists, record what it replaced. Cosmetic
      // next to the step-aside above: the old row is already out of the list,
      // and this is the trail back to the row that took its place.
      if (r.supersedesId) {
        const { error: supErr } = await raw
          .from("project_documents")
          .update({ superseded_by: documentId })
          .eq("id", r.supersedesId);
        if (supErr) {
          result.errors.push(
            `${r.fileName}: replaced, but the old row has no link to its replacement (${supErr.message})`,
          );
        }
        result.superseded += 1;
        steppedAside = false;
      }

      if (r.deliverableId) {
        // Re-read at write time. The plan was built minutes ago and Zarina
        // may have pasted a link since; hers wins. Checked here rather than
        // with an is-null filter because an empty string is also "no link",
        // and a filter on null alone would silently skip those rows.
        const { data: live } = await raw
          .from("project_deliverables")
          .select("file_url")
          .eq("id", r.deliverableId)
          .maybeSingle();
        const current = ((live?.file_url as string | null) ?? "").trim();
        if (current) {
          result.errors.push(`${r.fileName}: Exhibit S row already has a link, left alone`);
        } else {
          const link = `https://drive.google.com/file/d/${r.driveFileId}/view`;
          // Only the link. Never state: "Accepted and other statuses stay
          // manual."
          const { error: linkErr } = await raw
            .from("project_deliverables")
            .update({ file_url: link })
            .eq("id", r.deliverableId);
          if (linkErr) result.errors.push(`${r.fileName}: Exhibit S link not filled (${linkErr.message})`);
        }
      }

      result.uploaded += 1;
      console.log(`  OK   ${label} -> ${r.category} (text ${text.status})`);
    } catch (err) {
      result.failed += 1;
      const message = err instanceof Error ? err.message : String(err);
      // The old row stepped aside for a replacement that never arrived. Put
      // it back: a failed sync should cost a night, not a document.
      if (steppedAside && r.supersedesId) {
        const { error: undoErr } = await raw
          .from("project_documents")
          .update({ superseded_at: null })
          .eq("id", r.supersedesId);
        if (undoErr) {
          result.errors.push(
            `${r.fileName}: FAILED and the previous row is still hidden - restore it by hand (${undoErr.message})`,
          );
        }
      }
      result.errors.push(`${r.drivePath}/${r.fileName}: ${message}`);
      console.log(`  FAIL ${label}: ${message}`);
    }
  }

  return result;
}

// --- the pending backfill ---------------------------------------------------
//
// Zarina: "Also backfill the 41 Sussex documents that are pending." They were
// uploaded by hand, so their bytes are in Storage rather than in Drive, and
// nothing has ever advanced them past 'pending'. Until this runs, the AI can
// see their names and nothing inside them.
//
// Not scripts/backfill-text.mjs: that one only picks up rows already marked
// 'skipped', and runs OCR, which has no place in a nightly job.

async function backfillPending(): Promise<void> {
  const { data: docs, error } = await raw
    .from("project_documents")
    .select("id, file_name, storage_path, mime_type")
    .eq("project_id", PROJECT_ID)
    .eq("text_status", "pending");
  if (error) throw new Error(`Could not list pending documents: ${error.message}`);

  const rows = (docs ?? []) as { id: string; file_name: string; storage_path: string }[];
  console.log(`\n${rows.length} document(s) at text_status 'pending'.`);
  if (!rows.length) return;
  if (!APPLY) {
    for (const d of rows) console.log(`  would extract  ${d.file_name}`);
    console.log("\nDry run. Nothing written. Re-run with --apply.");
    return;
  }

  let ready = 0;
  let skipped = 0;
  let failed = 0;
  for (const [i, d] of rows.entries()) {
    const label = `${i + 1}/${rows.length} ${d.file_name}`;
    try {
      const { data: blob, error: dlErr } = await db.storage.from(DOCUMENT_BUCKET).download(d.storage_path);
      if (dlErr || !blob) throw new Error(dlErr?.message ?? "no bytes in storage");
      const text = await extractText(d.file_name, new Uint8Array(await blob.arrayBuffer()));
      const { error: upErr } = await raw
        .from("project_documents")
        .update({
          extracted_text: text.text,
          pages_count: text.pages,
          text_status: text.status,
          text_error: text.reason,
        })
        .eq("id", d.id);
      if (upErr) throw new Error(upErr.message);
      if (text.status === "ready") ready += 1;
      else skipped += 1;
      console.log(`  ${text.status.toUpperCase().padEnd(7)} ${label}${text.reason ? ` - ${text.reason}` : ""}`);
    } catch (err) {
      failed += 1;
      console.log(`  FAILED  ${label}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  console.log(`\nready ${ready}, skipped ${skipped}, failed ${failed}.`);
  if (skipped) {
    console.log("Skipped files are scanned or have no extractor. Run scripts/backfill-text.mjs at those for OCR.");
  }
}

// --- main -------------------------------------------------------------------

const cfg = syncProjectById(PROJECT_ID);
if (!cfg) {
  console.error(`No Drive sync config for project ${PROJECT_ID}. Add it to src/lib/drive-sync-config.ts.`);
  process.exit(1);
}

if (!(await migrationApplied())) {
  console.error("Migration 0095 has not been applied. Run db/migrations/0095_document_drive_sync.sql");
  console.error("in the Supabase SQL editor first - without it there is nowhere to record which Drive");
  console.error("file a document came from, and the sync would upload the whole tree again every night.");
  process.exit(1);
}

if (BACKFILL_PENDING) {
  await backfillPending();
  process.exit(0);
}

if (!driveConfigured()) {
  console.error("Drive is not connected. GOOGLE_DRIVE_CLIENT_ID, GOOGLE_DRIVE_CLIENT_SECRET and");
  console.error("GOOGLE_DRIVE_REFRESH_TOKEN must be set in .env.local on this machine (Vercel's copy");
  console.error("does not reach this process).");
  process.exit(1);
}

console.log(`\n${cfg.label} - Drive document sync - ${APPLY ? "APPLY" : "DRY RUN"}`);
console.log("=".repeat(72));

const started = new Date().toISOString();
const { plan, walk } = await buildPlan(cfg);

// Every file that would be written, always listed in full: this is the table
// she is approving, and summarising it would defeat the point. Skips are
// listed too while there are few enough to read, and grouped by reason after
// that - several hundred lines of "not on the allow-list" is noise, and the
// grouped counts say the same thing.
const skips = plan.filter((r) => r.action === "skip");
printAudit(skips.length <= 40 ? plan : plan.filter((r) => r.action !== "skip"));
printSkipSummary(plan);

const c = counts(plan);
console.log(
  `\nnew ${c.upload}, changed ${c.supersede}, unchanged ${c.unchanged}, skipped ${c.skip}, seen ${plan.length}.`,
);

let applied: ApplyResult = { uploaded: 0, superseded: 0, failed: 0, errors: [] };
if (APPLY) {
  console.log("\nApplying...");
  applied = await applyPlan(cfg, plan);
  console.log(`\nuploaded ${applied.uploaded}, superseded ${applied.superseded}, failed ${applied.failed}.`);
  for (const e of applied.errors) console.log(`  ! ${e}`);
} else {
  console.log("\nDry run. Nothing uploaded, nothing changed. Re-run with --apply.");
}

// The run goes in the log either way: the audit table she approves is a run,
// and the Documents page needs to be able to say when it last happened.
const { error: logErr } = await raw.from("project_drive_syncs").insert({
  project_id: cfg.projectId,
  started_at: started,
  finished_at: new Date().toISOString(),
  mode: APPLY ? "apply" : "dry_run",
  status: applied.failed > 0 ? "partial" : walk.truncated ? "partial" : "ok",
  files_seen: plan.length,
  uploaded: applied.uploaded,
  superseded: applied.superseded,
  unchanged: c.unchanged,
  skipped: c.skip,
  failed: applied.failed,
  notes: [
    `${walk.foldersVisited} folders opened`,
    walk.truncated ? "folder budget exhausted - partial tree" : null,
    APPLY ? null : `planned: ${c.upload} new, ${c.supersede} changed`,
    ...applied.errors.slice(0, 10),
  ]
    .filter(Boolean)
    .join("\n"),
});
if (logErr) console.log(`  (could not write the run log: ${logErr.message})`);

process.exit(applied.failed > 0 ? 1 : 0);

/**
 * Three Sussex project fields, 2026-12-10. Zarina: "Name fixes, go on both."
 *
 *   name                      Sussexx CSG 1 LLC -> Sussex CSG 1 LLC
 *   spv_name                  Sussex            -> Sussex CSG 1 LLC
 *   submittal_drive_folder_id null              -> the Approved datasheets folder
 *
 * spv_name is not cosmetic. It is the first segment of every file name
 * Exhibit S requires (deliverableFileName in src/lib/exhibit-s.ts), and
 * Exhibit S says the name must start with the owner's SPV name, which is what
 * DE's own files use. So this is also what makes the Drive sync's exact-match
 * link fill possible: while the app builds "Sussex_IFP Civil_v2026-11-03" and
 * Drive holds "Sussex CSG 1 LLC_IFP Civil_v2026-11-03", nothing ever matches.
 *
 * Names already printed on issued submittals are frozen in their payloads and
 * are not touched. Names generated from here on will differ from the older
 * ones by this prefix, which is the correction, not a side effect.
 *
 * Usage:
 *   npx tsx scripts/documents/sussex-name-fixes-2026-12-10.mts
 *   npx tsx scripts/documents/sussex-name-fixes-2026-12-10.mts --apply
 */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

import { SUSSEX_PROJECT_ID } from "../../src/lib/drive-sync-config";

const APPLY = process.argv.includes("--apply");

function loadEnvLocal(): Record<string, string> {
  const env: Record<string, string> = {};
  let text = "";
  try {
    text = readFileSync(".env.local", "utf8");
  } catch {
    return env;
  }
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq === -1) continue;
    env[t.slice(0, eq)] = t.slice(eq + 1);
  }
  return env;
}

const fileEnv = loadEnvLocal();
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? fileEnv.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? fileEnv.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });

const WANT = {
  name: "Sussex CSG 1 LLC",
  spv_name: "Sussex CSG 1 LLC",
  // 04_Procurement/Vendor_Submittals_Datasheets, given by Zarina 2026-12-10.
  submittal_drive_folder_id: "1f7di5asiBrDOzTwg-23Jchs8P69jXy0s",
} as const;

const { data: before, error } = await db
  .from("projects")
  .select("id, name, spv_name, submittal_prefix, submittal_drive_folder_id")
  .eq("id", SUSSEX_PROJECT_ID)
  .maybeSingle();
if (error) {
  console.error(`Could not read the project: ${error.message}`);
  process.exit(1);
}
if (!before) {
  console.error(`No project ${SUSSEX_PROJECT_ID}.`);
  process.exit(1);
}

const row = before as Record<string, string | null>;
const changes = (Object.keys(WANT) as (keyof typeof WANT)[])
  .map((field) => ({ field, from: row[field] ?? null, to: WANT[field] }))
  .filter((c) => c.from !== c.to);

console.log(`\nSussex project fields - ${APPLY ? "APPLY" : "DRY RUN"}`);
console.log("=".repeat(72));
console.log(`${"Field".padEnd(26)}  ${"Now".padEnd(20)}  Becomes`);
console.log("-".repeat(72));
for (const c of changes) {
  console.log(`${c.field.padEnd(26)}  ${String(c.from ?? "(null)").padEnd(20)}  ${c.to}`);
}
if (!changes.length) console.log("Nothing to change - all three already hold the right value.");
console.log("-".repeat(72));

if (!changes.length) process.exit(0);

if (!APPLY) {
  console.log("\nDry run. Nothing written. Re-run with --apply.");
  process.exit(0);
}

const patch = Object.fromEntries(changes.map((c) => [c.field, c.to]));
const { error: upErr } = await db.from("projects").update(patch).eq("id", SUSSEX_PROJECT_ID);
if (upErr) {
  console.error(`\nUpdate refused: ${upErr.message}`);
  process.exit(1);
}

const { data: after } = await db
  .from("projects")
  .select("name, spv_name, submittal_drive_folder_id")
  .eq("id", SUSSEX_PROJECT_ID)
  .maybeSingle();
console.log(`\nApplied. Now: ${JSON.stringify(after)}`);

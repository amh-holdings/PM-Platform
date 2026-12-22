/**
 * Load an IBT monthly cost report into a project's cost codes and sub billing.
 *
 * IBT TVIG CT JV keeps the books on the joint venture jobs and sends four
 * reports a month: job cost, AP aging, contract receivables and an income
 * statement. The job cost report's "Costs to Date" column is what our cost
 * codes should agree with, and the AP aging is the record of which vendor
 * invoices are still outstanding.
 *
 * Phil was going to map this process by hand in October and it never got
 * written down, so it has been re-derived from the reports every month since.
 * This is that process, as code.
 *
 * ---------------------------------------------------------------------------
 * The figures live OUTSIDE this file, on purpose.
 *
 * Pass --input with a JSON file under db/reference/, which .gitignore already
 * excludes as "source spreadsheets / reference docs (contain owner names +
 * financial data)". The mechanism is shipped code and gets reviewed; the
 * vendor names, invoice numbers and amounts stay local. Transcribe each
 * month's reports into a new file and run this against it.
 *
 * See db/reference/ibt-cost-reports/ for the shape. In brief:
 *   project_id          the project these reports belong to
 *   cost_codes[]        code, name, costs_to_date, from the job cost report
 *   held_cost_codes[]   codes whose meaning differs between the two systems
 *   vendor_invoices[]   vendor, app_number, invoice, dates, amount, paid
 * ---------------------------------------------------------------------------
 *
 * What it deliberately does NOT do:
 *
 * Budgets are never written. Our estimates are AHC's own and theirs are the
 * JV's job budget. Two books, two legitimate numbers, and overwriting one
 * with the other destroys our cost basis.
 *
 * A cost code whose name does not agree between the two systems is skipped,
 * never guessed. The same code number has meant a different scope in each
 * system more than once, and a silent mis-post is worse than a held line.
 *
 * An invoice marked paid gets status 'paid' and NO paid_at. The AP aging
 * proves the fact of payment by omission, and states no date. A real date
 * can be filled in later; an invented one cannot be told from a real one.
 *
 * Usage:
 *   npx tsx scripts/project-financials/load-ibt-cost-report.mts --input <file>
 *   npx tsx scripts/project-financials/load-ibt-cost-report.mts --input <file> --apply
 */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

type CostCode = { code: string; name: string; costs_to_date: number };
type HeldCode = { code: string; amount: number; ours: string; theirs: string; why: string };
type VendorInvoice = {
  vendor: string;
  app_number: number;
  invoice: string;
  invoice_date: string;
  due_date: string;
  amount: number;
  billed_previous: number;
  paid: boolean;
};
type Report = {
  project_id: string;
  project: string;
  source: string;
  as_of: string;
  ap_as_of?: string;
  reported_costs_to_date?: number;
  reported_ap_outstanding?: number;
  cost_codes: CostCode[];
  held_cost_codes?: HeldCode[];
  vendor_invoices?: VendorInvoice[];
  non_sub_payables?: { vendor: string; amount: number; note: string }[];
};

const argv = process.argv.slice(2);
const APPLY = argv.includes("--apply");
const inputAt = argv.indexOf("--input");
if (inputAt === -1 || !argv[inputAt + 1]) {
  console.error("Pass --input <file>, a report JSON under db/reference/. See the header for the shape.");
  process.exit(1);
}
const report = JSON.parse(readFileSync(argv[inputAt + 1], "utf8")) as Report;

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });
const money = (n: number) => n.toFixed(2).padStart(12);

console.log(`\n${report.project} - ${report.source} - ${APPLY ? "APPLY" : "DRY RUN"}`);
console.log("=".repeat(96));

const problems: string[] = [];

// ---------------------------------------------------------------- cost codes

type CodeRow = { id: string; code: string; name: string; actual_cost: number | null };
const { data: codesRaw, error: codeErr } = await db
  .from("cost_codes")
  .select("id, code, name, actual_cost")
  .eq("project_id", report.project_id);
if (codeErr) {
  console.error(`Could not read cost codes: ${codeErr.message}`);
  process.exit(1);
}
const codeByNumber = new Map((codesRaw as CodeRow[]).map((r) => [r.code, r]));

console.log(`Cost code actuals as of ${report.as_of}:`);
const codeWrites: { row: CodeRow; to: number }[] = [];
for (const c of report.cost_codes) {
  const row = codeByNumber.get(c.code);
  if (!row) {
    problems.push(`${c.code}: not among this project's cost codes`);
    continue;
  }
  // The code number alone is not enough. Confirm the two systems mean the
  // same scope before a number is written to it.
  if (!row.name.toLowerCase().startsWith(c.name.toLowerCase())) {
    problems.push(`${c.code}: we call it "${row.name}", the report calls it "${c.name}" - skipped`);
    continue;
  }
  const now = Number(row.actual_cost ?? 0);
  const delta = Number((c.costs_to_date - now).toFixed(2));
  console.log(
    `  ${c.code.padEnd(11)} ${row.name.slice(0, 32).padEnd(33)} ${money(now)} -> ${money(c.costs_to_date)}  ${delta === 0 ? "agrees" : (delta > 0 ? "+" : "") + delta.toFixed(2)}`,
  );
  if (delta !== 0) codeWrites.push({ row, to: c.costs_to_date });
}

for (const h of report.held_cost_codes ?? []) {
  console.log(`  ${h.code.padEnd(11)} ${"HELD".padEnd(33)} ${money(h.amount)}     ours "${h.ours}" vs theirs "${h.theirs}"`);
  console.log(`${" ".repeat(14)}${h.why}`);
}

// --------------------------------------------------------------- sub billing

type SubRow = { id: string; company_name: string };
type PayApp = { id: string; subcontractor_id: string; app_number: number; invoice_number: string | null; invoice_total: number | null; status: string };

const invoices = report.vendor_invoices ?? [];
const payWrites: PayApp[] = [];
const newApps: Record<string, unknown>[] = [];

if (invoices.length) {
  const { data: subsRaw } = await db
    .from("subcontractors")
    .select("id, company_name")
    .eq("project_id", report.project_id);
  const subs = (subsRaw ?? []) as SubRow[];
  const { data: appsRaw } = await db
    .from("sub_pay_apps")
    .select("id, subcontractor_id, app_number, invoice_number, invoice_total, status")
    .eq("project_id", report.project_id);
  const apps = (appsRaw ?? []) as PayApp[];

  console.log(`\nVendor invoices as of ${report.ap_as_of ?? report.as_of}:`);
  for (const inv of invoices) {
    const sub = subs.find((s) => s.company_name.toLowerCase().startsWith(inv.vendor.toLowerCase()));
    if (!sub) {
      problems.push(`${inv.invoice}: no subcontractor matching "${inv.vendor}"`);
      continue;
    }
    const existing = apps.find((a) => (a.invoice_number ?? "") === inv.invoice);
    if (existing) {
      if (Number(existing.invoice_total) !== inv.amount) {
        problems.push(`${inv.invoice}: we hold ${existing.invoice_total}, the report says ${inv.amount} - skipped`);
        continue;
      }
      const want = inv.paid ? "paid" : existing.status;
      if (existing.status === want) {
        console.log(`  ${inv.invoice.padEnd(15)} ${sub.company_name.slice(0, 26).padEnd(27)} ${money(inv.amount)}  ${existing.status}, agrees`);
        continue;
      }
      console.log(`  ${inv.invoice.padEnd(15)} ${sub.company_name.slice(0, 26).padEnd(27)} ${money(inv.amount)}  ${existing.status} -> paid`);
      payWrites.push(existing);
      continue;
    }
    if (apps.some((a) => a.subcontractor_id === sub.id && a.app_number === inv.app_number)) {
      problems.push(`${inv.invoice}: ${sub.company_name} already has an app #${inv.app_number} - skipped`);
      continue;
    }
    console.log(`  ${inv.invoice.padEnd(15)} ${sub.company_name.slice(0, 26).padEnd(27)} ${money(inv.amount)}  new, enters as received`);
    newApps.push({
      project_id: report.project_id,
      subcontractor_id: sub.id,
      app_number: inv.app_number,
      app_date: inv.invoice_date,
      period_end: inv.invoice_date,
      invoice_number: inv.invoice,
      invoice_date: inv.invoice_date,
      invoice_total: inv.amount,
      due_date: inv.due_date,
      retainage_pct: 0,
      billed_previous: inv.billed_previous,
      billed_this_period: inv.amount,
      billed_to_date: Number((inv.billed_previous + inv.amount).toFixed(2)),
      amount_due: inv.amount,
      status: "received",
      notes: `Entered from ${report.source}.`,
    });
  }
}

console.log("=".repeat(96));
for (const p of problems) console.log(`  ! ${p}`);
console.log(
  `\n${codeWrites.length} cost code(s) to update, ${(report.held_cost_codes ?? []).length} held, ` +
    `${payWrites.length} invoice(s) to mark paid, ${newApps.length} to add.`,
);

if (!APPLY) {
  console.log("\nDry run. Nothing written. Re-run with --apply.");
  process.exit(problems.length ? 1 : 0);
}

for (const w of codeWrites) {
  const { error } = await db.from("cost_codes").update({ actual_cost: w.to }).eq("id", w.row.id);
  console.log(error ? `  FAIL ${w.row.code}: ${error.message}` : `  OK   ${w.row.code}`);
}
for (const p of payWrites) {
  // Status only. The aging proves payment by omission and states no date.
  const { error } = await db
    .from("sub_pay_apps")
    .update({ status: "paid", notes: `Paid per ${report.source}: absent from the aging. No payment date on the report, so paid_at is left blank.` })
    .eq("id", p.id);
  console.log(error ? `  FAIL ${p.invoice_number}: ${error.message}` : `  OK   ${p.invoice_number} -> paid`);
}
if (newApps.length) {
  const { error } = await db.from("sub_pay_apps").insert(newApps);
  console.log(error ? `  FAIL insert: ${error.message}` : `  OK   added ${newApps.length} invoice(s)`);
}

// ------------------------------------------------------------ the two checks

const { data: afterCodes } = await db.from("cost_codes").select("actual_cost").eq("project_id", report.project_id);
const actuals = (afterCodes ?? []).reduce((s, r: { actual_cost: number | null }) => s + Number(r.actual_cost ?? 0), 0);
const held = (report.held_cost_codes ?? []).reduce((s, h) => s + h.amount, 0);
if (report.reported_costs_to_date != null) {
  const gap = Number((report.reported_costs_to_date - actuals - held).toFixed(2));
  console.log(`\nActuals ${actuals.toFixed(2)} plus held ${held.toFixed(2)} against the report's ${report.reported_costs_to_date.toFixed(2)}: ${gap === 0 ? "reconciles" : `off by ${gap.toFixed(2)}`}`);
}

const { data: afterApps } = await db
  .from("sub_pay_apps")
  .select("invoice_total, status")
  .eq("project_id", report.project_id);
const open = (afterApps ?? [])
  .filter((a: { status: string }) => a.status !== "paid")
  .reduce((s, a: { invoice_total: number | null }) => s + Number(a.invoice_total ?? 0), 0);
const nonSub = (report.non_sub_payables ?? []).reduce((s, p) => s + p.amount, 0);
if (report.reported_ap_outstanding != null) {
  const gap = Number((report.reported_ap_outstanding - open - nonSub).toFixed(2));
  console.log(`Open sub billing ${open.toFixed(2)} plus non-sub payables ${nonSub.toFixed(2)} against the aging's ${report.reported_ap_outstanding.toFixed(2)}: ${gap === 0 ? "reconciles" : `off by ${gap.toFixed(2)}`}`);
}

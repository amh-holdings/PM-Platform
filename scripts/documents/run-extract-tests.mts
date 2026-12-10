/**
 * Text extraction for the Q&A index - known-answer tests on real bytes.
 *
 * The thing worth guarding is not "does pdf-parse work". It is the scanned-PDF
 * verdict. A drawing set is almost all lines and a scanned contract is all
 * pixels; both come back with nearly no text, and storing that as 'ready' is
 * worse than storing nothing, because the Q&A would then answer "the contract
 * does not say" out of an empty string. So the tests build both a PDF with
 * real text and a PDF with almost none, and check they land differently.
 *
 * Run: npx tsx scripts/documents/run-extract-tests.mts
 */
import { PDFDocument, StandardFonts } from "pdf-lib";
import * as XLSX from "xlsx";

import { extractText } from "./extract-text.mts";

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, got?: unknown) {
  if (ok) {
    passed++;
    console.log(`  PASS  ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL  ${name}${got === undefined ? "" : `  got ${JSON.stringify(got)}`}`);
  }
}

/** A PDF with `lines` of real text on each of `pages` pages. */
async function makePdf(pages: number, lines: string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let p = 0; p < pages; p++) {
    const page = doc.addPage([612, 792]);
    lines.forEach((text, i) => {
      page.drawText(text, { x: 40, y: 740 - i * 14, size: 10, font });
    });
  }
  return doc.save();
}

const body = [
  "SUSSEX CSG 1 LLC - WEEKLY PROGRESS REPORT",
  "Week ending December 6, 2026. Civil works continue on Basin 2.",
  "The DelDOT entrance set is with Exactus for a revised stamp.",
  "Decommissioning bond remains outstanding with Shore United Bank.",
  "Georgetown Fire Marshal readout is pending from Mark.",
  "Permits in hand: building permit, E and S approval, SCD notice.",
  "No lost time incidents. Manpower averaged eleven on site.",
  "Next week: perimeter controls inspection and stabilization.",
];

console.log("\n=== a PDF with real text is ready, and the text is really there ===");
const textPdf = await extractText("Weekly Report.pdf", await makePdf(2, body));
check("status ready", textPdf.status === "ready", textPdf);
check("page count is right", textPdf.pages === 2, textPdf.pages);
check("the text came through", (textPdf.text ?? "").includes("Decommissioning bond"), (textPdf.text ?? "").slice(0, 80));
check("both pages came through", ((textPdf.text ?? "").match(/WEEKLY PROGRESS REPORT/g) ?? []).length === 2);
check("no error", textPdf.reason === null);

console.log("\n=== a PDF with almost no text is held back for OCR, not called ready ===");
// One short line over ten pages: the shape of a scanned set, or a drawing
// package whose sheets are all geometry.
const scanned = await extractText("Scanned Set.pdf", await makePdf(10, ["C-101"]));
check("status skipped", scanned.status === "skipped", scanned);
check("the reason says why", /scanned/i.test(scanned.reason ?? ""), scanned.reason);
check("the page count is still recorded", scanned.pages === 10, scanned.pages);
check(
  "it is NOT indexed, so the Q&A cannot answer from it",
  scanned.status !== "ready",
);

console.log("\n=== the threshold scales with page count ===");
// The same single line on one page is thin but plausible for a cover sheet,
// and still under the 50-char floor, so it is held back too.
const onePage = await extractText("Cover.pdf", await makePdf(1, ["C-101"]));
check("one sparse page is held back as well", onePage.status === "skipped", onePage);
// A page with a paragraph on it clears the per-page bar.
const dense = await extractText("Memo.pdf", await makePdf(1, body));
check("one dense page is ready", dense.status === "ready", dense);

console.log("\n=== plain text formats ===");
for (const name of ["Notes.txt", "Log.csv", "README.md", "Thread.eml"]) {
  const r = await extractText(name, new TextEncoder().encode("Shore United Bank bond pending"));
  check(`${name} -> ready`, r.status === "ready" && (r.text ?? "").includes("Shore United"), r);
}

console.log("\n=== spreadsheets ===");
const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(
  book,
  XLSX.utils.aoa_to_sheet([
    ["Item", "Amount"],
    ["Civil 90%", 1234567.89],
    ["Mechanical", 42],
  ]),
  "SOV",
);
XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Week", "Pct"], ["2026-12-06", 0.42]]), "Progress");
const xlsxBytes = new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }));
const sheet = await extractText("Job Cost.xlsx", xlsxBytes);
check("xlsx -> ready", sheet.status === "ready", sheet.status);
check("the values are in the text", (sheet.text ?? "").includes("1234567.89"), (sheet.text ?? "").slice(0, 120));
check("each sheet is named, so two tabs do not read as one", (sheet.text ?? "").includes("### Progress"));
check("both tabs are present", (sheet.text ?? "").includes("### SOV") && (sheet.text ?? "").includes("0.42"));

console.log("\n=== a type with no extractor is skipped, with a reason ===");
for (const name of ["Photo.jpg", "Site.png", "Archive.zip", "Drawing.dwg", "NoExtension"]) {
  const r = await extractText(name, new Uint8Array([1, 2, 3, 4]));
  check(`${name} -> skipped with a reason`, r.status === "skipped" && (r.reason ?? "").length > 0, r);
}

console.log("\n=== corrupt bytes fail cleanly rather than throwing ===");
const badPdf = await extractText("Broken.pdf", new TextEncoder().encode("this is not a PDF at all"));
check("a bad PDF -> failed, not a crash", badPdf.status === "failed", badPdf);
check("the reason names the parser", /pdf-parse/.test(badPdf.reason ?? ""), badPdf.reason);
check("no text is stored for it", badPdf.text === null);

const badDocx = await extractText("Broken.docx", new Uint8Array([0, 1, 2, 3, 4, 5]));
check("a bad docx -> failed, not a crash", badDocx.status === "failed", badDocx);
check("the reason names mammoth", /mammoth/.test(badDocx.reason ?? ""), badDocx.reason);

// SheetJS sniffs formats and will read loose bytes as delimited text rather
// than refuse them, so junk named .xlsx comes back "ready" with the junk in
// it. That is SheetJS's call and not worth fighting: the contract this module
// owes its caller is that it returns a verdict instead of throwing.
const badXlsx = await extractText("Broken.xlsx", new TextEncoder().encode("nope"));
check("junk named .xlsx returns a verdict rather than throwing", typeof badXlsx.status === "string", badXlsx.status);
const truncatedZip = await extractText(
  "Truncated.xlsx",
  new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00, 0x00]),
);
check("a truncated workbook does not crash either", truncatedZip.status !== "ready", truncatedZip.status);

console.log("\n=== the extension decides, case and all ===");
const upper = await extractText("REPORT.PDF", await makePdf(1, body));
check("an upper-case extension still parses", upper.status === "ready", upper.status);

console.log("\n" + "=".repeat(60));
console.log(`${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  - ${f}`);
console.log("=".repeat(60));
process.exit(failures.length > 0 ? 1 : 0);

/**
 * Drive-to-Drive submittal packages - known-answer tests.
 *
 * Zarina: "instead of opening the submittal cover, it will go through drive
 * and merged the report without uploading and saving. I'll just give the
 * drive link. Create subfolder to organize by month."
 *
 * The two pure pieces are the link parser and the month name, and both have a
 * way of being wrong that costs real work: a folder link read as a file id
 * sends the merge at a folder, and a month taken from today instead of the
 * submittal quietly files November's package under December. The merge itself
 * is exercised for real against pdf-lib.
 *
 * Run: npx tsx scripts/deliverables/run-drive-merge-tests.ts
 */
import { PDFDocument } from "pdf-lib";

import { fileIdFromLink, folderIdFromLink, isDrivePdfSource, pdfSourceLink } from "../../src/lib/drive-links";
import { buildPackage, fillCover, monthFolderName, packageFileName } from "../../src/lib/submittal-package";

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, got?: unknown) {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failures.push(name); console.log(`  FAIL  ${name}${got === undefined ? "" : `  got ${JSON.stringify(got)}`}`); }
}
const eq = (name: string, a: unknown, b: unknown) => check(name, JSON.stringify(a) === JSON.stringify(b), a);

const ID = "1AbC_dEfGhIjKlMnOpQrStUvWxYz012345";

console.log("\n=== a Drive file link gives its id ===");
eq("the /file/d/ link people copy", fileIdFromLink(`https://drive.google.com/file/d/${ID}/view?usp=drive_link`), ID);
eq("without the view suffix", fileIdFromLink(`https://drive.google.com/file/d/${ID}`), ID);
eq("the open?id= form", fileIdFromLink(`https://drive.google.com/open?id=${ID}`), ID);
eq("the uc?export form", fileIdFromLink(`https://drive.google.com/uc?export=download&id=${ID}`), ID);
eq("a bare id", fileIdFromLink(ID), ID);
eq("whitespace is trimmed", fileIdFromLink(`  https://drive.google.com/file/d/${ID}/view  `), ID);

console.log("\n=== a folder link is never read as a file ===");
check("a /folders/ link gives null", fileIdFromLink(`https://drive.google.com/drive/folders/${ID}`) === null);
check("...and folderIdFromLink still takes it", folderIdFromLink(`https://drive.google.com/drive/folders/${ID}`) === ID);

console.log("\n=== the link box takes a folder too ===");
// Zarina: "can I paste folder path instead?" A folder is a valid source; the
// merge looks inside it for the row's own Exhibit S name.
check("a folder link is a usable source", isDrivePdfSource(`https://drive.google.com/drive/folders/${ID}`));
check("a file link is still a usable source", isDrivePdfSource(`https://drive.google.com/file/d/${ID}/view`));
check("...but a folder is never mistaken for the file", fileIdFromLink(`https://drive.google.com/drive/folders/${ID}`) === null);
check("a bare id counts", isDrivePdfSource(ID));
for (const bad of ["", "   ", null, undefined, "not a link", "SUS-0002"]) {
  check(`${JSON.stringify(bad)} is not a source`, !isDrivePdfSource(bad as string));
}

console.log("\n=== nothing useful gives nothing ===");
for (const bad of ["", "   ", null, undefined, "not a link", "https://example.com/report.pdf", "SUS-0002"]) {
  check(`${JSON.stringify(bad)} gives null`, fileIdFromLink(bad as string) === null);
}

console.log("\n=== the link is found wherever it was pasted ===");
// The Link box on the grid writes to the DELIVERABLE. Reading only the
// revision made a link Zarina could see on screen read as "no link".
const DL = `https://drive.google.com/file/d/${ID}/view`;
eq("pasted on the deliverable", pdfSourceLink(null, DL), DL);
eq("set on the revision", pdfSourceLink(DL, null), DL);
eq("the revision wins when both are set", pdfSourceLink(DL, "https://drive.google.com/file/d/other/view"), DL);
eq("neither gives empty", pdfSourceLink(null, null), "");
eq("blank revision falls through to the deliverable", pdfSourceLink("   ", DL), DL);
eq("whitespace both ways gives empty", pdfSourceLink("  ", "  "), "");
check("and a deliverable-only link makes the row mergeable", isDrivePdfSource(pdfSourceLink(null, DL)));

console.log("\n=== the month folder comes from the submittal, not from today ===");
eq("a December submittal", monthFolderName("2026-12-02"), "2026-12");
eq("a November submittal stays in November", monthFolderName("2026-11-24"), "2026-11");
eq("a full timestamp", monthFolderName("2026-01-05T13:22:00Z"), "2026-01");
eq("January is 01, so Drive sorts it first", monthFolderName("2027-01-31"), "2027-01");
check("every month round-trips", Array.from({ length: 12 }, (_, i) => {
  const mm = String(i + 1).padStart(2, "0");
  return monthFolderName(`2026-${mm}-15`) === `2026-${mm}`;
}).every(Boolean));

console.log("\n=== an unreadable date files in the parent rather than inventing a month ===");
for (const bad of [null, undefined, "", "not a date", "2026-13-01", "2026-00-09", "26-12-02"]) {
  check(`${JSON.stringify(bad)} gives null`, monthFolderName(bad as string) === null);
}

async function main() {
  console.log("\n=== the package really is cover + documents, in order ===");
  async function pdfOf(pages: number): Promise<Uint8Array> {
    const d = await PDFDocument.create();
    for (let i = 0; i < pages; i++) d.addPage([612, 792]);
    return d.save();
  }
  const cover = {
    project: "Sussex CSG 1", date: "12/02/2026", submittalNo: "SUS - 0002",
    to: "Dimension Energy", from: "American Helios", subject: "Weekly Progress Report",
    cc: "", transmittedFor: "record" as const, items: ["Sussex_Weekly Progress Report_v2026-12-01"],
    notes: "", requestedResponseDate: "",
  };
  const one = await pdfOf(3);
  const merged = await buildPackage(cover, [one]);
  const out = await PDFDocument.load(merged);
  const coverPages = (await fillCover(cover)).getPageCount();
  check(`cover (${coverPages}) + 3 report pages = ${out.getPageCount()}`, out.getPageCount() === coverPages + 3, out.getPageCount());
  eq("the title names the submittal", out.getTitle(), "Submittal SUS - 0002 - Weekly Progress Report");

  const two = await buildPackage(cover, [await pdfOf(2), await pdfOf(5)]);
  check("two documents both land", (await PDFDocument.load(two)).getPageCount() === coverPages + 7);
  check("no documents still gives the cover", (await PDFDocument.load(await buildPackage(cover, []))).getPageCount() === coverPages);

  console.log("\n=== the file name is safe for Drive ===");
  eq("ordinary name", packageFileName("SUS - 0002", "Sussex_Weekly Progress Report_v2026-12-01"),
     "SUS - 0002_Sussex_Weekly Progress Report_v2026-12-01.pdf");
  check("slashes and colons are stripped",
    !/[\\/:*?"<>|]/.test(packageFileName("SUS/0002", 'a:b*c?d"e<f>g|h')));

  console.log("\n" + "=".repeat(62));
  console.log(`${passed} passed, ${failures.length} failed`);
  for (const f of failures) console.log(`  - ${f}`);
  console.log("=".repeat(62));
  process.exit(failures.length > 0 ? 1 : 0);

}

void main();

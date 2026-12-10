/**
 * The Drive allow-list and the type it picks - known-answer tests.
 *
 * Zarina: "If drafts or superseded revisions get in, the AI Q&A will answer
 * from the wrong version. Only approved final documents belong there."
 *
 * That makes this the sharp end of the whole sync. A wrong type is a document
 * filed in the wrong drawer and someone notices. A draft that slips through
 * the skip list is a confident answer quoted out of a superseded drawing, and
 * nobody notices until it is in a letter to Dimension. So the skip tests are
 * the ones that matter most here, and they are deliberately paranoid.
 *
 * Run: npx tsx scripts/documents/run-drive-sync-tests.ts
 */
import {
  SUSSEX_PROJECT_ID,
  classify,
  driveFileChanged,
  matchRule,
  shouldEnterFolder,
  skipReason,
  syncProjectById,
} from "../../src/lib/drive-sync-config";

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

const cfg = syncProjectById(SUSSEX_PROJECT_ID);
if (!cfg) {
  console.error("Sussex is not in DRIVE_SYNC_PROJECTS");
  process.exit(1);
}

/** The category a file in this folder would be filed as, or the refusal. */
const cat = (folder: string, file = "Document.pdf") => {
  const r = classify(cfg, folder, file);
  return r.ok ? r.value.category : `NO: ${r.reason}`;
};

console.log("\n=== every allow-listed folder lands on its type ===");
check("1 Eng -> drawing", cat("11_Exhibit_S_DE_Deliverables/1 Eng") === "drawing", cat("11_Exhibit_S_DE_Deliverables/1 Eng"));
check("1.2 Vendor Shop Dwgs -> submittal", cat("11_Exhibit_S_DE_Deliverables/1.2 Vendor Shop Dwgs") === "submittal");
check("Exhibit S, anything else -> exhibit", cat("11_Exhibit_S_DE_Deliverables/3 Permits") === "exhibit");
check("Exhibit S root -> exhibit", cat("11_Exhibit_S_DE_Deliverables") === "exhibit");
check("IFC -> drawing", cat("03_Engineering/Drawings/IFC") === "drawing");
check("Stamped_Sealed_Sets -> drawing", cat("03_Engineering/Stamped_Sealed_Sets") === "drawing");
check("RFIs -> rfi", cat("03_Engineering/RFIs") === "rfi");
check("Approved datasheets -> submittal", cat("04_Procurement/Vendor_Submittals_Datasheets/Approved") === "submittal");
check("Executed Agreements -> prime_contract", cat("01_Contracts/EPC_Agreement/4. Executed Agreements") === "prime_contract");
check("Invoices_Owner -> invoice", cat("09_Financials/Invoices_Owner") === "invoice");
check("Invoices_Vendor_Sub -> invoice", cat("09_Financials/Invoices_Vendor_Sub") === "invoice");

console.log("\n=== the longest prefix wins, not the first rule written ===");
check(
  "a drawing deep under 1 Eng is still a drawing",
  cat("11_Exhibit_S_DE_Deliverables/1 Eng/Civil/Sheets") === "drawing",
);
check(
  "the Exhibit S rule does not swallow its own subfolders",
  matchRule(cfg, "11_Exhibit_S_DE_Deliverables/1.2 Vendor Shop Dwgs")?.prefix ===
    "11_Exhibit_S_DE_Deliverables/1.2 Vendor Shop Dwgs",
);

console.log("\n=== 2.5 Ins & Bonds is two types in one folder ===");
const ins = "11_Exhibit_S_DE_Deliverables/2.5 Ins & Bonds";
check("a certificate -> coi", cat(ins, "Sunstall COI 2026.pdf") === "coi", cat(ins, "Sunstall COI 2026.pdf"));
check("a plain insurance file -> coi", cat(ins, "Insurance Certificate.pdf") === "coi");
check("a payment bond -> bond", cat(ins, "Payment Bond - Sussex.pdf") === "bond", cat(ins, "Payment Bond - Sussex.pdf"));
check("a decommissioning bond -> bond", cat(ins, "Decommissioning Bond executed.pdf") === "bond");
check(
  "a word with bond inside it is not a bond",
  cat(ins, "Bondurant Insurance Cert.pdf") === "coi",
  cat(ins, "Bondurant Insurance Cert.pdf"),
);

console.log("\n=== Executed Agreements: contract, amendment, exhibit ===");
const exec = "01_Contracts/EPC_Agreement/4. Executed Agreements";
check("the EPC agreement -> prime_contract", cat(exec, "EPC Agreement executed.pdf") === "prime_contract");
check("Amendment No. 1 -> amendment", cat(exec, "Amendment No. 1.pdf") === "amendment");
check("a change order -> amendment", cat(exec, "Change Order 3 signed.pdf") === "amendment", cat(exec, "Change Order 3 signed.pdf"));
check("CO-02 -> amendment", cat(exec, "CO-02 executed.pdf") === "amendment", cat(exec, "CO-02 executed.pdf"));
check("Exhibit S itself -> exhibit", cat(exec, "Exhibit S - Deliverables.pdf") === "exhibit");

console.log("\n=== a sub's folder is its whole compliance file ===");
const sub = "01_Contracts/Subcontractor_Files/Pyramid";
check("the subcontract -> subcontract", cat(sub, "Pyramid Subcontract executed.pdf") === "subcontract");
check("a W-9 -> w9", cat(sub, "Pyramid W-9.pdf") === "w9", cat(sub, "Pyramid W-9.pdf"));
check("a W-8BEN-E -> w9", cat(sub, "W-8BEN-E Form.pdf") === "w9", cat(sub, "W-8BEN-E Form.pdf"));
check("a COI -> coi", cat(sub, "Pyramid COI.pdf") === "coi");
check("a lien waiver -> lien_waiver", cat(sub, "Conditional Lien Waiver Nov.pdf") === "lien_waiver");
check("a bond -> bond", cat(sub, "Performance Bond.pdf") === "bond");

const subClassified = classify(cfg, sub, "Pyramid Subcontract executed.pdf");
check(
  "the sub's name comes off the folder",
  subClassified.ok && subClassified.value.subcontractorName === "Pyramid",
  subClassified.ok ? subClassified.value.subcontractorName : subClassified.reason,
);
const deepSub = classify(cfg, `${sub}/Insurance/2026`, "COI.pdf");
check(
  "...from the first segment, however deep the file sits",
  deepSub.ok && deepSub.value.subcontractorName === "Pyramid",
  deepSub.ok ? deepSub.value.subcontractorName : deepSub.reason,
);
check(
  "a file loose in Subcontractor_Files belongs to nobody and is refused",
  !classify(cfg, "01_Contracts/Subcontractor_Files", "Some COI.pdf").ok,
);

console.log("\n=== owner invoices are flagged as owner invoices ===");
const ownerInv = classify(cfg, "09_Financials/Invoices_Owner", "AFP 12.pdf");
const subInv = classify(cfg, "09_Financials/Invoices_Vendor_Sub", "Pyramid Inv 7.pdf");
check("Invoices_Owner sets owner_invoice", ownerInv.ok && ownerInv.value.ownerInvoice === true);
check("Invoices_Vendor_Sub does not", subInv.ok && subInv.value.ownerInvoice === false);

console.log("\n=== nothing final-looking gets in from a not-final folder ===");
const mustSkip = [
  "11_Exhibit_S_DE_Deliverables/1 Eng/_Archive",
  "11_Exhibit_S_DE_Deliverables/1 Eng/_Redlines",
  "03_Engineering/Drawings/IFC/Superseded",
  "03_Engineering/Drawings/IFC/Archive",
  "03_Engineering/Stamped_Sealed_Sets/Drafts",
  "04_Procurement/Vendor_Submittals_Datasheets/Approved/For DE Review",
  "04_Procurement/Vendor_Submittals_Datasheets/Approved/For Approval",
  "04_Procurement/Vendor_Submittals_Datasheets/Approved/For Contractor Review",
  "01_Contracts/Subcontractor_Files/Pyramid/Drafts",
  "11_Exhibit_S_DE_Deliverables/_Upload_Temp",
  "11_Exhibit_S_DE_Deliverables/_Upload_Temp_2026_11_30",
  "09_Financials/Invoices_Owner/_Archive/2025",
];
for (const p of mustSkip) {
  check(`skipped: ${p}`, skipReason(cfg, p) !== null && !classify(cfg, p, "Final.pdf").ok);
}
check(
  "a skip folder prunes the walk, so its subtree is never even listed",
  !shouldEnterFolder(cfg, "03_Engineering/Drawings/IFC/Superseded"),
);
check(
  "...and that holds however deep the skip folder sits",
  !shouldEnterFolder(cfg, "03_Engineering/Drawings/IFC/Superseded/2026/Civil"),
);
check("the DE data room is left alone", skipReason(cfg, "04_Procurement/RFPs") !== null);
check("...including everything under it", skipReason(cfg, "04_Procurement/RFPs/Civil/Bids") !== null);

console.log("\n=== skipping is by folder name, and does not over-reach ===");
check("Approved is not For Approval", skipReason(cfg, "04_Procurement/Vendor_Submittals_Datasheets/Approved") === null);
check("Drawings is not Drafts", skipReason(cfg, "03_Engineering/Drawings") === null);
check("Stamped_Sealed_Sets survives", skipReason(cfg, "03_Engineering/Stamped_Sealed_Sets") === null);
check(
  "a file named like a draft in a final folder still syncs - we file by folder, not by name",
  cat("03_Engineering/Drawings/IFC", "DRAFT markup notes.pdf") === "drawing",
);

console.log("\n=== anything nobody wrote a rule for is not synced ===");
for (const p of [
  "",
  "02_Permits",
  "05_Safety",
  "10_Photos",
  "03_Engineering",
  "03_Engineering/Drawings",
  "01_Contracts",
  "01_Contracts/EPC_Agreement",
  "01_Contracts/EPC_Agreement/1. Drafts",
  "09_Financials",
  "04_Procurement",
  "04_Procurement/Vendor_Submittals_Datasheets",
  "12_Some_New_Folder_Added_Next_Month",
]) {
  check(`not on the allow-list: "${p}"`, !classify(cfg, p, "Thing.pdf").ok);
}

console.log("\n=== the walk goes down to the rules and no further ===");
for (const p of [
  "01_Contracts",
  "01_Contracts/EPC_Agreement",
  "01_Contracts/EPC_Agreement/4. Executed Agreements",
  "03_Engineering",
  "03_Engineering/Drawings",
  "03_Engineering/Drawings/IFC",
  "04_Procurement",
  "04_Procurement/Vendor_Submittals_Datasheets",
  "09_Financials",
  "11_Exhibit_S_DE_Deliverables",
  "11_Exhibit_S_DE_Deliverables/1 Eng/Civil",
]) {
  check(`entered: ${p}`, shouldEnterFolder(cfg, p));
}
for (const p of ["02_Permits", "05_Safety", "10_Photos", "04_Procurement/RFPs", "06_QAQC"]) {
  check(`not entered: ${p}`, !shouldEnterFolder(cfg, p));
}

console.log("\n=== the Exhibit S mirror is the only subtree that may touch a deliverable link ===");
const exhibitOf = (folder: string) => {
  const r = classify(cfg, folder, "F.pdf");
  return r.ok ? r.value.exhibitS : null;
};
check("Exhibit S mirror: yes", exhibitOf("11_Exhibit_S_DE_Deliverables/1 Eng") === true);
check("Exhibit S Ins & Bonds: yes", exhibitOf("11_Exhibit_S_DE_Deliverables/2.5 Ins & Bonds") === true);
check("IFC drawings: no", exhibitOf("03_Engineering/Drawings/IFC") === false);
check("Approved datasheets: no", exhibitOf("04_Procurement/Vendor_Submittals_Datasheets/Approved") === false);
check("owner invoices: no", exhibitOf("09_Financials/Invoices_Owner") === false);

console.log("\n=== every rule is reachable, and every prefix is spelled consistently ===");
for (const rule of cfg.rules) {
  check(`rule "${rule.prefix}" is reachable by the walk`, shouldEnterFolder(cfg, rule.prefix));
  check(
    `rule "${rule.prefix}" has no leading or trailing slash`,
    !rule.prefix.startsWith("/") && !rule.prefix.endsWith("/"),
  );
  check(
    `rule "${rule.prefix}" is not itself skipped`,
    skipReason(cfg, rule.prefix) === null,
  );
}

console.log("\n=== a file counts as changed only when it really has ===");
const chg = (a: [string | null, string | null], b: [string | null, string | null]) =>
  driveFileChanged({ md5: a[0], modifiedAt: a[1] }, { md5: b[0], modifiedAt: b[1] });

check("same hash -> unchanged", !chg(["abc", "2026-12-01T10:00:00.000Z"], ["abc", "2026-11-01T10:00:00.000Z"]));
check("different hash -> changed", chg(["abc", null], ["def", null]));
check(
  "a re-save that did not touch the bytes is not a change",
  !chg(["abc", "2026-12-09T08:00:00.000Z"], ["abc", "2026-11-02T08:00:00.000Z"]),
);
check("no hash either side, same instant -> unchanged", !chg([null, "2026-12-01T10:00:00.000Z"], [null, "2026-12-01T10:00:00.000Z"]));
check("no hash either side, later instant -> changed", chg([null, "2026-12-02T10:00:00.000Z"], [null, "2026-12-01T10:00:00.000Z"]));
// The one that would have superseded every hashless file every single night:
// Drive says Z, Postgres says +00:00, and the strings differ while the
// instants do not.
check(
  "Drive's Z and Postgres's +00:00 are the same instant",
  !chg([null, "2026-12-01T10:00:00.000Z"], [null, "2026-12-01 10:00:00+00"]),
);
check(
  "...and with fractional seconds spelled differently",
  !chg([null, "2026-12-01T10:00:00.000Z"], [null, "2026-12-01T10:00:00+00:00"]),
);
check("nothing known either side -> leave the row alone", !chg([null, null], [null, null]));
check("hash on one side only falls back to the time", chg(["abc", "2026-12-02T10:00:00Z"], [null, "2026-12-01T10:00:00Z"]));

console.log("\n" + "=".repeat(60));
console.log(`${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  - ${f}`);
console.log("=".repeat(60));
process.exit(failures.length > 0 ? 1 : 0);

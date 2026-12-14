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
  docStatus,
  driveFileChanged,
  nameCategory,
  parseVersion,
  versionGroups,
  matchRule,
  shouldEnterFolder,
  siblingLosers,
  signatureRank,
  signatureStem,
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
// Changed 2026-12-14. This used to assert the opposite ("we file by folder,
// not by name"), and the first Sussex dry run showed why that was not enough:
// drafts and redlines sit beside the signed copies. The type still comes from
// the folder; the name can now only refuse a file, never re-type it.
check(
  "a file named like a draft in a final folder is refused by its name",
  cat("03_Engineering/Drawings/IFC", "DRAFT markup notes.pdf").startsWith("NO: name:"),
  cat("03_Engineering/Drawings/IFC", "DRAFT markup notes.pdf"),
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

// --- file names, from the 2026-12-14 Sussex dry run ---------------------------
//
// The folder skip list let all of these through, because on Sussex the draft
// sits in the same folder as the signed copy.

console.log("\n=== working copies are refused by name ===");
const SUB = "01_Contracts/Subcontractor_Files/Exactus";
const refused = (folder: string, file: string) => !classify(cfg, folder, file).ok;
const kept = (folder: string, file: string) => classify(cfg, folder, file).ok;
const SCS = "01_Contracts/Subcontractor_Files/SCS";
const PPE = "01_Contracts/Subcontractor_Files/Pure Power";
check("DRAFT with underscores", refused(SCS, "Sussex_Subcontract_SCS_DRAFT_2026-12-07.pdf"));
check("DRAFT ...AMH-Review", refused(SCS, "Sussex_Subcontract_SCS_DRAFT_2026-12-07_AMH-Review.pdf"));
check("IBT Redline", refused(PPE, "Professional_Services_Agreement_IBT_Redline_2026-08-11.pdf"));
check("Counter-Redline", refused(PPE, "Agreement_JV_20260625_IBT_Counter-Redline.pdf"));
check("Legal_Markup", refused(SUB, "IBT-Exactus_PSA_IBT-Legal_Markup_2026-08-05.pdf"));
check("CLEAN Copy", refused(PPE, "Professional_Services_Agreement_CLEAN Copy (PPE 8.25.2026).pdf"));
check("- Copy", refused("09_Financials/Invoices_Owner", "Pay Application #03 - Copy.pdf"));
check("Copy of", refused("09_Financials/Invoices_Owner", "Copy of Pay Application #03.pdf"));
// Since 2026-12-14 a partially executed copy uploads as PX and is superseded
// by the FX copy when there is one, rather than being refused.
check("Partially Executed is kept (status PX)", kept(SUB, "IBT-Exactus_PSA_2026-08-12 -Partially Executed.pdf"));
check("Invoice Template BLANK", refused("09_Financials/Invoices_Owner", "Invoice Template  BLANK.docx"));
check("TEMPLATE in Exhibit S", refused("11_Exhibit_S_DE_Deliverables", "List of Deliverables_TEMPLATE v2026-05-20.pdf"));
check("Word subcontract", refused(SUB, "Professional Services Agreement JV 20260625 (1).docx"));
check("Word prime contract", refused("01_Contracts/EPC_Agreement/4. Executed Agreements", "EPCA FINAL.docx"));

console.log("\n=== final documents are not caught by mistake ===");
check("Fully Executed PDF", kept(SUB, "Exactus PSA - 2026 08 14 - Fully Executed.pdf"));
check("Signed PDF", kept(SUB, "AHC Constructors LLC - Sussex CSG - Aug 2026 - Signed.pdf"));
check("COI", kept(SUB, "26-27 - COI - Exactus Energy Inc - COI.pdf"));
check("W-8BEN-E", kept(SUB, "Exactus W-8BEN-E (2026).pdf"));
check("owner pay app", kept("09_Financials/Invoices_Owner", "Pay Application #03 20261030.pdf"));
check("a Word drawing note is not a contract", kept("03_Engineering/RFIs", "RFI-012 Response.docx"));
check("'copyright' is not a copy", kept("03_Engineering/Drawings/IFC", "Sheet E-101 copyright notice.pdf"));
check("'Redwood' is not a redline", kept("03_Engineering/Drawings/IFC", "Redwood Rd crossing.pdf"));
check("'designed' is not signed (rank)", signatureRank("Racking designed layout.pdf") === 0);
check("'draftsman' is not a draft", kept("03_Engineering/Drawings/IFC", "Draftsman notes sheet 4.pdf"));
check("'Blanket PO' is not blank", kept("09_Financials/Invoices_Vendor_Sub/PPE", "Blanket PO 4411.pdf"));

console.log("\n=== siblings: signature stage and duplicates ===");
check("signatureRank partial < signed < fully", signatureRank("a - Partially Executed.pdf") === 1 && signatureRank("a - Signed.pdf") === 2 && signatureRank("a - Fully Executed.pdf") === 3);
check(
  "signatureStem ignores the stage",
  signatureStem("IBT-Exactus_PSA_2026-08-12 -Partially Executed.pdf") === signatureStem("IBT-Exactus_PSA_2026-08-12.pdf"),
);
const f = (key: string, folder: string, fileName: string, md5: string | null = null) => ({ key, folder, fileName, md5 });
{
  // Signature stages are no longer settled by skipping: siblingLosers only
  // removes byte-identical duplicates. versionGroups orders the stages.
  const all = [
    f("u", SUB, "AHC Constructors LLC - Sussex CSG - Aug 2026.pdf"),
    f("s", SUB, "AHC Constructors LLC - Sussex CSG - Aug 2026 - Signed.pdf"),
  ];
  check("signature stages are not skipped any more", siblingLosers(all, new Set(["u", "s"])).size === 0);
}
{
  const all = [
    f("a", "x", "Contract.pdf"),
    f("b", "y", "Contract.pdf"),
  ];
  check("same name in two folders, no signature words, different bytes: both kept", siblingLosers(all, new Set(["a", "b"])).size === 0);
}
{
  const ATI = "01_Contracts/Subcontractor_Files/ATI";
  const all = [
    f("deep", `${ATI}/ATI Data Library`, "Layout_3-17-26.pdf", "m1"),
    f("mid", `${ATI}/20260908`, "Layout_3-17-26.pdf", "m1"),
    f("top", ATI, "Module datasheet.pdf", "m2"),
    f("top2", `${ATI}/20260908`, "Module datasheet.pdf", "m2"),
  ];
  const l = siblingLosers(all, new Set(["deep", "mid", "top", "top2"]));
  check("identical bytes: shallowest folder keeps it", !l.has("top") && l.has("top2"), Array.from(l));
  check("identical bytes, same depth: alphabetical folder keeps it", !l.has("mid") && l.has("deep"), Array.from(l));
}
{
  const all = [f("a", "x", "One.pdf", "m"), f("b", "y", "Two.pdf", "m")];
  const l = siblingLosers(all, new Set(["b"]), new Set(["a", "b"]));
  check("an already-synced copy (not a candidate) still wins the duplicate", l.has("b") && !l.has("a"), Array.from(l));
}
{
  const all = [f("copy", "x", "Layout - Copy.pdf", "m"), f("real", "x/y", "Layout.pdf", "m")];
  const l = siblingLosers(all, new Set(["real"]), new Set(["real"]));
  check("a copy refused by name cannot knock out the real one", !l.has("real"), Array.from(l));
}

console.log("\n=== category by file name (2026-12-14) ===");
const catOf = (folder: string, file: string) => {
  const v = classify(cfg, folder, file);
  return v.ok ? v.value.category : null;
};
const EPC = "01_Contracts/EPC_Agreement/4. Executed Agreements";
const APPROVED = "04_Procurement/Vendor_Submittals_Datasheets/Approved";
check("conditional waiver in the EPC folder is a Lien Waiver", catOf(EPC, "Exhibit F-1 - Conditional Waiver.pdf") === "lien_waiver");
check("datasheet in Approved is a Spec", catOf(APPROVED, "SMA Sunny Central Datasheet.pdf") === "spec");
check("O&M guide is a Spec", catOf(APPROVED, "Inverter O&M Manual.pdf") === "spec");
check("installation guide is a Spec", catOf(APPROVED, "Tracker Installation Guide Rev 20260801.pdf") === "spec");
check("vendor layout is a Drawing", catOf(APPROVED, "ATI Layout_3-17-26.pdf") === "drawing");
check("planar is a Drawing", catOf(APPROVED, "Tracker Planar Set.pdf") === "drawing");
check("quote is Other", catOf(SUB, "Ampacity Quote 11-16-26.pdf") === "other");
check("proposal is Other", catOf(SUB, "SCS Civil Proposal.pdf") === "other");
check("change order is an Amendment", catOf(SUB, "Change Order 01 - Fully Executed.pdf") === "amendment");
check("'Specialty' is not a spec sheet", nameCategory("Specialty Contractors List.pdf") === null);
check("plain contract keeps its folder type", catOf(SUB, "Exactus PSA - 2026 08 14 - Fully Executed.pdf") === "subcontract");

console.log("\n=== status ===");
const st = (folder: string, file: string) => docStatus(folder, file).status;
check("Fully Executed is FX", st(SUB, "Exactus PSA - Fully Executed.pdf") === "FX");
check("FX is FX", st(EPC, "Dimension - IBT AHC Sussex Series - EPCA FINAL (FX).pdf") === "FX");
check("Partially Executed is PX, not FX", st(SUB, "PSA -Partially Executed.pdf") === "PX");
check("PX is PX", st(SUB, "PSA (PX).pdf") === "PX");
check("Signed is Signed, flagged for review", st(SUB, "PSA - Signed.pdf") === "Signed" && docStatus(SUB, "PSA - Signed.pdf").review);
check("Stamped_Sealed_Sets folder is Stamped", st("03_Engineering/Stamped_Sealed_Sets", "Civil Set.pdf") === "Stamped");
check("'Sealed' in the name is Stamped", st("03_Engineering/Drawings/IFC", "E-101 Sealed.pdf") === "Stamped");
check("IFC folder is IFC", st("03_Engineering/Drawings/IFC", "E-101.pdf") === "IFC");
check("Draft is Draft", st(SUB, "PSA_DRAFT_2026.pdf") === "Draft");
check("anything else is Final", st("09_Financials/Invoices_Owner", "Pay Application #03 20261030.pdf") === "Final");

console.log("\n=== version ===");
check("Rev date", parseVersion("Pay Application #01 Rev 20260715.pdf", null).date === "2026-07-15" && parseVersion("Pay Application #01 Rev 20260715.pdf", null).source === "rev");
check("date in the name", parseVersion("Pay Application #01 20260626.pdf", null).date === "2026-06-26");
check("M-D-YYYY in the name", parseVersion("PSA 8.27.2026 - Fully Executed.pdf", null).date === "2026-08-27");
check("no date: Drive's modified date", parseVersion("Contract.pdf", "2026-11-02T15:04:05Z").date === "2026-11-02");
check("an impossible date is not a date", parseVersion("Sheet 20261399.pdf", null).source !== "name");

console.log("\n=== versions of one document ===");
const m = (key: string, fileName: string, extra: Partial<{ folder: string | null; category: string }> = {}) => {
  const v = parseVersion(fileName, null);
  return { key, fileName, category: extra.category ?? "invoice", folder: extra.folder === undefined ? "f" : extra.folder,
    status: docStatus("", fileName).status, versionDate: v.date };
};
{
  const g = versionGroups([
    m("orig", "Pay Application #01 20260626.pdf"),
    m("rev", "Pay Application #01 Rev 20260715.pdf"),
  ]);
  check("Rev and its original are one document, Rev current", g.length === 1 && g[0][0].key === "rev", g.map((x) => x.map((y) => y.key)));
}
{
  const g = versionGroups([m("jan", "Invoice 20260131.pdf"), m("feb", "Invoice 20260228.pdf")]);
  check("two monthly invoices, neither revised, stay two documents", g.length === 2);
}
{
  const g = versionGroups([
    m("px", "PSA 2026-08-12 -Partially Executed.pdf", { category: "subcontract" }),
    m("fx", "PSA 2026-08-12 - Fully Executed.pdf", { category: "subcontract" }),
  ]);
  check("FX beats PX of the same document", g.length === 1 && g[0][0].key === "fx", g.map((x) => x.map((y) => y.key)));
}
{
  const g = versionGroups([
    m("a", "Datasheet.pdf", { folder: "ATI", category: "spec" }),
    m("b", "Datasheet.pdf", { folder: "GridPower", category: "spec" }),
  ]);
  check("same name in two vendor folders is two documents", g.length === 2);
}
{
  const g = versionGroups([
    m("app", "Pay Application #01 20260626.pdf", { folder: null }),
    m("new", "Pay Application #01 Rev 20260715.pdf", { folder: "09_Financials/Invoices_Owner" }),
  ]);
  check("a hand-uploaded original is found from any folder", g.length === 1 && g[0][0].key === "new");
}

console.log("\n" + "=".repeat(60));
console.log(`${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  - ${f}`);
console.log("=".repeat(60));
process.exit(failures.length > 0 ? 1 : 0);

// Which Drive folders feed the Documents page, and what type each one implies.
//
// Zarina: "The Documents page files by type, not by revision. If drafts or
// superseded revisions get in, the AI Q&A will answer from the wrong version.
// Only approved final documents belong there."
//
// So this is an allow-list, not a filter. A folder nobody has written a rule
// for is not synced, which means a new folder appearing in Drive next month
// cannot quietly start feeding the app. The cost is that adding a folder is a
// code change; the benefit is that nothing arrives unreviewed.
//
// Pure data and pure functions, no network and no Node built-ins, so the
// sync, a test and (later) the Documents page can all read the same rules
// rather than keeping three copies that drift.

import type { DocumentCategory } from "@/app/(app)/projects/[id]/documents-constants";

export type DriveSyncRule = {
  /**
   * Folder path relative to the project root, forward slashes, no trailing
   * slash. Matches that folder and everything under it.
   *
   * The longest matching prefix wins, so "11_Exhibit_S_DE_Deliverables/1 Eng"
   * beats "11_Exhibit_S_DE_Deliverables" without either needing to know the
   * other exists.
   */
  prefix: string;
  category: DocumentCategory;
  /** An owner invoice, which the billing views read separately. */
  ownerInvoice?: boolean;
  /**
   * The folder directly below the prefix names a subcontractor, so
   * "01_Contracts/Subcontractor_Files/Pyramid/..." files against Pyramid.
   * Without this the compliance panel stays blank however many COIs land.
   */
  subFromSegment?: boolean;
  /**
   * This subtree mirrors Exhibit S, so a file whose name matches a
   * deliverable exactly may fill that row's empty Drive link. Never its
   * status: "Accepted and other statuses stay manual."
   */
  exhibitS?: boolean;
  /**
   * A second look at the file name, for a folder that holds two types.
   * Returning null keeps the rule's own category.
   */
  refine?: (fileName: string) => DocumentCategory | null;
};

export type DriveSyncProject = {
  projectId: string;
  label: string;
  /** The project's root folder in the shared drive. */
  rootFolderId: string;
  sharedDriveId?: string;
  rules: DriveSyncRule[];
  /**
   * A path segment that means "not final". Matched case-insensitively, and on
   * a prefix, so "_Upload_Temp" also catches "_Upload_Temp_2026_11".
   */
  skipSegments: string[];
  /** A whole subtree to leave alone, even though a rule would otherwise reach it. */
  skipPrefixes: string[];
};

/** "Not final" by folder name. The same everywhere, so it lives once. */
export const DEFAULT_SKIP_SEGMENTS = [
  "_Archive",
  "_Redlines",
  "Archive",
  "Drafts",
  "_Upload_Temp",
  "For Approval",
  "For Contractor Review",
  "For DE Review",
  "Superseded",
];

/**
 * The standard AHC / Dimension folder tree.
 *
 * Sussex and Sweet Springs are laid out the same way, so a second project is
 * a root folder id rather than a second rule set.
 */
export function ahcProjectRules(): DriveSyncRule[] {
  return [
    // Exhibit S deliverables, mirrored. Everything here is an exhibit unless
    // a more specific folder below says otherwise.
    {
      prefix: "11_Exhibit_S_DE_Deliverables",
      category: "exhibit",
      exhibitS: true,
    },
    {
      prefix: "11_Exhibit_S_DE_Deliverables/1 Eng",
      category: "drawing",
      exhibitS: true,
    },
    {
      prefix: "11_Exhibit_S_DE_Deliverables/1.2 Vendor Shop Dwgs",
      category: "submittal",
      exhibitS: true,
    },
    {
      // Insurance and bonds share a folder and are two different types: a COI
      // expires and a bond does not, and the compliance view tracks them
      // apart. The folder cannot tell them apart; the file name can.
      prefix: "11_Exhibit_S_DE_Deliverables/2.5 Ins & Bonds",
      category: "coi",
      exhibitS: true,
      refine: (name) => (/\bbonds?\b/i.test(name) ? "bond" : null),
    },

    // Engineering.
    { prefix: "03_Engineering/Drawings/IFC", category: "drawing" },
    { prefix: "03_Engineering/Stamped_Sealed_Sets", category: "drawing" },
    { prefix: "03_Engineering/RFIs", category: "rfi" },

    // Procurement. Only the Approved folder, never the datasheets still in
    // review beside it.
    {
      prefix: "04_Procurement/Vendor_Submittals_Datasheets/Approved",
      category: "submittal",
    },

    // Contracts.
    {
      prefix: "01_Contracts/EPC_Agreement/4. Executed Agreements",
      category: "prime_contract",
      refine: (name) => {
        if (/amendment|change\s*order|\bco\s*[-#]?\s*\d/i.test(name)) return "amendment";
        if (/exhibit/i.test(name)) return "exhibit";
        return null;
      },
    },
    {
      prefix: "01_Contracts/Subcontractor_Files",
      category: "subcontract",
      subFromSegment: true,
      refine: (name) => {
        // A sub's folder holds its whole compliance file, not only the
        // subcontract. Each of these has its own home on the compliance
        // panel, and filing them all as Subcontract hides every one of them.
        // W-8BEN-E is the form a foreign sub files, and it is the same
        // category: "W-8 is just the same for W-9 as they are a different
        // contractor." The suffix has to be spelled out - a plain \b after
        // the 8 does not survive "W-8BEN-E".
        if (/\bw-?9\b|\bw-?8(ben-?e?)?\b/i.test(name)) return "w9";
        if (/\bbonds?\b/i.test(name)) return "bond";
        if (/\blien\b|\bwaiver\b/i.test(name)) return "lien_waiver";
        if (/\bcoi\b|certificate\s+of\s+insurance|\binsurance\b/i.test(name)) return "coi";
        return null;
      },
    },

    // Financials.
    { prefix: "09_Financials/Invoices_Owner", category: "invoice", ownerInvoice: true },
    { prefix: "09_Financials/Invoices_Vendor_Sub", category: "invoice" },
  ];
}

export const SUSSEX_PROJECT_ID = "39154377-bd1a-48ea-acdc-5d9b568863c9";

export const DRIVE_SYNC_PROJECTS: DriveSyncProject[] = [
  {
    projectId: SUSSEX_PROJECT_ID,
    label: "Sussex CSG 1 LLC",
    rootFolderId: "1brWGbwQxYVAIUa5MHgNiHsMur3F8ZtQc",
    sharedDriveId: "0ACsHQwrwwtFmUk9PVA",
    rules: ahcProjectRules(),
    skipSegments: DEFAULT_SKIP_SEGMENTS,
    // The DE data room: the owner's own copy of what we sent them. Syncing it
    // would put a second copy of every RFP document in the app under a type
    // the folder cannot tell us.
    skipPrefixes: ["04_Procurement/RFPs"],
  },
];

export function syncProjectById(projectId: string): DriveSyncProject | null {
  return DRIVE_SYNC_PROJECTS.find((p) => p.projectId === projectId) ?? null;
}

// --- Path matching -----------------------------------------------------------

function segments(relPath: string): string[] {
  return relPath.split("/").filter(Boolean);
}

/** Whether `relPath` is `prefix` or sits under it. */
function underPrefix(relPath: string, prefix: string): boolean {
  return relPath === prefix || relPath.startsWith(`${prefix}/`);
}

/**
 * Why this path is skipped, or null if it is not.
 *
 * A reason rather than a boolean because the audit table prints it: "skipped"
 * with no cause is the kind of output that gets ignored until the day it was
 * hiding something.
 */
export function skipReason(cfg: DriveSyncProject, relPath: string): string | null {
  for (const prefix of cfg.skipPrefixes) {
    if (underPrefix(relPath, prefix)) return `in ${prefix}`;
  }
  for (const seg of segments(relPath)) {
    const lower = seg.toLowerCase();
    for (const token of cfg.skipSegments) {
      const t = token.toLowerCase();
      if (lower === t || lower.startsWith(t)) return `folder "${seg}"`;
    }
  }
  return null;
}

// --- File names --------------------------------------------------------------
//
// The folder skip list only works where drafts live in their own folder. On
// Sussex they mostly do not: a sub's folder holds the IBT redline, the clean
// copy, the partially executed PDF and the fully executed PDF side by side,
// and the first dry run (2026-12-14) queued all of them. So the file name gets
// a say too.

/**
 * A whole word, where "word" ends at anything that is not a letter or digit.
 * Not \b: an underscore counts as a word character there, so \bdraft\b misses
 * "Subcontract_DRAFT_2026-12-07", which is exactly how these files are named.
 */
function word(pattern: string): RegExp {
  return new RegExp(`(^|[^a-z0-9])(${pattern})([^a-z0-9]|$)`, "i");
}

/** File-name patterns that mean "not the final document", each with its reason. */
export const NOT_FINAL_NAME_PATTERNS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  { pattern: word("drafts?"), reason: "draft" },
  { pattern: /red[\s_-]?lines?/i, reason: "redline" },
  { pattern: word("mark[\\s_-]?ups?"), reason: "markup" },
  { pattern: /clean[\s_-]*copy/i, reason: "clean copy, not the signed one" },
  { pattern: word("templates?"), reason: "template" },
  { pattern: word("blank"), reason: "blank form" },
];

/** "Contract - Copy.pdf", "Contract copy (2).pdf", "Copy of Contract.pdf". */
const COPY_NAME = /(^copy[\s_]+of[\s_])|([\s_-]copy(\s*\(\d+\))?$)/i;

/**
 * Categories whose final form is a signed PDF. A Word file in one of these is
 * a working copy by definition: nobody executes a .docx.
 */
const SIGNED_CATEGORIES: ReadonlySet<DocumentCategory> = new Set<DocumentCategory>([
  "prime_contract",
  "amendment",
  "subcontract",
]);

function stem(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot <= 0 ? fileName : fileName.slice(0, dot);
}

function extension(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot <= 0 ? "" : fileName.slice(dot + 1).toLowerCase();
}

/** Why this file name marks a working copy rather than a final one, or null. */
export function nameSkipReason(category: DocumentCategory, fileName: string): string | null {
  const s = stem(fileName);
  for (const { pattern, reason } of NOT_FINAL_NAME_PATTERNS) {
    if (pattern.test(s)) return `name: ${reason}`;
  }
  if (COPY_NAME.test(s)) return "name: a copy";
  if (SIGNED_CATEGORIES.has(category) && (extension(fileName) === "docx" || extension(fileName) === "doc")) {
    return "Word copy of a contract (executed copies are PDF)";
  }
  return null;
}

// --- Siblings ----------------------------------------------------------------

/**
 * How far along the signature trail a file name says it is. Higher wins.
 * Order matters: "partially executed" has to be tested before "executed".
 */
export function signatureRank(fileName: string): number {
  const s = stem(fileName);
  if (/partial(ly)?[\s_-]*executed/i.test(s)) return 1;
  if (/fully[\s_-]*executed/i.test(s) || word("executed").test(s)) return 3;
  if (word("signed").test(s)) return 2;
  return 0;
}

/**
 * The file name with its signature words and separators taken out, so
 * "PSA_2026-08-12 -Partially Executed.pdf" and "PSA_2026-08-12.pdf" are
 * recognised as the same document at two stages.
 */
export function signatureStem(fileName: string): string {
  return stem(fileName)
    .toLowerCase()
    .replace(/(fully|partially|partial)?[\s_-]*executed/g, " ")
    .replace(/(^|[^a-z0-9])signed([^a-z0-9]|$)/g, " ")
    .replace(/[^a-z0-9]+/g, "");
}

export type SiblingFile = {
  key: string;
  folder: string;
  fileName: string;
  md5: string | null;
};

/**
 * Files that lose to a sibling, keyed by `key`, with the reason.
 *
 * Two cases, both seen on Sussex:
 *
 *  1. Same document, two signature stages, one folder. The unsigned or less
 *     signed copy loses to the most signed one. Every file in the folder is
 *     counted here, including ones already skipped by name, because a
 *     partially executed copy beside an unsigned one still proves the
 *     unsigned one is not the final.
 *
 *  2. The same bytes in two folders (ATI/, ATI/20260908/, ATI/ATI Data
 *     Library/). One copy is enough; the shallowest folder keeps it, so the
 *     choice is the same every night.
 *
 * Only files in `candidates` (new uploads) can lose. `all` is every file the
 * walk found. For duplicates, a copy can only win if it is `eligible`: a
 * candidate or a file already in the app, never one refused by name - else
 * "Layout - Copy.pdf" in a shallow folder would knock out the real one and
 * leave neither. An already-synced copy wins over a new one, so a duplicate
 * that turns up later never displaces what is already on the page.
 */
export function siblingLosers(
  all: ReadonlyArray<SiblingFile>,
  candidates: ReadonlySet<string>,
  eligible: ReadonlySet<string> = candidates,
): Map<string, string> {
  const losers = new Map<string, string>();

  // Two signature stages of one document used to be settled here by skipping
  // the less signed copy. Since 2026-12-14 both upload and the less signed
  // one is filed as Superseded instead (versionGroups), so it is on record
  // and out of the AI Q&A rather than missing.

  const byMd5 = new Map<string, SiblingFile[]>();
  for (const f of all) {
    if (!f.md5 || !(candidates.has(f.key) || eligible.has(f.key)) || losers.has(f.key)) continue;
    const g = byMd5.get(f.md5);
    if (g) g.push(f);
    else byMd5.set(f.md5, [f]);
  }
  for (const g of Array.from(byMd5.values())) {
    if (g.length < 2) continue;
    const depth = (p: string) => p.split("/").filter(Boolean).length;
    const sorted = [...g].sort(
      (a, b) =>
        Number(candidates.has(a.key)) - Number(candidates.has(b.key)) ||
        depth(a.folder) - depth(b.folder) ||
        a.folder.localeCompare(b.folder) ||
        a.fileName.localeCompare(b.fileName),
    );
    const keep = sorted[0];
    for (const f of sorted.slice(1)) {
      losers.set(f.key, `same file as ${keep.folder}/${keep.fileName}`);
    }
  }

  return losers;
}

/** The rule that governs `relPath`: the longest matching prefix, or null. */
export function matchRule(
  cfg: DriveSyncProject,
  relPath: string,
): DriveSyncRule | null {
  let best: DriveSyncRule | null = null;
  for (const rule of cfg.rules) {
    if (!underPrefix(relPath, rule.prefix)) continue;
    if (!best || rule.prefix.length > best.prefix.length) best = rule;
  }
  return best;
}

/**
 * Whether the walk should open this folder.
 *
 * True when the folder is on the way down to a rule, or already inside one.
 * The Sussex root holds around five hundred folders and the allow-list wants
 * nine, so pruning here is the difference between five hundred Drive calls a
 * night and twenty.
 */
export function shouldEnterFolder(cfg: DriveSyncProject, relPath: string): boolean {
  if (skipReason(cfg, relPath)) return false;
  return cfg.rules.some(
    (rule) =>
      underPrefix(relPath, rule.prefix) || rule.prefix.startsWith(`${relPath}/`),
  );
}

export type Classified = {
  category: DocumentCategory;
  ownerInvoice: boolean;
  /** The folder name that stands for a subcontractor, when the rule says so. */
  subcontractorName: string | null;
  exhibitS: boolean;
  rulePrefix: string;
};

/**
 * What a file found at `relPath` should be filed as, or why it is skipped.
 *
 * `relPath` is the folder, not the file: a file at the project root has an
 * empty path, which matches no rule and is therefore not synced.
 */
export function classify(
  cfg: DriveSyncProject,
  relPath: string,
  fileName: string,
): { ok: true; value: Classified } | { ok: false; reason: string } {
  const skipped = skipReason(cfg, relPath);
  if (skipped) return { ok: false, reason: `skipped: ${skipped}` };

  const rule = matchRule(cfg, relPath);
  if (!rule) return { ok: false, reason: "not on the allow-list" };

  const refined = rule.refine?.(fileName) ?? null;
  let subcontractorName: string | null = null;
  if (rule.subFromSegment) {
    const rest = segments(relPath.slice(rule.prefix.length));
    subcontractorName = rest[0] ?? null;
    if (!subcontractorName) {
      // A file loose in Subcontractor_Files belongs to no sub, and guessing
      // would file somebody else's COI against the wrong company.
      return { ok: false, reason: "no subcontractor folder" };
    }
  }

  // The name speaks before the folder: a conditional waiver filed in the
  // EPC folder is a lien waiver, and a datasheet in Approved is a spec.
  const category = nameCategory(fileName) ?? refined ?? rule.category;
  const notFinal = nameSkipReason(category, fileName);
  if (notFinal) return { ok: false, reason: notFinal };

  return {
    ok: true,
    value: {
      category,
      ownerInvoice: rule.ownerInvoice ?? false,
      subcontractorName,
      exhibitS: rule.exhibitS ?? false,
      rulePrefix: rule.prefix,
    },
  };
}

/**
 * Whether a Drive file has changed since we last copied it.
 *
 * md5 first, because Drive bumps modifiedTime whenever anybody opens a file
 * and saves it again without changing a word, and re-copying 40 MB for that
 * is waste. The time is the fallback for the files Drive gives no hash for.
 *
 * Unknown on both sides counts as unchanged: a sync that cannot tell should
 * leave the current row alone rather than supersede it nightly forever.
 */
export function driveFileChanged(
  incoming: { md5: string | null; modifiedAt: string | null },
  stored: { md5: string | null; modifiedAt: string | null },
): boolean {
  if (incoming.md5 && stored.md5) return incoming.md5 !== stored.md5;
  if (incoming.modifiedAt && stored.modifiedAt) {
    // Drive returns RFC 3339; Postgres hands back its own spelling of the
    // same instant. Compare as instants, not as strings, or every row looks
    // changed every night.
    const a = Date.parse(incoming.modifiedAt);
    const b = Date.parse(stored.modifiedAt);
    if (Number.isFinite(a) && Number.isFinite(b)) return a !== b;
    return incoming.modifiedAt !== stored.modifiedAt;
  }
  return false;
}

// --- Category by file name ----------------------------------------------------
//
// The app's full "Upload as" list, not only the nine the first rules used.
// Zarina, 2026-12-14: waivers are Lien Waiver, datasheets and O&M or
// installation guides are Spec, vendor layouts and planars are Drawing,
// quotes and proposals are Other, change orders and amendments are Amendment.

const NAME_CATEGORY_RULES: ReadonlyArray<{ pattern: RegExp; category: DocumentCategory }> = [
  { pattern: /waiver/i, category: "lien_waiver" },
  { pattern: /change[\s_-]*order|amendment|(^|[^a-z0-9])co[\s_-]*#?\s*\d/i, category: "amendment" },
  {
    pattern:
      /data[\s_-]*sheets?|spec(ification)?[\s_-]*sheets?|(^|[^a-z0-9])o\s*&\s*m([^a-z0-9]|$)|o[\s_-]*and[\s_-]*m([^a-z0-9]|$)|operation(s)?[\s_-]*(and|&)[\s_-]*maintenance|install(ation)?[\s_-]*(guide|manual|instructions?)|user[\s_-]*(guide|manual)/i,
    category: "spec",
  },
  { pattern: /layout|planar/i, category: "drawing" },
  { pattern: /(^|[^a-z0-9])(quotes?|quotation|proposals?)([^a-z0-9]|$)/i, category: "other" },
];

/** The category a file name implies on its own, or null to let the folder decide. */
export function nameCategory(fileName: string): DocumentCategory | null {
  const s = stem(fileName);
  for (const r of NAME_CATEGORY_RULES) if (r.pattern.test(s)) return r.category;
  return null;
}

// --- Status --------------------------------------------------------------------

export const DOC_STATUSES = ["FX", "PX", "Signed", "Stamped", "IFC", "Draft", "Final"] as const;
export type DocStatus = (typeof DOC_STATUSES)[number];

/**
 * A document's execution or issue status, from its name and folder.
 * `review` is set for "Signed", which does not say by whom.
 */
export function docStatus(relPath: string, fileName: string): { status: DocStatus; review: boolean } {
  const s = stem(fileName);
  if (word("drafts?").test(s)) return { status: "Draft", review: false };
  // Partially before fully: "Partially Executed" also contains "Executed".
  if (/partial(ly)?[\s_-]*executed/i.test(s) || word("px").test(s)) return { status: "PX", review: false };
  if (/fully[\s_-]*executed/i.test(s) || word("fx").test(s)) return { status: "FX", review: false };
  if (word("signed").test(s)) return { status: "Signed", review: true };
  if (underPrefix(relPath, "03_Engineering/Stamped_Sealed_Sets") || word("stamped|sealed").test(s)) {
    return { status: "Stamped", review: false };
  }
  if (underPrefix(relPath, "03_Engineering/Drawings/IFC")) return { status: "IFC", review: false };
  return { status: "Final", review: false };
}

/** How signed a status is, for picking the current copy of one document. */
export function statusRank(status: string | null | undefined): number {
  return status === "FX" ? 3 : status === "Signed" ? 2 : status === "PX" ? 1 : 0;
}

// --- Version -------------------------------------------------------------------

const REV_DATE = /rev[\s_.-]*(20\d{2})-?(\d{2})-?(\d{2})(?![0-9])/i;

function isoIfValid(y: string, m: string, d: string): string | null {
  const iso = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  const t = Date.parse(`${iso}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso ? iso : null;
}

/**
 * The version date, and where it came from: "Rev" plus a date in the name,
 * else any other date in the name, else Drive's modified date.
 */
export function parseVersion(
  fileName: string,
  modifiedAt: string | null,
): { date: string | null; source: "rev" | "name" | "modified" | "none" } {
  const s = stem(fileName);
  const rev = s.match(REV_DATE);
  if (rev) {
    const iso = isoIfValid(rev[1], rev[2], rev[3]);
    if (iso) return { date: iso, source: "rev" };
  }
  const ymd = s.match(/(^|[^0-9])(20\d{2})[-_.]?(\d{2})[-_.]?(\d{2})(?![0-9])/);
  if (ymd) {
    const iso = isoIfValid(ymd[2], ymd[3], ymd[4]);
    if (iso) return { date: iso, source: "name" };
  }
  const mdy = s.match(/(^|[^0-9])(\d{1,2})[-_.](\d{1,2})[-_.](20\d{2})(?![0-9])/);
  if (mdy) {
    const iso = isoIfValid(mdy[4], mdy[2], mdy[3]);
    if (iso) return { date: iso, source: "name" };
  }
  if (modifiedAt && Number.isFinite(Date.parse(modifiedAt))) {
    return { date: new Date(modifiedAt).toISOString().slice(0, 10), source: "modified" };
  }
  return { date: null, source: "none" };
}

/** The name with its Rev date and execution words taken out. */
export function versionKey(fileName: string): string {
  return stem(fileName)
    .toLowerCase()
    .replace(new RegExp(REV_DATE.source, "ig"), " ")
    .replace(/(fully|partially|partial)?[\s_-]*executed/g, " ")
    .replace(/(^|[^a-z0-9])(signed|fx|px)(?=[^a-z0-9]|$)/g, " ")
    .replace(/[^a-z0-9]+/g, "");
}

/**
 * The same key with every date taken out. Used only when one side carries a
 * Rev date, so "Pay Application #01 Rev 20260715" finds the original
 * "Pay Application #01 20260626" - but two monthly invoices, neither revised,
 * never fold into one.
 */
export function versionKeyNoDates(fileName: string): string {
  return stem(fileName)
    .toLowerCase()
    .replace(new RegExp(REV_DATE.source, "ig"), " ")
    .replace(/(^|[^0-9])20\d{2}[-_.]?\d{2}[-_.]?\d{2}(?![0-9])/g, " ")
    .replace(/(^|[^0-9])\d{1,2}[-_.]\d{1,2}[-_.]20\d{2}(?![0-9])/g, " ")
    .replace(/(fully|partially|partial)?[\s_-]*executed/g, " ")
    .replace(/(^|[^a-z0-9])(signed|fx|px)(?=[^a-z0-9]|$)/g, " ")
    .replace(/[^a-z0-9]+/g, "");
}

export type VersionMember = {
  key: string;
  fileName: string;
  category: string;
  /** Drive folder; null for a file uploaded by hand, which matches any folder. */
  folder: string | null;
  status: string | null;
  versionDate: string | null;
};

/** Same document: same category, same folder where both have one, same name apart from Rev date and execution words. */
function sameDocument(a: VersionMember, b: VersionMember): boolean {
  if (a.category !== b.category) return false;
  if (a.folder != null && b.folder != null && a.folder !== b.folder) return false;
  if (versionKey(a.fileName) === versionKey(b.fileName)) return true;
  const revised = REV_DATE.test(stem(a.fileName)) || REV_DATE.test(stem(b.fileName));
  return revised && versionKeyNoDates(a.fileName) === versionKeyNoDates(b.fileName);
}

/**
 * Members grouped into documents, each group ordered current first: the most
 * signed copy (FX over Signed over PX over the rest), then the latest
 * version date.
 */
export function versionGroups<T extends VersionMember>(members: ReadonlyArray<T>): T[][] {
  const parent = members.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < members.length; i++) {
    for (let j = i + 1; j < members.length; j++) {
      if (sameDocument(members[i], members[j])) parent[find(i)] = find(j);
    }
  }
  const groups = new Map<number, T[]>();
  members.forEach((m, i) => {
    const r = find(i);
    const g = groups.get(r);
    if (g) g.push(m);
    else groups.set(r, [m]);
  });
  return Array.from(groups.values()).map((g) =>
    [...g].sort(
      (a, b) =>
        statusRank(b.status) - statusRank(a.status) ||
        (b.versionDate ?? "").localeCompare(a.versionDate ?? "") ||
        a.fileName.localeCompare(b.fileName),
    ),
  );
}

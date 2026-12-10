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

  return {
    ok: true,
    value: {
      category: refined ?? rule.category,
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

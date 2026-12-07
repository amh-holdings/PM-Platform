// The submittal cover, as data: who it goes to, what is on it, and which
// submittal a given week's progress report belongs to.
//
// Zarina: "How about if when we export to pdf the weekly progress report, the
// cover will automatically appear to the report with the right information and
// Sus number."
//
// That is the whole job done in one step, with no Drive and no credentials:
// the cover is page one of the report's own print view, so Print then Save as
// PDF produces the package. This module is what both the standalone cover page
// and the weekly report read, so the two can never drift apart.

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  CATALOG_BY_KEY,
  deliverableFileName,
  submittalNumber,
  type ReviewDecision,
} from "@/lib/exhibit-s";

/**
 * The Exhibit S catalog item that is the weekly progress report.
 *
 * Matched on the ITEM, which is the last segment of the key, not on the key
 * as a substring. Two catalog items start "weekly-progress": the report
 * (I:2-2-weekly-progress-reports-based-on-exhibit-x:weekly-progress-report)
 * and the meeting minutes
 * (I:2-3-weekly-progress-meeting-minutes:weekly-meeting-minutes). A loose
 * match risks putting the minutes' submittal number on the report's cover.
 */
export const WEEKLY_REPORT_ITEM = "weekly-progress-report";

/** Whether this catalog key is the weekly progress report itself. */
export function isWeeklyReportKey(catalogKey: string | null | undefined): boolean {
  const k = (catalogKey ?? "").trim();
  return k.endsWith(`:${WEEKLY_REPORT_ITEM}`);
}

const DAY = 86_400_000;

/**
 * How many days after a week ends its report can be dated and still be that
 * week's. Sussex files the day or two after: week ending 11/22 went out as a
 * 11/24 document, 11/29 as 11/30. Six days is loose enough for a late Friday
 * and still cannot reach the next week's report, which lands at +8 or later.
 */
export const WEEK_MATCH_DAYS = 6;

/**
 * Which submittal carries the weekly report for the week ending `weekEnding`.
 *
 * Note what this does NOT do: assume anything about the number. Zarina: "it
 * will not be always consecutive number for all weekly reports. If I
 * submitted a cut sheet as submittal, it will generate as Sus-003, then the
 * next submittal will be sus-004 regardless what phase or section. So then
 * the next week report will be Sus-005. Just how control number works."
 *
 * Right, and that is why the match is by DATE against the weekly report's own
 * revisions, never by stepping a counter. submittal_no is one running series
 * per project across every kind of submittal, so weekly reports land on
 * whatever numbers are left over. The cover prints the number the submittal
 * actually carries.
 *
 * Pure, because the rule is the part worth being sure about. Candidates are
 * the weekly-report revisions that are on a submittal; the one dated on or
 * just after the week's end wins, earliest first when there are two.
 * Null when nothing lands in the window, and the report then prints on its
 * own exactly as it does today.
 */
export function pickSubmittalForWeek<T extends { versionDate: string; submittalId: string }>(
  weekEnding: string,
  candidates: readonly T[],
): T | null {
  const end = Date.parse(`${weekEnding.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(end)) return null;
  const inWindow = candidates
    .filter((c) => {
      const v = Date.parse(`${(c.versionDate ?? "").slice(0, 10)}T00:00:00Z`);
      if (!Number.isFinite(v)) return false;
      const days = (v - end) / DAY;
      return days >= 0 && days <= WEEK_MATCH_DAYS;
    })
    .sort((a, b) => a.versionDate.localeCompare(b.versionDate));
  return inWindow[0] ?? null;
}

export type CoverItem = { name: string; rev: number; note: string | null; decision: string };

export type CoverSheetData = {
  number: string;
  projectLabel: string;
  date: string | null;
  to: string | null;
  from: string | null;
  subject: string | null;
  cc: string | null;
  transmittedFor: string;
  transmittedOther: string | null;
  notes: string | null;
  requestedResponseDate: string | null;
  items: CoverItem[];
  /** The owner's answer, only when every item carries the same one. */
  decided: ReviewDecision | null;
};

/** Everything the cover sheet prints, for one submittal. */
export async function loadSubmittalCover(
  db: SupabaseClient,
  submittalId: string,
): Promise<CoverSheetData | null> {
  const { data: sub } = await db.from("project_submittals").select("*").eq("id", submittalId).maybeSingle();
  if (!sub) return null;
  const { data: project } = await db
    .from("projects").select("name, spv_name, submittal_prefix").eq("id", sub.project_id).maybeSingle();
  const { data: revs } = await db
    .from("project_deliverable_revisions")
    .select("deliverable_id, rev_no, version_date, decision, notes")
    .eq("submittal_id", sub.id);
  const ids = (revs ?? []).map((r: { deliverable_id: string }) => r.deliverable_id);
  const { data: delivs } = ids.length
    ? await db.from("project_deliverables").select("id, catalog_key, device_id").in("id", ids)
    : { data: [] };
  const byId = new Map(
    (delivs ?? []).map((d: { id: string; catalog_key: string; device_id: string }) => [d.id, d]),
  );
  const spv = project?.spv_name || project?.name || "";
  const items: CoverItem[] = (revs ?? [])
    .map((r: { deliverable_id: string; rev_no: number; version_date: string; decision: string; notes: string | null }) => {
      const d = byId.get(r.deliverable_id);
      const c = d ? CATALOG_BY_KEY.get(d.catalog_key) : undefined;
      if (!d || !c) return null;
      return {
        name: deliverableFileName({ spv, item: c, versionDate: r.version_date, deviceId: d.device_id || null }),
        rev: r.rev_no,
        note: r.notes,
        decision: r.decision,
      };
    })
    .filter((x): x is CoverItem => x !== null)
    .sort((a, b) => a.name.localeCompare(b.name));

  // Only a single answer can show on the cover; a bundle is answered line by
  // line, so a mixed set leaves the boxes blank.
  const decided =
    items.length > 0 && items.every((i) => i.decision === items[0].decision) && items[0].decision !== "submitted"
      ? (items[0].decision as ReviewDecision)
      : null;

  return {
    number: submittalNumber(project?.submittal_prefix, sub.submittal_no),
    projectLabel: sub.project_label || project?.name || "",
    date: sub.submitted_on,
    to: sub.to_name,
    from: sub.from_name,
    subject: sub.subject,
    cc: sub.cc,
    transmittedFor: sub.transmitted_for,
    transmittedOther: sub.transmitted_other,
    notes: sub.notes,
    requestedResponseDate: sub.requested_response_date,
    items,
    decided,
  };
}

/**
 * Why there is no cover, when there is no cover.
 *
 * Zarina: "I dont see the cover page to weekly progress report generated."
 * She was right that nothing appeared and right to ask, because the page gave
 * her no way to tell a missing cover from a broken one. The reason is the
 * difference between "file this week's report" and "put it on a submittal",
 * which are different next steps, so the page says which.
 */
export type NoCoverReason =
  /** No weekly progress report is filed for this week at all. */
  | "not-filed"
  /** One is filed, but it has not been put on a submittal, so it has no number. */
  | "not-submitted";

export type WeeklyCoverResult =
  | { cover: CoverSheetData; reason: null }
  | { cover: null; reason: NoCoverReason };

/**
 * The cover for the weekly progress report of the week ending `weekEnding`,
 * and when there is none, which of the two reasons it is.
 */
export async function loadWeeklyReportCover(
  db: SupabaseClient,
  projectId: string,
  weekEnding: string,
): Promise<WeeklyCoverResult> {
  const { data: all, error } = await db
    .from("project_deliverables")
    .select("id, catalog_key")
    .eq("project_id", projectId)
    .ilike("catalog_key", `%${WEEKLY_REPORT_ITEM}%`);
  if (error || !all?.length) return { cover: null, reason: "not-filed" };
  // Narrowed exactly, so a cut sheet, shop drawing or meeting minute dated in
  // the same week can never lend this cover its number.
  const delivs = all.filter((d: { catalog_key: string }) => isWeeklyReportKey(d.catalog_key));
  if (!delivs.length) return { cover: null, reason: "not-filed" };

  // Every revision for this week, submitted or not, so the two reasons can be
  // told apart: nothing filed, versus filed and not yet on a submittal.
  const { data: revs } = await db
    .from("project_deliverable_revisions")
    .select("version_date, submittal_id")
    .in("deliverable_id", delivs.map((d: { id: string }) => d.id));
  const all_ = (revs ?? []) as { version_date: string; submittal_id: string | null }[];

  const submitted = pickSubmittalForWeek(
    weekEnding,
    all_.filter((r) => r.submittal_id).map((r) => ({ versionDate: r.version_date, submittalId: r.submittal_id! })),
  );
  if (submitted) {
    const cover = await loadSubmittalCover(db, submitted.submittalId);
    if (cover) return { cover, reason: null };
  }
  const filed = pickSubmittalForWeek(
    weekEnding,
    all_.map((r) => ({ versionDate: r.version_date, submittalId: r.submittal_id ?? "" })),
  );
  return { cover: null, reason: filed ? "not-submitted" : "not-filed" };
}

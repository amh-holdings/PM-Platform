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

/** The Exhibit S catalog key for the weekly progress report. */
export const WEEKLY_REPORT_KEY_MATCH = "weekly-progress-report";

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
 * The cover for the weekly progress report of the week ending `weekEnding`,
 * or null when that week's report has not been put on a submittal yet.
 */
export async function loadWeeklyReportCover(
  db: SupabaseClient,
  projectId: string,
  weekEnding: string,
): Promise<CoverSheetData | null> {
  const { data: delivs, error } = await db
    .from("project_deliverables")
    .select("id, catalog_key")
    .eq("project_id", projectId)
    .ilike("catalog_key", `%${WEEKLY_REPORT_KEY_MATCH}%`);
  if (error || !delivs?.length) return null;
  const { data: revs } = await db
    .from("project_deliverable_revisions")
    .select("version_date, submittal_id")
    .in("deliverable_id", delivs.map((d: { id: string }) => d.id))
    .not("submittal_id", "is", null);
  const hit = pickSubmittalForWeek(
    weekEnding,
    (revs ?? []).map((r: { version_date: string; submittal_id: string }) => ({
      versionDate: r.version_date,
      submittalId: r.submittal_id,
    })),
  );
  return hit ? loadSubmittalCover(db, hit.submittalId) : null;
}

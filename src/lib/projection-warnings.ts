/**
 * Grouping the forecast's own list of what it could not account for.
 *
 * The list is the honest part of the cash flow: every entry is money sitting
 * outside the curve. It was rendered as the first ten of sixty-one, with
 * nothing saying the other fifty-one existed - a list you cannot finish and
 * cannot even see the end of, which is the same as no list at all.
 *
 * Grouped, it stops being a wall. Sixty-one entries are usually a handful of
 * causes repeated, and the count per cause is the thing worth reading: eight
 * purchase orders with no payment milestones is one afternoon's work and a
 * different problem from eight unmapped SOV lines.
 *
 * Order is by how much damage the cause does, not alphabetically. A PO with
 * no milestones contributes nothing to the forecast at all, because the
 * projection deliberately skips a cost code tied to a PO on the assumption
 * its milestones will supply that cost - so with no milestones the cost
 * appears in neither place.
 */

import type { ProjectionNote, ProjectionWarning } from "@/lib/projection";

export type WarningGroup = {
  kind: ProjectionWarning["kind"] | "other";
  title: string;
  /** What this group costs the forecast, in one line. */
  effect: string;
  items: ProjectionWarning[];
};

const GROUPS: {
  kind: ProjectionWarning["kind"];
  title: string;
  effect: string;
}[] = [
  {
    kind: "po_missing_milestones",
    title: "Purchase orders with no payment milestones",
    effect:
      "Their cost is in the forecast nowhere at all - a cost code tied to a PO is skipped on the assumption the PO supplies it.",
  },
  {
    kind: "po_payment_no_date",
    title: "Vendor payments with no date to sit on",
    effect:
      "The milestone exists and carries an amount, but nothing says when it is paid - no expected date and no delivery task linked to the PO.",
  },
  {
    kind: "task_no_dates",
    title: "Linked to work with no planned finish date",
    effect: "Mapped, but there is no date to place the money on.",
  },
  {
    kind: "sub_sov_no_date",
    title: "Subcontractor lines the forecast cannot date",
    effect:
      "Each one names the mapping it does have. A line mapped for evidence is not necessarily mapped to a date, and only a date puts the cost in a month.",
  },
  {
    kind: "billing_line_no_link",
    title: "SOV lines not mapped to the schedule",
    effect: "No mapping means no month, so the line sits out of the forecast.",
  },
  {
    kind: "pipeline_co_no_cost",
    title: "Change orders in the forecast with no cost",
    effect:
      "The revenue is in, the cost is not, so margin at completion is high by whatever the work costs. A cost on the change order or on its cost code closes it.",
  },
  {
    kind: "pipeline_change_order",
    title: "Change orders assumed billed, not yet approved",
    effect:
      "In the forecast on an assumption about approval, not on an approval. If the owner says no, the month loses it.",
  },
  {
    kind: "retainage_release_no_event",
    title: "Retainage with no contractual release date",
    effect:
      "It is drawn one month after the last other movement, which is a month nobody chose.",
  },
  { kind: "underbilled", title: "Billed less than earned", effect: "Revenue is later than the work." },
  { kind: "overbilled", title: "Billed more than earned", effect: "Revenue is ahead of the work." },
];

/** Groups warnings by cause, most damaging first. Empty groups are dropped. */
export function groupWarnings(
  warnings: readonly ProjectionWarning[],
): WarningGroup[] {
  const out: WarningGroup[] = [];
  const seen = new Set<string>();

  for (const g of GROUPS) {
    const items = warnings.filter((w) => w.kind === g.kind);
    if (items.length === 0) continue;
    items.forEach((w) => seen.add(w.ref + "\u0000" + w.message));
    out.push({ kind: g.kind, title: g.title, effect: g.effect, items });
  }

  // A kind added to the projection and not to this list must still appear.
  // Silently dropping it would be the exact failure this module exists to fix.
  const rest = warnings.filter((w) => !seen.has(w.ref + "\u0000" + w.message));
  if (rest.length > 0) {
    out.push({
      kind: "other",
      title: "Other",
      effect: "",
      items: rest,
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Notes                                                               */
/* ------------------------------------------------------------------ */

/**
 * Notes are the other half: calls the forecast MADE, rather than gaps it
 * could not fill. They are grouped the same way and rendered apart from the
 * warnings, because a number explaining itself and a number missing are not
 * the same news and must not be counted together.
 */
export type NoteGroup = {
  kind: ProjectionNote["kind"] | "other";
  title: string;
  items: ProjectionNote[];
};

const NOTE_GROUPS: { kind: ProjectionNote["kind"]; title: string }[] = [
  {
    kind: "owner_cash_from_payment",
    title: "Paid on a different date than the terms give",
  },
  {
    kind: "po_payment_from_schedule",
    title: "Vendor payments dated from the schedule",
  },
  {
    kind: "pipeline_co_cost",
    title: "Costs booked for change orders not approved yet",
  },
  {
    kind: "sov_date_from_mapping",
    title: "Subcontractor lines dated through their commodity or mobilization",
  },
  {
    kind: "retainage_release_from_event",
    title: "Retainage dated from the contract's release event",
  },
  {
    kind: "cost_plan_from_estimate",
    title: "Cost codes forecast at their current Estimated cost",
  },
];

export function groupNotes(notes: readonly ProjectionNote[]): NoteGroup[] {
  const out: NoteGroup[] = [];
  const seen = new Set<string>();

  for (const g of NOTE_GROUPS) {
    const items = notes.filter((n) => n.kind === g.kind);
    if (items.length === 0) continue;
    items.forEach((n) => seen.add(n.ref + "\u0000" + n.message));
    out.push({ kind: g.kind, title: g.title, items });
  }

  // Same rule as the warnings: a kind added to the projection and not to this
  // list still appears. Dropping it silently is the failure both exist to fix.
  const rest = notes.filter((n) => !seen.has(n.ref + "\u0000" + n.message));
  if (rest.length > 0) out.push({ kind: "other", title: "Other", items: rest });
  return out;
}

/** The summary line on the notes panel. */
export function describeNoteCount(n: number): string {
  if (n === 1) return "1 number the forecast worked out for itself";
  return `${n} numbers the forecast worked out for itself`;
}

/** RFP intake document categories. The review job on Phil's Mac
 * (scripts/bd/intake-review.py) must use exactly these names; keep the two lists in step. */
export const INTAKE_CATEGORIES = [
  "Owner RFP & commercial",
  "Contracts & exhibits",
  "Addenda & clarifications",
  "Civil",
  "Structural",
  "Mechanical",
  "Electrical",
  "Geotechnical",
  "Environmental & permitting",
  "Interconnection & utility",
  "Equipment specifications",
  "Schedule",
  "Other reference",
] as const;
export type IntakeCategory = (typeof INTAKE_CATEGORIES)[number];

export type ReviewStatus = "pending" | "requested" | "reviewing" | "sorted" | "needs_look";

/** Where a file shows in the intake list. A category appears only after review. */
export function intakeGroup(status: ReviewStatus | null | undefined, category: string | null | undefined): string {
  if (status === "sorted" && category && (INTAKE_CATEGORIES as readonly string[]).includes(category)) return category;
  if (status === "needs_look") return "Needs a look";
  if (status === "requested" || status === "reviewing") return "Review in progress";
  return "Review pending";
}

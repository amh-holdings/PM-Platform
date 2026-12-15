// Workflow milestones are not commercial pipeline stages. Closing a task
// never changes pipeline status or records a client touch.
export const PRECON_PHASES = {
  qualification: "Qualification",
  intake: "RFP intake",
  bid_decision: "Bid / no-bid review",
  due_diligence: "Due diligence",
  pricing: "Pricing",
  estimate_review: "Estimate review",
  proposal_review: "Proposal review",
  negotiation: "Negotiation",
  handoff: "Project handoff",
} as const;
export type PreconPhase = keyof typeof PRECON_PHASES;
export const PRECON_STATUSES = ["open","blocked","done"] as const;
export type PreconStatus = typeof PRECON_STATUSES[number];
export function phaseLabel(phase: string): string { return isPreconPhase(phase) ? PRECON_PHASES[phase] : phase; }
export function isPreconPhase(phase: string): phase is PreconPhase {
  return Object.prototype.hasOwnProperty.call(PRECON_PHASES, phase);
}
export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value+"T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10) === value;
}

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

export const REGISTER_KINDS = {
  document:{label:"Documents",statuses:["missing","received","verified","superseded"]},
  rfi:{label:"RFIs",statuses:["open","issued","answered","closed"]},
  risk:{label:"Risks",statuses:["open","mitigating","accepted","closed"]},
  milestone:{label:"Schedule milestones",statuses:["planned","at_risk","complete"]},
  assumption:{label:"Assumptions",statuses:["open","verified","superseded"]},
  exclusion:{label:"Exclusions",statuses:["open","verified","superseded"]},
} as const;
export type RegisterKind=keyof typeof REGISTER_KINDS;
export function isRegisterKind(k:string):k is RegisterKind{return Object.prototype.hasOwnProperty.call(REGISTER_KINDS,k);}
export function riskScore(likelihood:number|null,impact:number|null):number|null{
  return likelihood!=null&&impact!=null&&Number.isInteger(likelihood)&&Number.isInteger(impact)&&likelihood>=1&&likelihood<=5&&impact>=1&&impact<=5?likelihood*impact:null;
}
export const CONTINGENCY_BANDS=[{label:"Low",percent:3},{label:"Moderate",percent:5},{label:"Elevated",percent:8},{label:"High",percent:12}] as const;
export function isActiveRecord(kind:string,status:string):boolean{
  return kind==="risk"?status!=="closed":kind==="rfi"?status!=="closed":kind==="milestone"?status!=="complete":kind==="document"?status==="missing":status==="open";
}

import { permitNetwork, type PermitActivity } from "./bd-permit-network";

export const PERMIT_STATES = {
  research:"Research",ready:"Submission ready",submitted:"Submitted",agency_review:"Agency review",
  revision_required:"Revision required",approved:"Approved",closed:"Closed",
};
export const PERMIT_EVENTS = {
  research:"Verified research",ahj_meeting:"AHJ meeting",portal_audit:"Portal audit",
  signatures:"Signature requirements verified",schedule_confirmed:"AHJ schedule confirmation",communication:"AHJ communication",
  application:"Application revision",review_cycle:"Agency review cycle",comment:"Agency comment",response:"Comment response",
  fee:"Permit fee",condition:"Approval condition",
};
export const PERMIT_NEXT: Record<keyof typeof PERMIT_STATES,(keyof typeof PERMIT_STATES)[]> = {
  research:["ready"],ready:["submitted"],submitted:["agency_review"],agency_review:["revision_required","approved"],
  revision_required:["ready"],approved:["closed"],closed:[],
};
export type ServicePermit = {
  id:string;engagement_id:string;plan_revision_id:string|null;scope_id?:string|null;identifier:string;title:string;jurisdiction:string;
  research_url:string;verified_on:string;requirements:string;submission_owner:string;status:keyof typeof PERMIT_STATES;
  start_on:string;target_on:string|null;review_days:number;turnaround_days:number;owner_extra_cycles:number;
  created_by:string;created_at:string;
};
export type PermitDependency = {permit_id:string;predecessor_id:string;created_by:string};
export type PermitChecklist = {id:string;permit_id:string;title:string;required:boolean;evidence_url:string|null;verified_on:string|null;created_by:string};
export type PermitEvent = {
  id:string;permit_id:string;kind:keyof typeof PERMIT_EVENTS|keyof typeof PERMIT_STATES;related_event_id:string|null;
  event_on:string;reference:string;notes:string;source_url:string;fee_cents:number|null;created_by:string;created_at:string;
};

const dayDiff = (from:string,to:string) => (Date.parse(to)-Date.parse(from))/86400000;

export function permitRegisterSchedule(permits:ServicePermit[], links:PermitDependency[]) {
  if(!permits.length)return [];
  const start = permits.map(permit=>permit.start_on).sort()[0];
  const latest = permits.flatMap(permit=>permit.target_on?[permit.target_on]:[]).sort().at(-1)??null;
  const activities = permits.flatMap(permit=>{
    const placeholder = "lead-"+permit.id;
    const metadata = {
      title:permit.title,track:"other",owner:permit.submission_owner,contents:permit.requirements,
      source:permit.research_url,verifiedOn:permit.verified_on,basis:"assumed",cycles:1,
    };
    return [
      {...metadata,id:placeholder,prepareDays:0,reviewDays:dayDiff(start,permit.start_on),
        revisionDays:0,ownerExtraCycles:0,predecessors:[]},
      {...metadata,id:permit.id,prepareDays:0,reviewDays:permit.review_days,revisionDays:permit.turnaround_days,
        ownerExtraCycles:permit.owner_extra_cycles,predecessors:[
          placeholder,...links.filter(link=>link.permit_id===permit.id).map(link=>link.predecessor_id),
        ]},
    ] satisfies PermitActivity[];
  });
  const priced = new Map(permitNetwork(activities,start,latest,false).rows.map(row=>[row.id,row]));
  const owner = new Map(permitNetwork(activities,start,latest,true).rows.map(row=>[row.id,row]));
  return permits.map(permit=>{
    const pricing = priced.get(permit.id)!,view = owner.get(permit.id)!;
    return {
      id:permit.id,pricingFinish:pricing.finish,ownerFinish:view.finish,
      floatDays:permit.target_on?dayDiff(view.finish,permit.target_on):view.floatDays,
      ownerImpact:dayDiff(pricing.finish,view.finish),
    };
  });
}

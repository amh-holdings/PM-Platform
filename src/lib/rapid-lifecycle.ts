import type {BdStage} from "./bd";
import {STAGE_LABEL} from "./bd";

export function rapidLifecycle(input:{opportunityStage?:BdStage|null;projectLinked:boolean;basisReady:boolean;feasibilitySelected:boolean;feasibilityDecision?:"advance"|"hold"|"decline"|null;assessmentCurrent:boolean;scopeReviewed:boolean;hasFeeDraft:boolean;hasFeeApproval:boolean;signedService:boolean;proposalStatus?:string|null;handoffReady:boolean}){
 if(input.opportunityStage&&["lost","no_bid","dead","retired"].includes(input.opportunityStage))return STAGE_LABEL[input.opportunityStage];
 if(input.opportunityStage==="won")return input.projectLinked?"Awarded · delivery":"Award · handoff";
 if(input.signedService)return "Contracted services";
 if(input.feasibilitySelected&&input.feasibilityDecision==="decline"&&input.assessmentCurrent)return "Feasibility declined";
 if(!input.basisReady)return "RFP intake";
 if(input.feasibilitySelected&&(!input.assessmentCurrent||!input.feasibilityDecision))return "Feasibility review";
 if(input.feasibilitySelected&&input.feasibilityDecision==="hold")return "Feasibility · hold";
 if(input.handoffReady)return "Pre-award handoff";
 if(input.proposalStatus==="submitted")return "Proposal submitted";
 if(input.proposalStatus==="approved"||input.hasFeeApproval)return "Proposal preparation";
 if(input.scopeReviewed||input.hasFeeDraft)return "Estimating and preconstruction";
 return "Scope development";
}

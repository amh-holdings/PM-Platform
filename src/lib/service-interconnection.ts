export const UTILITY_REQUIREMENTS=["feasibility_study","impact_study","facilities_study","upgrade","agreement","condition","other"] as const;
export const UTILITY_EVENTS=["communication","queue_milestone","study_in_progress","study_complete","deposit","study_fee","upgrade_cost","agreement","authorization","requirement_resolved"] as const;
export type InterconnectionCase={
 id:string;permit_id:string;utility:string;territory:string;application_type:string;poi:string;
 mw_ac:number|null;mw_dc:number|null;export_mw:number|null;charging_mw:number|null;
 requirements_source:string;verified_on:string;recheck_on:string|null;created_at:string;created_by:string;
};
export type UtilityRequirement={
 id:string;case_id:string;kind:typeof UTILITY_REQUIREMENTS[number];title:string;responsible_party:string;
 due_on:string|null;source_url:string;required_for_authorization:boolean;created_at:string;created_by:string;
};
export type UtilityApplicationRevision={id:string;case_id:string;permit_application_id:string;revision:string;poi:string;mw_ac:number|null;mw_dc:number|null;export_mw:number|null;charging_mw:number|null;applicability_note:string;source_url:string;created_at:string;created_by:string};
export type UtilityEvent={
 id:string;case_id:string;requirement_id:string|null;application_revision_id?:string|null;kind:typeof UTILITY_EVENTS[number];event_on:string;
 forecast_on:string|null;reference:string;note:string;source_url:string;amount_cents:number|null;created_at:string;created_by:string;
};
export function utilityReadiness(requirements:UtilityRequirement[],events:UtilityEvent[],revisionId:string|null=null){
 events=events.filter(e=>(e.application_revision_id??null)===revisionId);
 const open=requirements.filter(r=>r.required_for_authorization&&!events.some(e=>e.kind==="requirement_resolved"&&e.requirement_id===r.id));
 const authorized=events.some(e=>e.kind==="authorization")&&open.length===0;
 return {open,authorized};
}

export type RequirementTemplateItem={title:string;kind:"checklist"|UtilityRequirement["kind"];required:boolean;responsible_party:string|null};
export type RequirementTemplate={id:string;operating_company:"AMH"|"AHC";kind:"jurisdiction"|"utility";authority:string;revision:string;applicability:string;
 source_url:string;verified_on:string;expires_on:string;items:RequirementTemplateItem[];created_by:string;created_at:string};

import {isIsoDate} from "./preconstruction";
export const PERMIT_TRACKS=["land_use","civil_environmental","building_electrical","utility","other"] as const;
export const PROTOCOL_KEYS=["requirements","ahj_meeting","portal_audit","signatures","schedule_confirmed"] as const;
export const PROTOCOL_LABELS={requirements:"Current jurisdiction research",ahj_meeting:"AHJ meeting",portal_audit:"Portal audit",signatures:"Signature requirements verified",schedule_confirmed:"AHJ schedule confirmation"};
export type PermitActivity={id:string;title:string;track:string;owner:string;contents:string;source:string;verifiedOn:string;basis:string;prepareDays:number;reviewDays:number;cycles:number;revisionDays:number;ownerExtraCycles:number;predecessors:string[]};
export type PermitProtocol=Record<typeof PROTOCOL_KEYS[number],{evidence:string;date:string}>;
export const blankProtocol=()=>Object.fromEntries(PROTOCOL_KEYS.map(k=>[k,{evidence:"",date:""}])) as PermitProtocol;
const url=(s:string)=>/^https?:\/\/[^\s]+$/i.test(s);
const date=(s:string)=>Date.parse(s+"T00:00:00Z")/86400000;
const iso=(d:number)=>new Date(d*86400000).toISOString().slice(0,10);
const duration=(a:PermitActivity,owner:boolean)=>a.prepareDays+a.reviewDays*(a.cycles+(owner?a.ownerExtraCycles:0))+a.revisionDays*Math.max(0,a.cycles+(owner?a.ownerExtraCycles:0)-1);
export function validatePermitPlan(activities:PermitActivity[],protocol:PermitProtocol,today:string){
 if(!Array.isArray(activities)||activities.length<1||activities.length>100||!isIsoDate(today))throw Error("Enter 1-100 researched activities.");
 const ids=new Set<string>();
 for(const a of activities){
  if(!a||!a.id||!/^[-A-Za-z0-9_]{1,40}$/.test(a.id)||ids.has(a.id)||!a.title?.trim()||!a.owner?.trim()||!a.contents?.trim()||!PERMIT_TRACKS.includes(a.track as typeof PERMIT_TRACKS[number])||!["published","ahj_confirmed","assumed"].includes(a.basis)||!url(a.source)||!isIsoDate(a.verifiedOn)||a.verifiedOn>today||![a.prepareDays,a.reviewDays,a.cycles,a.revisionDays,a.ownerExtraCycles].every(n=>Number.isInteger(n)&&n>=0&&n<=3650)||a.cycles<1||a.cycles>20||a.ownerExtraCycles>10||duration(a,true)>36500||!Array.isArray(a.predecessors)||new Set(a.predecessors).size!==a.predecessors.length)throw Error("Invalid or incomplete activity: "+(a?.title||a?.id||"unknown"));
  ids.add(a.id);
 }
 for(const a of activities)for(const p of a.predecessors)if(!ids.has(p)||p===a.id)throw Error("Invalid predecessor on "+a.title);
 if(!protocol||typeof protocol!=="object")throw Error("Missing pre-permitting protocol");
 for(const k of PROTOCOL_KEYS){const x=protocol[k];if(!x||typeof x.evidence!=="string"||typeof x.date!=="string"||((x.evidence||x.date)&&(!url(x.evidence)||!isIsoDate(x.date)||x.date>today)))throw Error("Provide evidence and actual date together: "+PROTOCOL_LABELS[k]);}
}
export function permitNetwork(activities:PermitActivity[],start:string,target:string|null,owner:boolean){
 if(!isIsoDate(start)||(target&&!isIsoDate(target)))throw Error("Enter valid start and target dates.");
 const rows=new Map(activities.map(a=>[a.id,a])),visiting=new Set<string>(),ends=new Map<string,number>(),starts=new Map<string,number>(),order:string[]=[];
 function walk(id:string):number{
  if(visiting.has(id))throw Error("Cyclic permit dependency");if(ends.has(id))return ends.get(id)!;
  const a=rows.get(id);if(!a)throw Error("Missing predecessor");
  visiting.add(id);const es=Math.max(0,...a.predecessors.map(walk)),ef=es+duration(a,owner);
  visiting.delete(id);starts.set(id,es);ends.set(id,ef);order.push(id);return ef;
 }
 for(const a of activities)walk(a.id);
 const total=Math.max(0,...Array.from(ends.values())),limit=target?date(target)-date(start):total,latestEnds=new Map<string,number>();
 for(const id of [...order].reverse()){
  const successors=activities.filter(a=>a.predecessors.includes(id));const le=successors.length?Math.min(...successors.map(a=>latestEnds.get(a.id)!-duration(a,owner))):limit;latestEnds.set(id,le);
 }
 return {days:total,finish:iso(date(start)+total),latestStart:target?iso(date(target)-total):null,floatDays:limit-total,rows:order.map(id=>{const a=rows.get(id)!,es=starts.get(id)!,ef=ends.get(id)!,lf=latestEnds.get(id)!;return {...a,days:duration(a,owner),start:iso(date(start)+es),finish:iso(date(start)+ef),latestStart:iso(date(start)+lf-duration(a,owner)),floatDays:lf-ef};})};
}
export function permitProtocolComplete(protocol:PermitProtocol){return PROTOCOL_KEYS.every(k=>!!protocol[k]?.evidence&&!!protocol[k]?.date);}

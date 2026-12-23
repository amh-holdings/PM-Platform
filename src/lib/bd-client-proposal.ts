import type { Json } from "./database.types";
type Obj={ [key:string]:Json|undefined };
function object(v:Json|undefined):Obj{return v&&typeof v==="object"&&!Array.isArray(v)?v:{};}
function str(v:Json|undefined){return typeof v==="string"?v:"";}
// Deliberately allowlist the client-facing snapshot fields. Do not include
// bidder names, carry choices, risk scores, margins, cost rows or source docs.
export function clientProposalFromSnapshot(snapshot:Json){
 const p=object(object(snapshot).clientDocument);
 const client=str(p.client),project=str(p.project),scope=str(p.scope),validity=str(p.validity);
 if(!client||!project||!scope||!validity)return null;
 const mwDc=typeof p.mwDc==="number"||typeof p.mwDc==="string"?Number(p.mwDc):null;
 const storageMwh=typeof p.storageMwh==="number"?p.storageMwh:null;
 return {client,project,location:str(p.location),mwDc:mwDc!=null&&Number.isFinite(mwDc)&&mwDc>0?mwDc:null,storageMwh:storageMwh!=null&&Number.isFinite(storageMwh)&&storageMwh>0?storageMwh:null,scope,validity,schedule:str(p.schedule),clarifications:str(p.clarifications),exclusions:str(p.exclusions)};
}

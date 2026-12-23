"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { bdClient } from "@/lib/bd-db";
import { bidSheetClient,loadBidSheet } from "@/lib/bid-sheet-db";
import { breakdown,priceLines,rollup,type Carry } from "@/lib/bid-sheet";
import { EQUIPMENT_BASES,REVISION_TYPES,isOpenStage,todayIso } from "@/lib/bd";
import { isIsoDate } from "@/lib/preconstruction";
import { readDbRole } from "@/lib/roles-server";
import { can,toEffectiveRole } from "@/lib/roles";
import type { Json } from "@/lib/database.types";
import type { BdFormState } from "./form-state";
import { PROJECT_BASIS_TITLE,readProjectBasis } from "@/lib/rapid-project-basis";

const val=(fd:FormData,key:string)=>String(fd.get(key)??"").trim();
function refresh(oppId:string){for(const p of ["/bd","/bd/dashboard","/bd/pipeline","/bd/proposals",`/bd/opportunities/${oppId}`,`/bd/opportunities/${oppId}/proposals`])revalidatePath(p);}
export async function createProposalDraft(oppId:string,_prev:BdFormState,fd:FormData):Promise<BdFormState>{
  if(!can(toEffectiveRole(await readDbRole()),"viewBD"))return {error:"Not authorized."};
  const revision=val(fd,"revision_type"),basis=val(fd,"equipment_basis"),decision=val(fd,"expected_decision_date");
  const scope=val(fd,"client_scope"),schedule=val(fd,"client_schedule"),validity=val(fd,"valid_until"),clarifications=val(fd,"client_clarifications");
  if(!scope||!isIsoDate(validity)||validity<todayIso())return {error:"Provide the client-facing scope and a current proposal validity date."};
  if(!(REVISION_TYPES as readonly string[]).includes(revision)||!(EQUIPMENT_BASES as readonly string[]).includes(basis))return {error:"Choose valid revision and equipment basis."};
  if((decision&&!isIsoDate(decision))||(!decision&&revision!=="indicative"))return {error:"Enter the expected decision date."};
  const supabase=createClient(),db=bdClient(supabase);
  const {data:opp,error:oppError}=await db.from("bd_opportunities").select("id,stage,name,size_mw_dc,state,county,company_id").eq("id",oppId).single();
  if(oppError||!opp||!isOpenStage(opp.stage))return {error:"An open opportunity is required."};
  const s=await loadBidSheet(bidSheetClient(supabase),oppId);
  if(s.error||!s.sheet)return {error:s.error??"Start the bid sheet first."};
  if(!s.lines.length||!s.gc.length)return {error:"The estimate is incomplete."};
  const entries=new Map(s.bids.map(b=>[`${b.line_id}:${b.bidder_id}`,b]));
  const priced=priceLines(s.lines,s.bidders,(lineId,bidderId)=>entries.get(`${lineId}:${bidderId}`),s.sheet.default_carry as Carry);
  const prices=s.lines.map(l=>({code:l.code,section:l.section,price:priced.get(l.id)!}));
  const r=rollup(s.sheet,s.gc,prices);
  if(r.missing||r.selfPending||!Number.isFinite(r.sell)||r.sell<=0)return {error:"Resolve missing prices and self-perform scope before freezing the proposal."};
  const price=Math.round(r.sell*100)/100;
  const lines=breakdown(r,prices.filter(p=>p.section==="D").map(p=>({code:p.code,amount:p.price.amount??0})));
  const records=await db.from("bd_precon_records").select("*").eq("opportunity_id",oppId).order("created_at");
  if(records.error)return {error:"Cannot freeze proposal until supporting registers load: "+records.error.message};
  const {data:company,error:companyError}=await db.from("bd_companies").select("name").eq("id",opp.company_id).single();
  if(companyError||!company)return {error:"Client record could not be loaded."};
  // Storage capacity is descriptive only: frozen from the current verified Rapid RFP basis when this
  // user can read it, otherwise omitted. It never affects price or approval.
  const rapid=await db.from("service_engagements").select("id").eq("opportunity_id",oppId).eq("engagement_type","rapid_precon");
  const basisRows=rapid.data?.length?await db.from("engineering_site_records").select("*").in("engagement_id",rapid.data.map(row=>row.id)).eq("kind","intake").eq("title",PROJECT_BASIS_TITLE).eq("status","verified").order("created_at",{ascending:false}).limit(1):null;
  const storage=Number(basisRows?.data?.[0]?readProjectBasis(basisRows.data[0])?.storage_mwh?.value:NaN);
  const clientDocument={client:company.name,project:opp.name,location:[opp.county,opp.state].filter(Boolean).join(", "),mwDc:opp.size_mw_dc,...(Number.isFinite(storage)&&storage>0?{storageMwh:storage}:{}),scope,schedule,validity,clarifications,exclusions:val(fd,"exclusions")};
  const snapshot=JSON.parse(JSON.stringify({opportunity:opp,sheet:s.sheet,lines:s.lines,bidders:s.bidders,bids:s.bids,gc:s.gc,prices,rollup:r,records:records.data??[],clientDocument})) as Json;
  const {error}=await db.from("bd_proposal_drafts").insert({opportunity_id:oppId,revision_type:revision,equipment_basis:basis,expected_decision_date:decision||null,price,margin_pct:Number(s.sheet.profit_pct),exclusions:val(fd,"exclusions")||null,snapshot,breakdown:lines as unknown as Json});
  if(error)return {error:error.message};
  refresh(oppId);return {saved:Date.now()};
}
export async function transitionProposal(oppId:string,draftId:string,action:string,_prev:BdFormState,fd:FormData):Promise<BdFormState>{
  if(!can(toEffectiveRole(await readDbRole()),"viewBD"))return {error:"Not authorized."};
  if(!["review","approve","supersede","submit"].includes(action))return {error:"Invalid transition."};
  const db=bdClient(createClient());
  const {data:d,error:readError}=await db.from("bd_proposal_drafts").select("id").eq("id",draftId).eq("opportunity_id",oppId).single();
  if(readError||!d)return {error:"Proposal not found."};
  const date=val(fd,"submitted_on"),url=val(fd,"proposal_url");
  if(action==="submit"&&(fd.get("confirm_submitted")!=="on"||!isIsoDate(date)||date>todayIso()||!/^https?:\/\//i.test(url)))return {error:"Confirm actual submission and enter its date and proposal link."};
  const {error}=await db.rpc("transition_bd_proposal",{p_draft_id:draftId,p_action:action,p_submitted_on:date||null,p_proposal_url:url||null});
  if(error)return {error:error.message};
  refresh(oppId);return {saved:Date.now()};
}

export async function reviewRapidFrozenPrice(oppId:string,draftId:string,lineIndex:number,_prev:BdFormState,fd:FormData):Promise<BdFormState>{
  if(!can(toEffectiveRole(await readDbRole()),"transferBdToProject"))return {error:"Not authorized."};
  const db=bdClient(createClient());
  const {data,error}=await db.from("bd_proposal_drafts").select("id").eq("id",draftId).eq("opportunity_id",oppId).single();
  if(error||!data)return {error:"Frozen proposal not found."};
  const result=await db.from("bd_rapid_price_reviews").insert({draft_id:draftId,line_index:lineIndex,source_url:val(fd,"source_url"),review_note:val(fd,"review_note")});
  if(result.error)return {error:result.error.message};
  refresh(oppId);return {saved:Date.now()};
}

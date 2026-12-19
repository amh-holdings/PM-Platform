"use server";
import {loadSiteRates} from "@/lib/bd-rate-site-server";
import {revalidatePath} from "next/cache";
import {createClient} from "@/lib/supabase/server";
import {bdClient} from "@/lib/bd-db";
import {bidSheetClient,loadBidSheet} from "@/lib/bid-sheet-db";
import {preliminaryCandidate,twelveMonthsBefore} from "@/lib/bd-benchmarks";
import {priceLines,type Carry} from "@/lib/bid-sheet";
import {normalizeState,todayIso,isOpenStage} from "@/lib/bd";
import {readDbRole} from "@/lib/roles-server";
import {can,toEffectiveRole} from "@/lib/roles";
import type {BdFormState} from "../../../form-state";
export async function applyHistoricalPricing(oppId:string,wage:string,mwAc:number,_prev:BdFormState,fd:FormData):Promise<BdFormState>{
 if(!can(toEffectiveRole(await readDbRole()),"runRfp"))return {error:"Not authorized to use historical pricing."};
 if(fd.get("confirm")!=="on"||!wage.trim()||!Number.isFinite(mwAc)||mwAc<0)return {error:"Confirm wage and scaling assumptions."};
 const supabase=createClient(),db=bdClient(supabase),bid=bidSheetClient(supabase),today=todayIso();
 const {data:opp}=await db.from("bd_opportunities").select("id,state,size_mw_dc,stage").eq("id",oppId).single();
 const state=normalizeState(opp?.state??null);if(!opp||!state||!isOpenStage(opp.stage))return {error:"Open opportunity and confirmed state required."};
 const [s,h]=await Promise.all([loadBidSheet(bid,oppId),loadSiteRates(db,opp.id,state,twelveMonthsBefore(today),today)]);
 if(!s.sheet||s.error||h.error)return {error:"Estimate or historical records unavailable."};
 if(s.sheet.default_carry==="ahc")return {error:"The estimate uses internal pricing as its default carry. Review the carry basis before importing references."};
 const entries=new Map(s.bids.map(b=>[`${b.line_id}:${b.bidder_id}`,b])),prices=priceLines(s.lines,s.bidders,(l,b)=>entries.get(l+":"+b),s.sheet.default_carry as Carry);
 const selected=new Set(fd.getAll("line").map(String));
 if(!selected.size)return {error:"Select at least one reviewed historical line."};
 const candidates=s.lines.flatMap(l=>{if(prices.get(l.id)?.status!=="missing"||s.bidders.some(b=>b.section===l.section&&b.carried))return [];const m=preliminaryCandidate(h.data??[],l,{state,wageBasis:wage,today,mwDc:Number(opp.size_mw_dc??0),mwAc});return m&&selected.has(m.id+":"+m.amount)?[{...m,section:l.section}]:[]});
 if(candidates.length!==selected.size)return {error:"Some selected lines or reference prices changed. Reload the comparison."};
 const sections=Array.from(new Set(candidates.map(x=>x.section)));
 const made=await bid.from("bid_sheet_bidders").insert(sections.map(section=>({sheet_id:s.sheet!.id,section,name:"Past Bids - "+state+" verified median ("+today+")",status:"received",sort:s.bidders.filter(b=>b.section===section).length,notes:JSON.stringify({wage,from:twelveMonthsBefore(today),through:today,rows:candidates.filter(x=>x.section===section)})}))).select("id,section");
 if(made.error||!made.data)return {error:made.error?.message??"Could not create reference candidates."};
 const ids=new Map(made.data.map(b=>[b.section,b.id]));
 const write=await bid.from("bid_sheet_bids").insert(candidates.map(x=>({line_id:x.id,bidder_id:ids.get(x.section)!,amount:x.amount,scope:"included"})));
 if(write.error){await bid.from("bid_sheet_bidders").delete().in("id",made.data.map(x=>x.id));return {error:write.error.message};}
 for(const p of ["/bd/opportunities/"+oppId,"/bd/opportunities/"+oppId+"/bid-sheet","/bd/opportunities/"+oppId+"/benchmarks"])revalidatePath(p);
 return {saved:Date.now()};
}

export async function approveSiteRate(oppId:string,_prev:BdFormState,fd:FormData):Promise<BdFormState>{
 if(await readDbRole()!=="phil"||fd.get("confirm")!=="on")return {error:"Confirm sourced site applicability."};
 const text=(key:string)=>String(fd.get(key)??"").trim();
 const {error}=await bdClient(createClient()).from("bd_rate_site_applicability").insert({opportunity_id:oppId,line_id:text("line"),rate_id:text("rate"),min_quantity:Number(text("min")),max_quantity:Number(text("max")),scope_note:text("scope"),exclusions:text("exclusions"),source_url:text("source"),expires_on:text("expiry")});
 if(error)return {error:error.message};revalidatePath(`/bd/opportunities/${oppId}/benchmarks`);revalidatePath(`/bd/opportunities/${oppId}/bid-sheet`);return {saved:Date.now()};
}

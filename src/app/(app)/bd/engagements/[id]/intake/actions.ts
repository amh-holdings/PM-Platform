"use server";

import { createClient } from "@/lib/supabase/server";
import { bdClient } from "@/lib/bd-db";
import {loadEngagementOpportunity} from "@/lib/rapid-engagement-opportunity";
import { takeoffClient } from "@/lib/takeoff-db";
import { TAKEOFF_BUCKET } from "@/lib/takeoff";
import { bidFileText } from "@/lib/bid-file-text";
import { rfpIntakeCandidates, type RfpCandidate } from "@/lib/rfp-intake-candidates";
import { readDbRole } from "@/lib/roles-server";

export async function inspectRfpSource(engagementId: string, sourceId: string): Promise<{candidates: RfpCandidate[]; error?:string}> {
  if (await readDbRole() !== "phil") return {candidates:[],error:"Source review requires internal review authority."};
  const client = createClient(), db = bdClient(client);
  const engagement = await db.from("service_engagements").select("opportunity_id,project_id,engagement_type").eq("id",engagementId).maybeSingle();
  const linked=engagement.data?await loadEngagementOpportunity(db,engagement.data):null;
  const opportunity=linked?.data?.id;
  if (!opportunity || engagement.data?.engagement_type !== "rapid_precon") return {candidates:[],error:"No linked RFP opportunity."};
  const result = await takeoffClient(client).from("takeoff_sources").select("file_name,storage_path,size_bytes,kind").eq("id",sourceId).eq("opportunity_id",opportunity).maybeSingle();
  const source = result.data;
  if (!source?.storage_path?.startsWith(opportunity+"/") || !["pdf","spreadsheet"].includes(source.kind)) return {candidates:[],error:"Select a retained PDF or spreadsheet for this opportunity."};
  if (Number(source.size_bytes)>20*1024*1024) return {candidates:[],error:"Review this document in the viewer. Text screening supports files up to 20 MB."};
  const file = await client.storage.from(TAKEOFF_BUCKET).download(source.storage_path);
  if (!file.data || file.error) return {candidates:[],error:"Unable to access the retained source."};
  if (file.data.size>20*1024*1024) return {candidates:[],error:"This document exceeds the text screening limit."};
  const extracted=await bidFileText(source.file_name,new Uint8Array(await file.data.arrayBuffer()));
  if (!extracted.ok) return {candidates:[],error:extracted.error};
  return {candidates:rfpIntakeCandidates(extracted.text)};
}

export async function confirmProjectBasis(engagementId:string,_previous:import("../../../form-state").BdFormState,form:FormData):Promise<import("../../../form-state").BdFormState>{
  if (await readDbRole()!=="phil") return {error:"Not authorized."};
  const {PROJECT_BASIS_FIELDS,PROJECT_BASIS_TITLE}=await import("@/lib/rapid-project-basis");
  const {revalidatePath}=await import("next/cache");
  const {todayIso}=await import("@/lib/bd");
  const db=bdClient(createClient());
  const engagement=await db.from("service_engagements").select("engagement_type,service_codes").eq("id",engagementId).maybeSingle();
  if (engagement.data?.engagement_type!=="rapid_precon"||!engagement.data.service_codes.some(code=>["engineering","production","feasibility"].includes(code))) return {error:"A selected engineering, production or feasibility service is required for site basis review."};
  const revision=String(form.get("revision")??"").trim(),source=String(form.get("source_url")??"").trim();
  if (!revision||revision.length>50||source.length>1000||!/^https?:\/\/\S+$/i.test(source)||form.get("confirm")!=="on") return {error:"Enter a revision, supporting source and review confirmation."};
  const facts:import("@/lib/rapid-project-basis").ProjectBasis={};
  for (const key of Object.keys(PROJECT_BASIS_FIELDS) as import("@/lib/rapid-project-basis").BasisKey[]) {
    const value=String(form.get(key)??"").trim(),reference=String(form.get(key+"_source")??"").trim();
    if (!value) continue;
    if (!reference||reference.length>300||value.length>500) return {error:`Review ${PROJECT_BASIS_FIELDS[key]} and its source reference.`};
    facts[key]={value,reference};
  }
  if (!facts.address&&!facts.parcel_ids&&(!facts.latitude||!facts.longitude)) return {error:"Enter sourced site address, parcel identifiers or coordinates."};
  if (Boolean(facts.latitude)!==Boolean(facts.longitude)||facts.latitude&&(!Number.isFinite(Number(facts.latitude.value))||Math.abs(Number(facts.latitude.value))>90)||facts.longitude&&(!Number.isFinite(Number(facts.longitude.value))||Math.abs(Number(facts.longitude.value))>180))return {error:"Enter valid paired coordinates."};
  for (const key of ["solar_dc_mw","solar_ac_mw","storage_mwh"] as const) if(facts[key]&&(!Number.isFinite(Number(facts[key].value))||Number(facts[key].value)<0)) return {error:`Enter a nonnegative numeric ${PROJECT_BASIS_FIELDS[key]}.`};
  const notes=JSON.stringify({schema:1,facts});
  if(notes.length>6000)return {error:"The reviewed project basis exceeds the evidence record limit. Shorten the wording and use source references."};
  const {error}=await db.from("engineering_site_records").insert({engagement_id:engagementId,kind:"intake",title:PROJECT_BASIS_TITLE,revision,notes,source_url:source,status:"verified",reviewed_on:todayIso(),jurisdiction:facts.jurisdiction?.value??null});
  if(error)return {error:error.message};
  revalidatePath(`/bd/engagements/${engagementId}`,"layout");
  return {saved:Date.now()};
}

export async function prepareSiteLocation(engagementId:string,address:string){
 if(await readDbRole()!=="phil")return {candidates:[],error:"Not authorized."};
 const {data,error}=await bdClient(createClient()).from("service_engagements").select("engagement_type").eq("id",engagementId).maybeSingle();
 if(error||data?.engagement_type!=="rapid_precon")return {candidates:[],error:"Rapid intake unavailable."};
 try{const {researchAddress}=await import("@/lib/rapid-site-location");return {candidates:await researchAddress(address)};}
 catch(error){return {candidates:[],error:error instanceof Error?error.message:"Location screening unavailable."};}
}

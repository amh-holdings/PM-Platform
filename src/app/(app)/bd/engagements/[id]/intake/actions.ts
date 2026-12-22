"use server";

import { createClient } from "@/lib/supabase/server";
import { bdClient } from "@/lib/bd-db";
import { takeoffClient } from "@/lib/takeoff-db";
import { TAKEOFF_BUCKET } from "@/lib/takeoff";
import { bidFileText } from "@/lib/bid-file-text";
import { rfpIntakeCandidates, type RfpCandidate } from "@/lib/rfp-intake-candidates";
import { readDbRole } from "@/lib/roles-server";

export async function inspectRfpSource(engagementId: string, sourceId: string): Promise<{candidates: RfpCandidate[]; error?:string}> {
  if (await readDbRole() !== "phil") return {candidates:[],error:"Source review requires internal review authority."};
  const client = createClient(), db = bdClient(client);
  const engagement = await db.from("service_engagements").select("opportunity_id,engagement_type").eq("id",engagementId).maybeSingle();
  const opportunity = engagement.data?.opportunity_id;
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

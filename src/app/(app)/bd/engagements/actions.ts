"use server";

import { resolveEngagementOpportunity } from "@/lib/engagement-links";
import { bidSheetClient } from "@/lib/bid-sheet-db";
import { createBidSheet } from "../opportunities/[id]/bid-sheet/actions";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { bdClient } from "@/lib/bd-db";
import { isIsoDate } from "@/lib/preconstruction";
import { readDbRole } from "@/lib/roles-server";
import { isEngagementType, MILESTONE_STATES, validEngagementServices } from "@/lib/service-engagements";
import { createClient } from "@/lib/supabase/server";
import type { BdFormState } from "../form-state";

const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
const sourceUrl = (value: string) => value.length <= 1000 && /^https?:\/\/\S+$/i.test(value);

function settings(form: FormData, type: string) {
  const delivery_lead = text(form, "delivery_lead"), scope_source = text(form, "scope_source");
  const service_codes = ["commercial", ...form.getAll("service").map(String)];
  if (!isEngagementType(type) || !validEngagementServices(type, service_codes)) {
    return { error: "Choose services available to this engagement type." };
  }
  if (delivery_lead.length > 150 || (scope_source && !sourceUrl(scope_source))) {
    return { error: "Enter a delivery lead and valid scope source URL." };
  }
  return { data: { service_codes, delivery_lead: delivery_lead || null, scope_source: scope_source || null } };
}

export async function createEngagement(_previous: BdFormState, form: FormData): Promise<BdFormState> {
  if (await readDbRole() !== "phil") return { error: "Not authorized." };
  const type = text(form, "engagement_type"), company = text(form, "operating_company");
  const parent = text(form, "parent"), [kind, id] = parent.split("/");
  if (!isEngagementType(type) || (company !== "AHC" && company !== "AMH") ||
      !["opportunity", "project"].includes(kind) || !/^[0-9a-f-]{36}$/i.test(id ?? "")) {
    return { error: "Choose an existing record, engagement type and operating company." };
  }
  const config = settings(form, type);
  if (!config.data) return { error: config.error };
  const db = bdClient(createClient());
  const { data, error } = await db.from("service_engagements").insert({
    opportunity_id: kind === "opportunity" ? id : null,
    project_id: kind === "project" ? id : null,
    engagement_type: type, operating_company: company, ...config.data,
  }).select("id").single();
  if (error || !data) return { error: error?.code === "23505" ? "This record already has an engagement workspace." : error?.message ?? "Unable to create engagement." };
  revalidatePath("/bd/engagements");
  revalidatePath(kind === "opportunity" ? "/bd/opportunities/" + id : "/projects/" + id);
  redirect("/bd/engagements/" + data.id);
}

export async function saveEngagementSettings(id: string, _previous: BdFormState, form: FormData): Promise<BdFormState> {
  if (await readDbRole() !== "phil") return { error: "Not authorized." };
  const db = bdClient(createClient());
  const record = await db.from("service_engagements").select("id,engagement_type").eq("id", id).maybeSingle();
  if (!record.data) return { error: "Engagement unavailable." };
  const config = settings(form, record.data.engagement_type);
  if (!config.data) return { error: config.error };
  const result = await db.from("service_engagements").update(config.data).eq("id", id).select("id").single();
  if (result.error) return { error: result.error.message };
  revalidatePath("/bd/engagements");
  revalidatePath("/bd/engagements/" + id);
  return { saved: Date.now() };
}

export async function updateEngagementMilestone(
  id: string, milestone: string, _previous: BdFormState, form: FormData,
): Promise<BdFormState> {
  if (await readDbRole() !== "phil") return { error: "Not authorized." };
  const rawStatus = text(form, "status"), assigned = text(form, "assigned_to"), due = text(form, "due_on");
  const evidence = text(form, "evidence_url"), note = text(form, "note");
  if (!Object.prototype.hasOwnProperty.call(MILESTONE_STATES, rawStatus) || assigned.length > 150 ||
      (due && !isIsoDate(due)) || (evidence && !sourceUrl(evidence)) || note.length > 2000) {
    return { error: "Review the milestone status, ownership, date and evidence." };
  }
  if (rawStatus === "verified" && (!assigned || !evidence)) {
    return { error: "Assign responsibility and cite the source before verifying a milestone." };
  }
  const db = bdClient(createClient());
  const [settingsRow, milestoneRow] = await Promise.all([
    db.from("service_engagements").select("service_codes").eq("id", id).maybeSingle(),
    db.from("service_engagement_milestones").select("service_code").eq("engagement_id", id).eq("milestone_key", milestone).maybeSingle(),
  ]);
  if (!settingsRow.data || !milestoneRow.data || !settingsRow.data.service_codes.includes(milestoneRow.data.service_code)) {
    return { error: "This milestone is outside the active engagement scope." };
  }
  const { error } = await db.from("service_engagement_milestones").update({
    status: rawStatus as keyof typeof MILESTONE_STATES, assigned_to: assigned || null, due_on: due || null,
    evidence_url: evidence || null, note: note || null,
  }).eq("engagement_id", id).eq("milestone_key", milestone).select("milestone_key").single();
  if (error) return { error: error.message };
  revalidatePath("/bd/engagements/" + id);
  return { saved: Date.now() };
}

/** Starts the missing BD side of a project-backed Rapid engagement without
 * inventing an award, contract value or duplicate opportunity. */
export async function connectRapidOpportunity(id: string, _previous: BdFormState, form: FormData): Promise<BdFormState> {
  if (await readDbRole() !== "phil") return { error: "Not authorized." };
  const company = text(form, "company"), state = text(form, "state").toUpperCase(), followUp = text(form, "follow_up");
  if (!company || !isIsoDate(followUp) || (state && !/^[A-Z]{2}$/.test(state))) return {error:"Choose a client and follow-up date; state must be a two-letter abbreviation."};
  const result = await bdClient(createClient()).rpc("connect_rapid_opportunity", { p_engagement: id, p_company: company, p_state: state || null, p_follow_up: followUp });
  if (result.error) return {error:result.error.message};
  revalidatePath(`/bd/engagements/${id}`);
  revalidatePath("/bd/pipeline");
  return {saved:Date.now()};
}

export async function startRapidEstimate(id:string,_previous:BdFormState,form:FormData):Promise<BdFormState>{
  if(await readDbRole()!=="phil"||form.get("confirm")!=="on")return {error:"Confirm the working estimate initialization."};
  const client=createClient(),db=bdClient(client);
  const engagement=await db.from("service_engagements").select("operating_company,service_codes,opportunity_id,project_id,engagement_type").eq("id",id).maybeSingle();
  if(!engagement.data||engagement.data.engagement_type!=="rapid_precon"||engagement.data.operating_company!=="AHC"||!engagement.data.service_codes.includes("sourcing"))return {error:"The existing AHC estimating template is available only for AHC sourcing scopes."};
  const linked=await resolveEngagementOpportunity(db,engagement.data);if(!linked.data)return {error:"Link one opportunity first."};
  const existing=await bidSheetClient(client).from("bid_sheets").select("id").eq("opportunity_id",linked.data.id).maybeSingle();
  if(existing.error)return {error:existing.error.message};
  if(!existing.data){const result=await createBidSheet(linked.data.id);if(!result.ok)return {error:result.error};}
  revalidatePath(`/bd/engagements/${id}`);return {saved:Date.now()};
}

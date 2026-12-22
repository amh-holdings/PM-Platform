"use server";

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
  revalidatePath("/bd/engagements/" + id, "layout");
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
  revalidatePath("/bd/engagements/" + id, "layout");
  return { saved: Date.now() };
}

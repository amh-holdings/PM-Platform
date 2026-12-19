"use server";

import { revalidatePath } from "next/cache";
import { bdClient } from "@/lib/bd-db";
import { todayIso } from "@/lib/bd";
import { isIsoDate } from "@/lib/preconstruction";
import { readDbRole } from "@/lib/roles-server";
import { OPERATING_COMPANIES, SERVICE_LABELS, type OperatingCompany, type ServiceCode } from "@/lib/service-engagements";
import { COST_KINDS, FEE_MODES, FEE_PURPOSES, feeInputCents } from "@/lib/service-fees";
import { createClient } from "@/lib/supabase/server";
import type { BdFormState } from "../form-state";

const entry = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const validUrl = (url: string) => url.length <= 1000 && /^https?:\/\/\S+$/i.test(url);
const has = (map: object, key: string) => Object.prototype.hasOwnProperty.call(map, key);
const failure = (error: unknown) => ({ error: error instanceof Error ? error.message : "Unable to save the evidence." });
const refresh = (id: string) => revalidatePath("/bd/engagements/" + id + "/fees");

function hours(value: string): number | null {
  if (!value) return null;
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(value)) throw new Error("Enter nonnegative labor hours to two decimal places.");
  return Number(value);
}

export async function addCatalogVersion(_previous: BdFormState, form: FormData): Promise<BdFormState> {
  if (await readDbRole() !== "phil") return { error: "Not authorized." };
  try {
    const company = entry(form,"operating_company"), service = entry(form,"service_code"), url = entry(form,"evidence_url");
    if (!has(OPERATING_COMPANIES,company) || !has(SERVICE_LABELS,service) || !validUrl(url)) {
      return { error: "Choose the company, service and source evidence." };
    }
    const { error } = await bdClient(createClient()).from("service_catalog_versions").insert({
      operating_company: company as OperatingCompany, service_code: service as ServiceCode,
      name: entry(form,"name"), revision: entry(form,"revision"), scope: entry(form,"scope"),
      inclusions: entry(form,"inclusions"), exclusions: entry(form,"exclusions"), deliverables: entry(form,"deliverables"),
      planning_hours: hours(entry(form,"planning_hours")), evidence_url: url,
    });
    if (error) return { error: error.message };
    revalidatePath("/bd/engagements/catalog");
    return { saved: Date.now() };
  } catch (error) { return failure(error); }
}

export async function addFeeRevision(id: string, _previous: BdFormState, form: FormData): Promise<BdFormState> {
  if (await readDbRole() !== "phil") return { error: "Not authorized." };
  try {
    const mode = entry(form,"mode"), purpose = entry(form,"purpose");
    const url = entry(form,"evidence_url"), base = feeInputCents(entry(form,"base_fee"));
    const term = mode === "fixed" ? 1 : Number(entry(form,"term_months"));
    if (!has(FEE_MODES,mode) || !has(FEE_PURPOSES,purpose) || !validUrl(url) ||
        (base===null || (purpose==="free_screen"?base!==0:base<=0)) || !Number.isInteger(term) || term < 1 || term > 60) {
      return { error: "Provide the fee, commercial basis, term and source evidence." };
    }
    const { error } = await bdClient(createClient()).from("service_fee_revisions").insert({
      engagement_id: id, scope_id:entry(form,"scope_id")||null, catalog_version_id: entry(form,"catalog_version_id"), revision: entry(form,"revision"),
      mode: mode as keyof typeof FEE_MODES, purpose: purpose as keyof typeof FEE_PURPOSES,
      term_months: term, base_fee_cents: base, jurisdiction_cents: feeInputCents(entry(form,"jurisdiction"),true) ?? 0,
      complexity_cents: feeInputCents(entry(form,"complexity"),true) ?? 0,
      hours: hours(entry(form,"hours")), labor_rate_cents: feeInputCents(entry(form,"labor_rate")),
      partner_cents: feeInputCents(entry(form,"partner")), other_cost_cents: feeInputCents(entry(form,"other_cost")),
      overhead_cents:feeInputCents(entry(form,"overhead")),
      basis: entry(form,"basis"), evidence_url: url,
    });
    if (error) return { error: error.message };
    refresh(id);
    return { saved: Date.now() };
  } catch (error) { return failure(error); }
}

export async function changeFeeStatus(id: string, revision: string, action: string, _previous: BdFormState, form: FormData): Promise<BdFormState> {
  if (await readDbRole() !== "phil") return { error: "Not authorized." };
  const db = bdClient(createClient());
  const row = await db.from("service_fee_revisions").select("id").eq("id",revision).eq("engagement_id",id).maybeSingle();
  if (!row.data || !["approve","activate","supersede"].includes(action)) return { error: "Fee revision unavailable." };
  const { error } = await db.rpc("transition_service_fee", {
    p_revision: revision, p_action: action, p_note: entry(form,"note"),
    p_signed: entry(form,"signed_proposal_url") || null, p_deposit: entry(form,"deposit_url") || null,
    p_amanda: entry(form,"amanda_approval_url") || null,
    p_existing_terms: entry(form,"existing_terms_url") || null,
  });
  if (error) return { error: error.message };
  refresh(id);
  return { saved: Date.now() };
}

export async function addServiceCost(id: string, _previous: BdFormState, form: FormData): Promise<BdFormState> {
  if (await readDbRole() !== "phil") return { error: "Not authorized." };
  try {
    const kind = entry(form,"kind"), day = entry(form,"posted_on"), url = entry(form,"source_url");
    const cents = feeInputCents(entry(form,"amount"));
    if (!has(COST_KINDS,kind) || !validUrl(url) || !cents || !isIsoDate(day) || day > todayIso()) {
      return { error: "Enter a posted actual cost and its source evidence." };
    }
    const { error } = await bdClient(createClient()).from("service_actual_costs").insert({
      engagement_id: id, scope_id:entry(form,"scope_id")||null, kind: kind as keyof typeof COST_KINDS, posted_on: day, cents,
      description: entry(form,"description"), source_url: url, source_ref: entry(form,"source_ref"),
    });
    if (error) return { error: error.message };
    refresh(id);
    return { saved: Date.now() };
  } catch (error) { return failure(error); }
}

export async function addCommentRound(id: string, round: number, _previous: BdFormState, form: FormData): Promise<BdFormState> {
  if (await readDbRole() !== "phil") return { error: "Not authorized." };
  const url = entry(form,"source_url"), fee = entry(form,"fee_revision_id");
  if (!validUrl(url)) return { error: "Link the review-round evidence." };
  const { error } = await bdClient(createClient()).from("service_comment_rounds").insert({
    engagement_id: id, scope_id:entry(form,"scope_id")||null, round_number: round, fee_revision_id: fee || null, source_url: url,
  });
  if (error) return { error: error.message };
  refresh(id);
  return { saved: Date.now() };
}

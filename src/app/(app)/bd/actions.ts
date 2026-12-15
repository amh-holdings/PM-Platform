"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { bdClient, loadBdOwners, missingNextStepColumn, ownerIdForEmail, type BdClient } from "@/lib/bd-db";
import { afterBidSubmitted } from "@/lib/bd-bid-submitted";
import {
  ACCOUNT_STAGES,
  ACCOUNT_TIERS,
  ACCOUNT_TOUCH_DAYS,
  ACTIVITY_TYPES,
  BD_STAGES,
  COMPANY_TYPES,
  CONTACT_STATUSES,
  EQUIPMENT_BASES,
  COST_CATEGORIES,
  COST_CATEGORY_LABEL,
  MANUAL_COST_SOURCE,
  costAdjustments,
  type CostCategory,
  FOLLOW_UP_DAYS,
  LOSS_REASONS,
  REVISION_TYPES,
  addDays,
  isOpenStage,
  isPursued,
  todayIso,
  type BdStage,
} from "@/lib/bd";
import { can, toEffectiveRole } from "@/lib/roles";
import { readDbRole } from "@/lib/roles-server";
import type { BdFormState } from "./form-state";

// Authorization reads the TRUE database role, never the view-as cookie. RLS
// enforces the same thing again underneath (0074).
async function requireBd(): Promise<string | null> {
  const role = toEffectiveRole(await readDbRole());
  return can(role, "viewBD") ? null : "You do not have access to business development.";
}

/** The owner the signed-in user is, matched by email (0079). */
async function myOwnerId(): Promise<string | null> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return ownerIdForEmail(await loadBdOwners(supabase), user?.email);
}

async function userId(): Promise<string | null> {
  const {
    data: { user },
  } = await createClient().auth.getUser();
  return user?.id ?? null;
}

function str(fd: FormData, key: string): string | null {
  const v = fd.get(key);
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function num(fd: FormData, key: string): number | null | "invalid" {
  const v = str(fd, key);
  if (v === null) return null;
  const n = Number(v.replace(/[$,\s%]/g, ""));
  return Number.isFinite(n) ? n : "invalid";
}

function oneOf<T extends string>(fd: FormData, key: string, allowed: readonly T[]): T | null {
  const v = str(fd, key);
  return v && (allowed as readonly string[]).includes(v) ? (v as T) : null;
}

function saved(): BdFormState {
  return { saved: Date.now() };
}

function bump(...paths: string[]) {
  for (const p of ["/bd", "/bd/pipeline", "/bd/clients", "/bd/dashboard", ...paths]) {
    revalidatePath(p);
  }
}

/**
 * A touch on a bid is a touch on the client: push the client's next touch out
 * so it does not stay due. Never pulls it closer, and leaves a client we are
 * not pursuing alone.
 */
async function rollAccountTouch(db: BdClient, companyId: string, nextDate: string) {
  const { data: company } = await db
    .from("bd_companies")
    .select("relationship_stage, next_touch_date")
    .eq("id", companyId)
    .single();
  if (!company || !isPursued(company.relationship_stage)) return;
  if ((company.next_touch_date ?? "") < nextDate) {
    await db.from("bd_companies").update({ next_touch_date: nextDate }).eq("id", companyId);
  }
}

// -------------------------------------------------------------- owners ----

function ownerFields(fd: FormData): { name: string; email: string | null } | { error: string } {
  const name = str(fd, "name");
  const email = str(fd, "email")?.toLowerCase() ?? null;
  if (!name) return { error: "Owner name is required." };
  if (email && !email.includes("@")) return { error: "That email does not look right. Leave it blank if there is none." };
  return { name, email };
}

function ownerSaveError(message: string): string {
  if (message.includes("bd_owners_name_key")) return "An owner with that name already exists.";
  if (message.includes("bd_owners_email_key")) return "Another owner already has that email.";
  return message;
}

export async function addOwner(_p: BdFormState, fd: FormData): Promise<BdFormState> {
  const denied = await requireBd();
  if (denied) return { error: denied };
  const fields = ownerFields(fd);
  if ("error" in fields) return fields;
  const { error } = await bdClient(createClient()).from("bd_owners").insert(fields);
  if (error) return { error: ownerSaveError(error.message) };
  bump("/bd/owners");
  return saved();
}

/** Weekly goals from the owner form; blank means "use the default". */
function goalFields(fd: FormData): Record<string, number | null> | { error: string } {
  const out: Record<string, number | null> = {};
  for (const key of ["weekly_touch_goal", "weekly_meeting_goal", "weekly_qual_goal"]) {
    if (!fd.has(key)) continue;
    const raw = str(fd, key);
    if (!raw) {
      out[key] = null;
      continue;
    }
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0) return { error: "Goals are whole numbers, 0 or more. Leave blank for the default." };
    out[key] = n;
  }
  return out;
}

export async function updateOwner(ownerId: string, _p: BdFormState, fd: FormData): Promise<BdFormState> {
  const denied = await requireBd();
  if (denied) return { error: denied };
  const fields = ownerFields(fd);
  if ("error" in fields) return fields;
  const goals = goalFields(fd);
  if ("error" in goals) return { error: goals.error as string };
  const { error } = await bdClient(createClient())
    .from("bd_owners")
    .update({ ...fields, ...goals })
    .eq("id", ownerId);
  if (error) {
    if (error.message.includes("weekly_")) {
      return { error: "Weekly goals need migration 0101 applied first. Clear the goal boxes to save the rest." };
    }
    return { error: ownerSaveError(error.message) };
  }
  bump("/bd/owners");
  bump("/bd/dashboard");
  return saved();
}

// ------------------------------------------------------------- clients ----

function companyFields(fd: FormData) {
  const stage = oneOf(fd, "relationship_stage", ACCOUNT_STAGES) ?? "not_contacted";
  let next = str(fd, "next_touch_date");
  // The database insists a pursued account has a next touch. Default it
  // rather than bounce the form.
  if (isPursued(stage) && !next) next = addDays(todayIso(), ACCOUNT_TOUCH_DAYS);
  return {
    name: str(fd, "name"),
    company_type: oneOf(fd, "company_type", COMPANY_TYPES) ?? "Developer",
    state: str(fd, "state"),
    website: str(fd, "website"),
    bd_owner_id: str(fd, "bd_owner_id"),
    relationship_stage: stage,
    tier: oneOf(fd, "tier", ACCOUNT_TIERS) ?? "prospect",
    next_step: str(fd, "next_step"),
    next_touch_date: next,
    notes: str(fd, "notes"),
  };
}

function duplicateName(message: string): boolean {
  return message.includes("bd_companies_name_key");
}

export async function createCompany(_p: BdFormState, fd: FormData): Promise<BdFormState> {
  const denied = await requireBd();
  if (denied) return { error: denied };
  const fields = companyFields(fd);
  if (!fields.name) return { error: "Client name is required." };

  const { data, error } = await bdClient(createClient())
    .from("bd_companies")
    .insert({ ...fields, name: fields.name, created_by: await userId() })
    .select("id")
    .single();
  if (error) {
    return { error: duplicateName(error.message) ? "A client with that name already exists." : error.message };
  }
  bump();
  redirect(`/bd/clients/${data.id}`);
}

export async function updateCompany(
  companyId: string,
  _p: BdFormState,
  fd: FormData,
): Promise<BdFormState> {
  const denied = await requireBd();
  if (denied) return { error: denied };
  const fields = companyFields(fd);
  if (!fields.name) return { error: "Client name is required." };

  const { error } = await bdClient(createClient())
    .from("bd_companies")
    .update({ ...fields, name: fields.name })
    .eq("id", companyId);
  if (error) {
    return { error: duplicateName(error.message) ? "A client with that name already exists." : error.message };
  }
  bump(`/bd/clients/${companyId}`);
  return saved();
}

export async function addContact(
  companyId: string,
  _p: BdFormState,
  fd: FormData,
): Promise<BdFormState> {
  const denied = await requireBd();
  if (denied) return { error: denied };
  const name = str(fd, "name");
  if (!name) return { error: "Contact name is required." };

  const { error } = await bdClient(createClient()).from("bd_contacts").insert({
    company_id: companyId,
    name,
    title: str(fd, "title"),
    email: str(fd, "email"),
    phone: str(fd, "phone"),
    is_decision_maker: fd.get("is_decision_maker") === "on",
  });
  if (error) return { error: error.message };
  bump(`/bd/clients/${companyId}`);
  return saved();
}

export async function setContactStatus(contactId: string, companyId: string, fd: FormData): Promise<void> {
  if (await requireBd()) return;
  const status = oneOf(fd, "status", CONTACT_STATUSES);
  if (!status) return;
  await bdClient(createClient()).from("bd_contacts").update({ status }).eq("id", contactId);
  bump(`/bd/clients/${companyId}`);
}

export async function removeContact(contactId: string, companyId: string): Promise<void> {
  if (await requireBd()) return;
  await bdClient(createClient()).from("bd_contacts").delete().eq("id", contactId);
  bump(`/bd/clients/${companyId}`);
}

// ------------------------------------------------------- opportunities ----

type OppFields = {
  company_id: string | null;
  contact_id: string | null;
  name: string | null;
  state: string | null;
  county: string | null;
  size_mw_dc: number | null;
  size_mwh: number | null;
  stage: BdStage;
  bd_owner_id: string | null;
  source: string | null;
  est_value: number | null;
  probability_pct: number | null;
  bid_due_date: string | null;
  expected_decision_date: string | null;
  next_follow_up_date: string | null;
  /** Only present when the form had the field (0104). */
  next_step?: string | null;
};

/** The same fields without next_step, for a database that does not have 0104 yet. */
function withoutNextStep<F extends { next_step?: string | null }>(fields: F): Omit<F, "next_step"> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { next_step, ...rest } = fields;
  return rest;
}

function oppFields(fd: FormData, fallbackStage: BdStage): OppFields | { error: string } {
  const mw = num(fd, "size_mw_dc");
  const mwh = num(fd, "size_mwh");
  const est = num(fd, "est_value");
  const prob = num(fd, "probability_pct");
  if (mw === "invalid" || mwh === "invalid") return { error: "Size must be a number." };
  if (est === "invalid") return { error: "Estimated value must be a dollar amount." };
  if (prob === "invalid" || (prob !== null && (prob < 0 || prob > 100))) {
    return { error: "Probability is a percent from 0 to 100." };
  }
  const stage = oneOf(fd, "stage", BD_STAGES) ?? fallbackStage;
  if (stage === "bidding" && !str(fd, "bid_due_date")) {
    return { error: "A job in Bidding needs a bid due date." };
  }
  let next = str(fd, "next_follow_up_date");
  // The database insists an open job has a follow-up date. Rather than bounce
  // the form, default it from the stage cadence.
  if (isOpenStage(stage) && !next) next = addDays(todayIso(), FOLLOW_UP_DAYS[stage]);
  return {
    company_id: str(fd, "company_id"),
    contact_id: str(fd, "contact_id"),
    name: str(fd, "name"),
    state: str(fd, "state"),
    county: str(fd, "county"),
    size_mw_dc: mw,
    size_mwh: mwh,
    stage,
    bd_owner_id: str(fd, "bd_owner_id"),
    source: str(fd, "source"),
    est_value: est,
    probability_pct: prob,
    bid_due_date: str(fd, "bid_due_date"),
    expected_decision_date: str(fd, "expected_decision_date"),
    next_follow_up_date: next,
    ...(fd.has("next_step") ? { next_step: str(fd, "next_step") } : {}),
  };
}

export async function createOpportunity(_p: BdFormState, fd: FormData): Promise<BdFormState> {
  const denied = await requireBd();
  if (denied) return { error: denied };
  const fields = oppFields(fd, "lead");
  if ("error" in fields) return fields;
  if (!fields.name) return { error: "Project name is required." };
  if (!fields.company_id) return { error: "Pick the client." };
  if (!isOpenStage(fields.stage)) {
    return { error: "A new opportunity starts open. Record the outcome after it is created." };
  }

  const me = await userId();
  const db = bdClient(createClient());
  const owner = fields.bd_owner_id ?? (await myOwnerId());
  const insert = (f: OppFields) =>
    db
      .from("bd_opportunities")
      .insert({ ...f, company_id: fields.company_id!, name: fields.name!, bd_owner_id: owner, created_by: me })
      .select("id")
      .single();
  let { data, error } = await insert(fields);
  if (error && "next_step" in fields && missingNextStepColumn(error.message)) {
    ({ data, error } = await insert(withoutNextStep(fields)));
  }
  if (error || !data) return { error: error?.message ?? "Could not create the opportunity." };
  bump(`/bd/clients/${fields.company_id}`);
  redirect(`/bd/opportunities/${data.id}`);
}

export async function updateOpportunity(
  oppId: string,
  _p: BdFormState,
  fd: FormData,
): Promise<BdFormState> {
  const denied = await requireBd();
  if (denied) return { error: denied };
  const fields = oppFields(fd, "lead");
  if ("error" in fields) return fields;
  if (!fields.name) return { error: "Project name is required." };
  if (!fields.company_id) return { error: "Pick the client." };
  if (!isOpenStage(fields.stage)) {
    return { error: "Use Record outcome to close an opportunity, so the result and reason are captured." };
  }

  // Editing an open job back from a closed one reopens it: clear the outcome.
  const db = bdClient(createClient());
  const update = (f: OppFields) =>
    db
      .from("bd_opportunities")
      .update({
        ...f,
        company_id: fields.company_id!,
        name: fields.name!,
        outcome_date: null,
        loss_reason: null,
        winner: null,
        winning_price: null,
      })
      .eq("id", oppId);
  let { error } = await update(fields);
  if (error && "next_step" in fields && missingNextStepColumn(error.message)) {
    ({ error } = await update(withoutNextStep(fields)));
  }
  if (error) return { error: error.message };
  bump(`/bd/opportunities/${oppId}`, `/bd/clients/${fields.company_id}`);
  return saved();
}

/**
 * Correct a recorded loss: reason, who won, their price, notes. Stage and
 * decision date stay as recorded, unlike Edit details, which reopens the job.
 */
export async function updateLossDetails(
  oppId: string,
  _p: BdFormState,
  fd: FormData,
): Promise<BdFormState> {
  const denied = await requireBd();
  if (denied) return { error: denied };
  const lossReason = oneOf(fd, "loss_reason", LOSS_REASONS);
  if (!lossReason) return { error: "A loss needs a reason. Pick Unknown if they never said." };
  const winningPrice = num(fd, "winning_price");
  if (winningPrice === "invalid") return { error: "Winning price must be a dollar amount." };
  const db = bdClient(createClient());
  const { data: opp, error } = await db
    .from("bd_opportunities")
    .update({
      loss_reason: lossReason,
      winner: str(fd, "winner"),
      winning_price: typeof winningPrice === "number" ? winningPrice : null,
      outcome_notes: str(fd, "outcome_notes"),
    })
    .eq("id", oppId)
    .eq("stage", "lost")
    .select("company_id")
    .maybeSingle();
  if (error) return { error: error.message };
  if (!opp) return { error: "This job is not recorded as lost." };
  bump(`/bd/opportunities/${oppId}`, `/bd/clients/${opp.company_id}`, "/bd/dashboard");
  return saved();
}

export async function recordOutcome(
  oppId: string,
  _p: BdFormState,
  fd: FormData,
): Promise<BdFormState> {
  const denied = await requireBd();
  if (denied) return { error: denied };
  const outcome = oneOf(fd, "outcome", ["won", "lost", "no_bid", "dead", "retired"] as const);
  if (!outcome) return { error: "Pick the outcome." };
  const lossReason = oneOf(fd, "loss_reason", LOSS_REASONS);
  if (outcome === "lost" && !lossReason) return { error: "A loss needs a reason. Pick Unknown if they never said." };
  const winningPrice = num(fd, "winning_price");
  if (winningPrice === "invalid") return { error: "Winning price must be a dollar amount." };

  const db = bdClient(createClient());
  const { data: opp, error } = await db
    .from("bd_opportunities")
    .update({
      stage: outcome,
      outcome_date: str(fd, "outcome_date") ?? todayIso(),
      loss_reason: outcome === "lost" ? lossReason : null,
      winner: outcome === "lost" ? str(fd, "winner") : null,
      winning_price: outcome === "lost" && typeof winningPrice === "number" ? winningPrice : null,
      outcome_notes: str(fd, "outcome_notes"),
    })
    .eq("id", oppId)
    .select("company_id, project_id")
    .single();
  if (error) return { error: error.message };
  // Winning a job makes the client an active client, whatever it was before.
  if (outcome === "won") {
    const { data: company } = await db
      .from("bd_companies")
      .select("next_touch_date")
      .eq("id", opp.company_id)
      .single();
    await db
      .from("bd_companies")
      .update({
        relationship_stage: "active_client",
        tier: "active",
        next_touch_date: company?.next_touch_date ?? addDays(todayIso(), ACCOUNT_TOUCH_DAYS),
      })
      .eq("id", opp.company_id);
  }
  bump(`/bd/opportunities/${oppId}`, `/bd/clients/${opp.company_id}`);

  // Phil asked to be prompted for the transfer the moment a job is won.
  const role = toEffectiveRole(await readDbRole());
  if (outcome === "won" && !opp.project_id && can(role, "transferBdToProject")) {
    redirect(`/bd/opportunities/${oppId}/transfer`);
  }
  return saved();
}

export async function deleteOpportunity(oppId: string): Promise<void> {
  if (await requireBd()) return;
  await bdClient(createClient()).from("bd_opportunities").delete().eq("id", oppId);
  bump();
  redirect("/bd/pipeline");
}

// ---------------------------------------------------------------- bids ----

export async function addBid(oppId: string, _p: BdFormState, fd: FormData): Promise<BdFormState> {
  const denied = await requireBd();
  if (denied) return { error: denied };
  if (fd.get("confirm_submitted") !== "on") return { error: "Confirm the proposal was actually sent before recording it." };
  const price = num(fd, "price");
  if (price === null || price === "invalid" || price < 0) return { error: "Enter the bid price." };
  const margin = num(fd, "margin_pct");
  if (margin === "invalid") return { error: "Margin must be a percent." };
  const submittedOn = str(fd, "submitted_on") ?? todayIso();
  const revision = oneOf(fd, "revision_type", REVISION_TYPES) ?? "final";
  const decision = str(fd, "expected_decision_date");
  if (revision !== "indicative" && !decision) {
    return { error: "Enter the expected decision date. A best guess is fine." };
  }

  const db = bdClient(createClient());
  const { data: opp, error: oppError } = await db
    .from("bd_opportunities")
    .select("company_id, stage")
    .eq("id", oppId)
    .single();
  if (oppError) return { error: oppError.message };

  const me = await userId();
  const { error } = await db.from("bd_bids").insert({
    opportunity_id: oppId,
    revision_type: revision,
    submitted_on: submittedOn,
    price,
    margin_pct: margin,
    equipment_basis: oneOf(fd, "equipment_basis", EQUIPMENT_BASES) ?? "epc_furnished",
    exclusions: str(fd, "exclusions"),
    proposal_url: str(fd, "proposal_url"),
    notes: str(fd, "notes"),
    created_by: me,
  });
  if (error) return { error: error.message };

  // A bid moves the job forward, starts the follow-up clock and is logged as a touch.
  // Shared with the bid sheet's Save as bid revision (src/lib/bd-bid-submitted.ts).
  await afterBidSubmitted(db, { oppId, opp, submittedOn, revision, decision, price, loggedBy: me });

  bump(`/bd/opportunities/${oppId}`, `/bd/clients/${opp.company_id}`);
  return saved();
}

/**
 * Corrects a bid on file. Unlike addBid this is not a new price going to the
 * client, so it leaves the stage, the follow-up clock and the history alone.
 */
export async function updateBid(
  bidId: string,
  oppId: string,
  _p: BdFormState,
  fd: FormData,
): Promise<BdFormState> {
  const denied = await requireBd();
  if (denied) return { error: denied };
  const price = num(fd, "price");
  if (price === null || price === "invalid" || price < 0) return { error: "Enter the bid price." };
  const margin = num(fd, "margin_pct");
  if (margin === "invalid") return { error: "Margin must be a percent." };
  const submittedOn = str(fd, "submitted_on");
  if (!submittedOn) return { error: "Enter the submitted date." };

  const { error } = await bdClient(createClient())
    .from("bd_bids")
    .update({
      revision_type: oneOf(fd, "revision_type", REVISION_TYPES) ?? "final",
      submitted_on: submittedOn,
      price,
      margin_pct: margin,
      equipment_basis: oneOf(fd, "equipment_basis", EQUIPMENT_BASES) ?? "epc_furnished",
      exclusions: str(fd, "exclusions"),
      proposal_url: str(fd, "proposal_url"),
      notes: str(fd, "notes"),
    })
    .eq("id", bidId)
    .eq("opportunity_id", oppId);
  if (error) return { error: error.message };

  bump(`/bd/opportunities/${oppId}`);
  redirect(`/bd/opportunities/${oppId}#bids`);
}

/**
 * Sets what each category of a bid's price breakdown totals. The form lines stay
 * as imported; the difference goes in as one manual line per category. The new
 * lines go in before the old ones come out, so a failed save changes nothing.
 */
export async function updateBreakdown(
  bidId: string,
  oppId: string,
  _p: BdFormState,
  fd: FormData,
): Promise<BdFormState> {
  const denied = await requireBd();
  if (denied) return { error: denied };

  const targets = {} as Record<CostCategory, number>;
  for (const c of COST_CATEGORIES) {
    const amount = num(fd, `cat_${c}`);
    if (amount === "invalid") return { error: `${COST_CATEGORY_LABEL[c]} must be a dollar amount.` };
    targets[c] = amount ?? 0;
  }
  const total = COST_CATEGORIES.reduce((sum, c) => sum + targets[c], 0);
  const syncPrice = fd.get("sync_price") === "on";
  if (syncPrice && total < 0) return { error: "The overall price cannot be negative." };

  const db = bdClient(createClient());
  const { data: bid, error: bidError } = await db
    .from("bd_bids")
    .select("id")
    .eq("id", bidId)
    .eq("opportunity_id", oppId)
    .single();
  if (bidError) return { error: bidError.message };

  const { data: lines, error: linesError } = await db
    .from("bd_bid_cost_lines")
    .select("*")
    .eq("bid_id", bid.id);
  if (linesError) return { error: linesError.message };
  const oldManual = (lines ?? []).filter((l) => l.source_file === MANUAL_COST_SOURCE);
  const formLines = (lines ?? []).filter((l) => l.source_file !== MANUAL_COST_SOURCE);

  const adjustments = costAdjustments(formLines, targets);
  if (adjustments.length) {
    const { error } = await db.from("bd_bid_cost_lines").insert(
      adjustments.map((a) => ({
        bid_id: bid.id,
        category: a.category,
        label: MANUAL_COST_SOURCE,
        amount: a.amount,
        source_file: MANUAL_COST_SOURCE,
        source_row: 0,
      })),
    );
    if (error) return { error: error.message };
  }
  if (oldManual.length) {
    const { error } = await db
      .from("bd_bid_cost_lines")
      .delete()
      .in("id", oldManual.map((l) => l.id));
    if (error) return { error: error.message };
  }
  if (syncPrice) {
    const { error } = await db
      .from("bd_bids")
      .update({ price: Math.round(total * 100) / 100 })
      .eq("id", bid.id);
    if (error) return { error: error.message };
  }

  bump(`/bd/opportunities/${oppId}`);
  redirect(`/bd/opportunities/${oppId}#breakdown`);
}

export async function deleteBid(bidId: string, oppId: string): Promise<void> {
  if (await requireBd()) return;
  await bdClient(createClient()).from("bd_bids").delete().eq("id", bidId);
  bump(`/bd/opportunities/${oppId}`);
}

// ---------------------------------------------------------- follow-ups ----

export async function logActivity(_p: BdFormState, fd: FormData): Promise<BdFormState> {
  const denied = await requireBd();
  if (denied) return { error: denied };
  const companyId = str(fd, "company_id");
  if (!companyId) return { error: "Missing client." };
  const oppId = str(fd, "opportunity_id");
  const next = str(fd, "next_follow_up_date");

  const db = bdClient(createClient());
  if (oppId) {
    const { data: opp } = await db.from("bd_opportunities").select("stage").eq("id", oppId).single();
    if (opp && isOpenStage(opp.stage) && !next) {
      return { error: "Set the next follow-up date. Every open bid needs one." };
    }
  }

  const { error } = await db.from("bd_activities").insert({
    company_id: companyId,
    opportunity_id: oppId,
    contact_id: str(fd, "contact_id"),
    activity_type: oneOf(fd, "activity_type", ACTIVITY_TYPES) ?? "call",
    occurred_on: str(fd, "occurred_on") ?? todayIso(),
    notes: str(fd, "notes"),
    logged_by: await userId(),
  });
  if (error) return { error: error.message };

  if (oppId && next) {
    // A touch on a job carries the job's next step with the follow-up date
    // (0104). The form always sends it, so a blank clears it.
    const withStep = fd.has("next_step");
    let { error: upErr } = await db
      .from("bd_opportunities")
      .update({ next_follow_up_date: next, ...(withStep ? { next_step: str(fd, "next_step") } : {}) })
      .eq("id", oppId);
    if (upErr && withStep && missingNextStepColumn(upErr.message)) {
      ({ error: upErr } = await db.from("bd_opportunities").update({ next_follow_up_date: next }).eq("id", oppId));
    }
    if (upErr) return { error: upErr.message };
    await rollAccountTouch(db, companyId, next);
  }

  // A client-level touch moves the account's own stage, next touch and next
  // step. The form always sends all three, so a blank next step clears it.
  const stage = oneOf(fd, "relationship_stage", ACCOUNT_STAGES);
  if (!oppId && stage) {
    const { error: upErr } = await db
      .from("bd_companies")
      .update({
        relationship_stage: stage,
        next_step: str(fd, "next_step"),
        next_touch_date: isPursued(stage)
          ? str(fd, "next_touch_date") ?? addDays(todayIso(), ACCOUNT_TOUCH_DAYS)
          : null,
      })
      .eq("id", companyId);
    if (upErr) return { error: upErr.message };
  }
  bump(`/bd/clients/${companyId}`, ...(oppId ? [`/bd/opportunities/${oppId}`] : []));
  return saved();
}

// ------------------------------------------------------------ transfer ----

/**
 * Won job -> PM project. Phil only: it creates the contract record the whole
 * construction side runs on, and bd cannot read projects at all.
 */
export async function transferToProject(
  oppId: string,
  _p: BdFormState,
  fd: FormData,
): Promise<BdFormState> {
  const role = toEffectiveRole(await readDbRole());
  if (!can(role, "transferBdToProject")) return { error: "Only Phil can create the project." };
  const name = str(fd, "name");
  if (!name) return { error: "Project name is required." };
  const contract = num(fd, "contract_value");
  if (contract === "invalid") return { error: "Contract value must be a dollar amount." };
  const mw = num(fd, "dc_capacity_mw");
  if (mw === "invalid") return { error: "Size must be a number." };

  const supabase = createClient();
  const { data: opp } = await bdClient(supabase)
    .from("bd_opportunities")
    .select("project_id")
    .eq("id", oppId)
    .single();
  if (opp?.project_id) redirect(`/projects/${opp.project_id}`);

  const { data: project, error } = await supabase
    .from("projects")
    .insert({
      name,
      client: str(fd, "client"),
      status: "Planning",
      contract_value: contract,
      ntp_date: str(fd, "ntp_date"),
      cod_date: str(fd, "cod_date"),
      zip_code: str(fd, "zip_code"),
      ...(mw !== null ? { dc_capacity_mw: mw } : {}),
    })
    .select("id")
    .single();
  if (error) return { error: error.message };

  const { error: linkErr } = await bdClient(supabase)
    .from("bd_opportunities")
    .update({ project_id: project.id })
    .eq("id", oppId);
  if (linkErr) return { error: `Project created, but linking it back failed: ${linkErr.message}` };

  bump(`/bd/opportunities/${oppId}`, "/projects", "/");
  redirect(`/projects/${project.id}`);
}

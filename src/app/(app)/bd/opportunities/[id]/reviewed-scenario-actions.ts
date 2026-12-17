"use server";

import { revalidatePath } from "next/cache";
import { isOpenStage } from "@/lib/bd";
import { bdClient } from "@/lib/bd-db";
import { reviewableScenario } from "@/lib/bd-scenarios";
import { readDbRole } from "@/lib/roles-server";
import { createClient } from "@/lib/supabase/server";

export async function applyReviewedScenario(input: {
  opportunity: string;
  request: string;
  fingerprint: string;
  margin: number;
  contingency: number;
  weeks: number;
  escalation: number;
  note: string;
  scheduleSource: string;
  escalationSource: string;
}) {
  if (await readDbRole() !== "phil") return { error: "Only a commercial reviewer can apply a scenario." };
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(input.opportunity) || !uuid.test(input.request) || !/^[0-9a-f]{64}$/.test(input.fingerprint) ||
      ![input.margin, input.contingency, input.weeks, input.escalation].every(Number.isFinite) ||
      typeof input.note !== "string" || typeof input.scheduleSource !== "string" ||
      typeof input.escalationSource !== "string") {
    return { error: "Review the scenario assumptions and try again." };
  }
  const db = bdClient(createClient());
  const previous = await db.from("bd_scenario_applications").select("id")
    .eq("opportunity_id", input.opportunity).eq("request_id", input.request).maybeSingle();
  if (!previous.data) {
    const result = await db.rpc("bd_scenario_basis", { p_opportunity: input.opportunity });
    const scenario = reviewableScenario(result.data);
    if (!scenario?.complete || !isOpenStage(scenario.stage) || scenario.fingerprint !== input.fingerprint) {
      return { error: "The pricing basis changed or is incomplete. Reload the working estimate and review again." };
    }
  }
  const { error } = await db.rpc("apply_bd_reviewed_scenario", {
    p_opportunity: input.opportunity,
    p_request: input.request,
    p_fingerprint: input.fingerprint,
    p_margin: input.margin,
    p_contingency: input.contingency,
    p_weeks: input.weeks,
    p_escalation: input.escalation,
    p_note: input.note.trim(),
    p_schedule_source: input.scheduleSource.trim() || null,
    p_escalation_source: input.escalationSource.trim() || null,
  });
  if (error) return { error: error.message };
  const path = "/bd/opportunities/" + input.opportunity;
  for (const suffix of ["", "/bid-sheet", "/schedule", "/registers", "/proposals"]) revalidatePath(path + suffix);
  return { error: null };
}

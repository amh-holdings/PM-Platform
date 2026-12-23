"use server";

import { revalidatePath } from "next/cache";
import { can, toEffectiveRole } from "@/lib/roles";
import { readDbRole } from "@/lib/roles-server";
import { createClient } from "@/lib/supabase/server";
import { takeoffClient } from "@/lib/takeoff-db";
import { INTAKE_CATEGORIES } from "@/lib/intake-categories";

export type ReviewResult = { ok: true; count: number } | { ok: false; error: string };

function refresh(opportunityId: string) {
  revalidatePath(`/bd/opportunities/${opportunityId}`);
  revalidatePath(`/bd/opportunities/${opportunityId}/takeoff`);
  revalidatePath("/bd/engagements", "layout");
}

async function allowed() {
  return can(toEffectiveRole(await readDbRole()), "viewBD");
}

/** Queue every not-yet-reviewed file on this bid for the review job on Phil's Mac. */
export async function requestDocumentReview(opportunityId: string): Promise<ReviewResult> {
  if (!(await allowed())) return { ok: false, error: "You do not have access to business development." };
  const db = takeoffClient(createClient());
  const { data, error } = await db
    .from("takeoff_sources")
    .update({ doc_review_status: "requested" })
    .eq("opportunity_id", opportunityId)
    .eq("doc_review_status", "pending")
    .neq("kind", "size")
    .select("id");
  if (error) return { ok: false, error: error.message };
  refresh(opportunityId);
  return { ok: true, count: data?.length ?? 0 };
}

/** One-click decision on a file the review could not place with confidence. */
export async function setDocumentCategory(opportunityId: string, sourceId: string, category: string): Promise<ReviewResult> {
  if (!(await allowed())) return { ok: false, error: "You do not have access to business development." };
  if (!(INTAKE_CATEGORIES as readonly string[]).includes(category)) return { ok: false, error: "Choose a listed category." };
  const db = takeoffClient(createClient());
  const { data, error } = await db
    .from("takeoff_sources")
    .update({ doc_category: category, doc_review_status: "sorted", doc_review_note: "Placed by reviewer", doc_reviewed_at: new Date().toISOString() })
    .eq("id", sourceId)
    .eq("opportunity_id", opportunityId)
    .select("id");
  if (error) return { ok: false, error: error.message };
  refresh(opportunityId);
  return { ok: true, count: data?.length ?? 0 };
}

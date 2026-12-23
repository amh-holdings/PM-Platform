"use server";

import { revalidatePath } from "next/cache";
import { can, toEffectiveRole } from "@/lib/roles";
import { readDbRole } from "@/lib/roles-server";
import { createClient } from "@/lib/supabase/server";
import { takeoffClient } from "@/lib/takeoff-db";
import { INTAKE_CATEGORIES } from "@/lib/intake-categories";
import { TAKEOFF_BUCKET } from "@/lib/takeoff";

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

/** Move a file to another category when the review got it wrong. */
export async function setDocumentCategory(opportunityId: string, sourceId: string, category: string): Promise<ReviewResult> {
  if (!(await allowed())) return { ok: false, error: "You do not have access to business development." };
  if (!(INTAKE_CATEGORIES as readonly string[]).includes(category)) return { ok: false, error: "Choose a listed category." };
  const db = takeoffClient(createClient());
  const { data, error } = await db
    .from("takeoff_sources")
    .update({ doc_category: category, doc_review_status: "sorted", doc_review_note: "Moved by reviewer", doc_reviewed_at: new Date().toISOString() })
    .eq("id", sourceId)
    .eq("opportunity_id", opportunityId)
    .select("id");
  if (error) return { ok: false, error: error.message };
  refresh(opportunityId);
  return { ok: true, count: data?.length ?? 0 };
}

/**
 * A fresh link for the document viewer, made when a file is opened, so a page left
 * open for an hour still opens files. Only files stored under this bid are signed.
 */
export async function openSource(opportunityId: string, sourceId: string): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  if (!(await allowed())) return { ok: false, error: "You do not have access to business development." };
  const supabase = createClient();
  const { data, error } = await takeoffClient(supabase)
    .from("takeoff_sources")
    .select("storage_path")
    .eq("id", sourceId)
    .eq("opportunity_id", opportunityId)
    .maybeSingle();
  const path = data?.storage_path;
  if (error || !path || !path.startsWith(`${opportunityId}/`)) return { ok: false, error: "That file is not on this bid." };
  const signed = await supabase.storage.from(TAKEOFF_BUCKET).createSignedUrl(path, 3600);
  if (signed.error || !signed.data?.signedUrl) return { ok: false, error: "Could not open the stored file." };
  return { ok: true, url: signed.data.signedUrl };
}

"use server";

import { revalidatePath } from "next/cache";
import { bdClient } from "@/lib/bd-db";
import { ownerLineAllocations, readOwnerMapping } from "@/lib/bd-owner-form-mapping";
import { ownerSellLines } from "@/lib/owner-sell-allocation";
import { readDbRole } from "@/lib/roles-server";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/database.types";

export async function saveReviewedTemplate(input: {
  opportunityId: string;
  draftId: string;
  kind: "owner" | "company";
  name: string;
  revision: string;
  fingerprint: string;
  source: string;
  note: string;
  mapping: Json;
}) {
  if (await readDbRole() !== "phil") return { error: "Only a commercial reviewer can register a template." };
  const { opportunityId, draftId, kind, fingerprint } = input;
  const name = input.name.trim(), revision = input.revision.trim(), note = input.note.trim(), source = input.source.trim();
  if (!["owner", "company"].includes(kind) || !name || name.length > 100 || !revision || revision.length > 50 ||
      !note || note.length > 1500 || source.length > 1000 || !/^https?:\/\/\S+$/i.test(source) ||
      !/^[0-9a-f]{64}$/.test(fingerprint)) {
    return { error: "Enter the template name, revision, source file URL and review basis." };
  }
  const db = bdClient(createClient());
  const [proposal, opportunity] = await Promise.all([
    db.from("bd_proposal_drafts").select("price,snapshot").eq("id", draftId).eq("opportunity_id", opportunityId).maybeSingle(),
    db.from("bd_opportunities").select("company_id").eq("id", opportunityId).maybeSingle(),
  ]);
  if (proposal.error || !proposal.data || opportunity.error || !opportunity.data) {
    return { error: "The proposal or owner record is unavailable." };
  }

  let mapping: Json = null;
  if (kind === "owner") {
    const lines = ownerSellLines(proposal.data.snapshot, Number(proposal.data.price));
    if (!lines) return { error: "The frozen sell allocation is unavailable." };
    try {
      const choices = readOwnerMapping(input.mapping, fingerprint, lines.map(line => line.code));
      for (const line of lines) {
        const targets = choices[line.code] ?? [];
        ownerLineAllocations(line, targets, targets.map(target => target.sheet));
      }
      mapping = { version: 1, workbookSha256: fingerprint, mapping: choices };
    } catch (reason) {
      return { error: reason instanceof Error ? reason.message : "Review every workbook mapping first." };
    }
  }
  const { error } = await db.from("bd_proposal_template_versions").insert({
    owner_id: kind === "owner" ? opportunity.data.company_id : null,
    template_name: name, revision, file_sha256: fingerprint, source_url: source, review_note: note, owner_mapping: mapping,
  });
  if (error) return { error: error.code === "23505" ? "That template revision already exists." : error.message };
  const path = "/bd/opportunities/" + opportunityId + "/proposals/" + draftId;
  revalidatePath(path + (kind === "owner" ? "/owner-form" : "/print"));
  return { error: null };
}

"use server";
import { revalidatePath } from "next/cache";
import { resolveEngagementOpportunity } from "@/lib/engagement-links";
import { bdClient } from "@/lib/bd-db";
import { createClient } from "@/lib/supabase/server";
import { readDbRole } from "@/lib/roles-server";
import { feeInputCents } from "@/lib/service-fees";
import { parseReviewedSov } from "@/lib/rapid-contract-intake";
import type { Json } from "@/lib/database.types";
import type { BdFormState } from "../../../form-state";

const val = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
export async function saveContractIntake(id: string, _previous: BdFormState, form: FormData): Promise<BdFormState> {
  if (await readDbRole() !== "phil") return { error: "Not authorized." };
  if (form.get("confirm_review") !== "on") return { error: "Confirm the selected contract evidence and reviewed values." };
  try {
    const db = bdClient(createClient());
    const { data: engagement, error: loadError } = await db.from("service_engagements").select("id,service_codes,project_id,opportunity_id").eq("id", id).maybeSingle();
    if (loadError || !engagement) return { error: "Engagement unavailable." };
    const source = val(form, "source_url"), note = val(form, "review_note"), revision = val(form, "revision");
    if (!/^https?:\/\/\S+$/.test(source) || !note || !revision) return { error: "Enter the source link, revision and review basis." };
    const manifest = JSON.parse(val(form, "manifest") || "[]") as Json;
    const scopes = engagement.service_codes.flatMap(code => {
      const notes = val(form, `scope_${code}`);
      return notes ? [{ service_code: code, notes }] : [];
    });
    const days = val(form, "terms"), retainage = val(form, "retainage");
    if (days && !/^\d{1,3}$/.test(days) || retainage && !/^\d{1,3}(\.\d{1,2})?$/.test(retainage)) return { error: "Use whole payment days and retainage to two decimal places." };
    const result = await db.rpc("save_rapid_contract_review", {
      p_engagement: id, p_revision: revision, p_source: source, p_manifest: manifest,
      p_price: feeInputCents(val(form, "price")), p_terms: days ? Number(days) : null,
      p_retainage: retainage ? Number(retainage) : null, p_scope: scopes, p_sov: parseReviewedSov(val(form, "sov")), p_note: note,
      p_apply_terms: form.get("apply_terms") === "on", p_apply_sov: form.get("apply_sov") === "on", p_create_scope: form.get("create_scope") === "on", p_release: val(form,"retainage_release")||null,
    });
    if (result.error) return { error: result.error.message };
    revalidatePath(`/bd/engagements/${id}`);
    revalidatePath(`/bd/engagements/${id}/contract-intake`);
    revalidatePath("/bd/engagements/packages");
    revalidatePath("/bd/engagements/catalog");
    revalidatePath("/projects");
    if (engagement.project_id) revalidatePath(`/projects/${engagement.project_id}`, "layout");
    return { saved: Date.now() };
  } catch (error) { return { error: error instanceof Error ? error.message : "Contract intake could not be saved." }; }
}

/** Authorize a short-lived read of selected PDFs belonging to the linked
 * project. The browser parses the text layer; no third-party service receives it. */
export async function readContractDocuments(id: string, ids: string[]): Promise<{ ok: true; files: { name: string; url: string }[] } | { ok: false; error: string }> {
  if (await readDbRole() !== "phil") return { ok: false, error: "Not authorized." };
  if (!ids.length || ids.length > 10 || new Set(ids).size !== ids.length) return { ok: false, error: "Choose up to ten distinct source documents." };
  const client=createClient(), db=bdClient(client);
  const engagement=await db.from("service_engagements").select("project_id,opportunity_id,engagement_type").eq("id",id).maybeSingle();
  if(!engagement.data || engagement.data.engagement_type!=="rapid_precon") return {ok:false,error:"Engagement unavailable."};
  const projectId=engagement.data.project_id ?? (await resolveEngagementOpportunity(db,engagement.data)).data?.project_id;
  if(!projectId)return {ok:false,error:"Link the project document register first."};
  const docs=await client.from("project_documents").select("id,file_name,storage_path,size_bytes,category").eq("project_id",projectId).is("superseded_at",null).in("id",ids);
  if(docs.error||docs.data.length!==ids.length||docs.data.some(d=>!d.storage_path.startsWith(`${projectId}/`)||!d.file_name.toLowerCase().endsWith(".pdf")||Number(d.size_bytes)>50*1024*1024||!["prime_contract","amendment","exhibit"].includes(d.category)))return {ok:false,error:"Choose readable contract and exhibit PDFs from this project only."};
  const signed=await client.storage.from("project-documents").createSignedUrls(docs.data.map(d=>d.storage_path),300);
  if(signed.error||signed.data.length!==docs.data.length||signed.data.some(d=>!d.signedUrl||d.error))return {ok:false,error:"One or more source PDFs could not be opened."};
  const urls=new Map(signed.data.map(row=>[row.path,row.signedUrl]));
  const files=docs.data.flatMap(doc=>{const url=urls.get(doc.storage_path);return url?[{name:doc.file_name,url}]:[];});
  return files.length===docs.data.length?{ok:true,files}:{ok:false,error:"One or more source PDFs could not be opened."};
}

import type { Json } from "@/lib/database.types";

export type ProposalTemplateVersion = {
  id: string;
  owner_id: string | null;
  template_name: string;
  revision: string;
  file_sha256: string;
  source_url: string;
  review_note: string;
  owner_mapping: Json;
  reviewed_at: string;
};

export async function templateFileFingerprint(buffer: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

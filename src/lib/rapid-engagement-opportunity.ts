import type { BdClient } from "@/lib/bd-db";
import type { ServiceEngagement } from "@/lib/service-engagements";

/** Preserve the direct relationship and resolve an existing project's opportunity only when unambiguous. */
export async function loadEngagementOpportunity(db:BdClient,engagement:Pick<ServiceEngagement,"opportunity_id"|"project_id">) {
  if (engagement.opportunity_id) return db.from("bd_opportunities").select("*").eq("id",engagement.opportunity_id).maybeSingle();
  if (engagement.project_id) return db.from("bd_opportunities").select("*").eq("project_id",engagement.project_id).maybeSingle();
  return null;
}

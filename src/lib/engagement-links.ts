import type { bdClient } from "./bd-db";

/** Resolve the single opportunity used by a converted or project-backed engagement.
 * Do not infer an opportunity when several records point at one project. */
export async function resolveEngagementOpportunity(
  db: ReturnType<typeof bdClient>,
  engagement: { opportunity_id: string | null; project_id: string | null },
) {
  const query = db.from("bd_opportunities").select("id,name,project_id,company_id,state,size_mw_dc");
  if (engagement.opportunity_id) return query.eq("id", engagement.opportunity_id).maybeSingle();
  if (engagement.project_id) return query.eq("project_id", engagement.project_id).maybeSingle();
  return { data: null, error: null };
}

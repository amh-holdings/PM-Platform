import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { bdClient } from "@/lib/bd-db";
import { STAGE_LABEL, type BdStage } from "@/lib/bd";
import WorkspaceNavigation from "./workspace-navigation";

export default async function EngagementLayout({ params, children }: { params: { id: string }; children: React.ReactNode }) {
  const client = createClient(), db = bdClient(client);
  const result = await db.from("service_engagements").select("*").eq("id", params.id).maybeSingle();
  if (!result.data) notFound();
  const engagement = result.data;
  if (engagement.engagement_type !== "rapid_precon") return children;
  const [opportunity, project] = await Promise.all([
    engagement.opportunity_id ? db.from("bd_opportunities").select("name,stage").eq("id", engagement.opportunity_id).maybeSingle() : null,
    engagement.project_id ? client.from("projects").select("name").eq("id", engagement.project_id).maybeSingle() : null,
  ]);
  const name = opportunity?.data?.name ?? project?.data?.name ?? "Rapid Preconstruction";
  const stage = opportunity?.data?.stage ? STAGE_LABEL[opportunity.data.stage as BdStage] ?? opportunity.data.stage : "Site intake / review";
  return <WorkspaceNavigation id={engagement.id} name={name} stage={stage} services={engagement.service_codes}>{children}</WorkspaceNavigation>;
}

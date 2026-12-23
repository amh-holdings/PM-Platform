import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { bdClient } from "@/lib/bd-db";
import {loadEngagementOpportunity} from "@/lib/rapid-engagement-opportunity";
import { STAGE_LABEL, type BdStage } from "@/lib/bd";
import {rapidLifecycle} from "@/lib/rapid-lifecycle";
import {PROJECT_BASIS_TITLE,readProjectBasis} from "@/lib/rapid-project-basis";
import WorkspaceNavigation from "./workspace-navigation";

export default async function EngagementLayout({ params, children }: { params: { id: string }; children: React.ReactNode }) {
  const client = createClient(), db = bdClient(client);
  const result = await db.from("service_engagements").select("*").eq("id", params.id).maybeSingle();
  if (!result.data) notFound();
  const engagement = result.data;
  if (engagement.engagement_type !== "rapid_precon") return children;
  const [opportunity,project,basisRecords,assessment,scope,fees,handoff] = await Promise.all([
    loadEngagementOpportunity(db,engagement),
    engagement.project_id ? client.from("projects").select("name").eq("id", engagement.project_id).maybeSingle() : null,
    db.from("engineering_site_records").select("*").eq("engagement_id",engagement.id).eq("kind","intake").in("status",["verified","resolved"]).order("created_at",{ascending:false}),
    db.from("feasibility_review_versions").select("decision,source_ids").eq("engagement_id",engagement.id).order("reviewed_at",{ascending:false}).limit(1).maybeSingle(),
    db.from("service_package_scopes").select("id").eq("engagement_id",engagement.id).limit(1),
    db.from("service_fee_revisions").select("id,status,purpose").eq("engagement_id",engagement.id).neq("status","superseded"),
    db.from("preaward_handoff_versions").select("snapshot").eq("engagement_id",engagement.id).order("created_at",{ascending:false}).limit(1).maybeSingle(),
  ]);
  const opp=opportunity?.data,current=basisRecords.data?.find(row=>row.title===PROJECT_BASIS_TITLE&&row.status==="verified"),basis=current?readProjectBasis(current):null;
  const active=(fees.data??[]).filter(fee=>fee.status==="active"&&fee.purpose!=="free_screen");
  const [events,proposal,docs]=await Promise.all([
    active.length?db.from("service_fee_events").select("signed_proposal_url,deposit_url").in("revision_id",active.map(fee=>fee.id)).eq("event","activate"):null,
    opp?db.from("bd_proposal_drafts").select("status").eq("opportunity_id",opp.id).order("created_at",{ascending:false}).limit(1).maybeSingle():null,
    opp&&!basisRecords.data?.length?db.from("bd_precon_records").select("id").eq("opportunity_id",opp.id).eq("kind","document").eq("status","verified").limit(1):null,
  ]);
  const name = basis?.project_name?.value??opp?.name??project?.data?.name??"Rapid Preconstruction";
  const opportunityStage=opp?.stage as BdStage|undefined;
  const stage=rapidLifecycle({opportunityStage,projectLinked:Boolean(engagement.project_id||opp?.project_id),basisReady:Boolean(basisRecords.data?.length||docs?.data?.length),feasibilitySelected:engagement.service_codes.includes("feasibility"),feasibilityDecision:assessment.data?.decision,assessmentCurrent:Boolean(assessment.data&&(!current||assessment.data.source_ids.includes(current.id))),scopeReviewed:Boolean(scope.data?.length),hasFeeDraft:Boolean(fees.data?.some(fee=>fee.status==="draft"&&fee.purpose!=="free_screen")),hasFeeApproval:Boolean(fees.data?.some(fee=>fee.status==="approved"&&fee.purpose!=="free_screen")),signedService:Boolean(events?.data?.some(event=>event.signed_proposal_url&&event.deposit_url)),proposalStatus:proposal?.data?.status,handoffReady:handoff.data?.snapshot?.readiness==="reviewed_package"});
  const pipelineStage=opportunityStage?STAGE_LABEL[opportunityStage]:undefined;
  return <WorkspaceNavigation id={engagement.id} name={name} stage={stage} pipelineStage={pipelineStage} reviewPreview={process.env.VERCEL_ENV==="preview"&&process.env.VERCEL_GIT_COMMIT_REF==="rapid-precon-lifecycle-redesign"} services={engagement.service_codes}>{children}</WorkspaceNavigation>;
}

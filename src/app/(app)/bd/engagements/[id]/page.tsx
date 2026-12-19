import Link from "next/link";
import {resolveEngagementOpportunity} from "@/lib/engagement-links";
import {RapidCommandCenter} from "./rapid-command-center";
import PackageScope from "./package-scope";
import { notFound } from "next/navigation";
import { bdClient } from "@/lib/bd-db";
import { createClient } from "@/lib/supabase/server";
import {
  ENGAGEMENT_TYPES, OPERATING_COMPANIES, SERVICE_LABELS, MILESTONE_STATES, engagementProgress,
  type ServiceMilestone,
} from "@/lib/service-engagements";
import { ActionForm } from "../../_components/action-form";
import { Card, Empty } from "../../_components/fields";
import { EngagementSettingsFields } from "../settings-fields";
import { saveEngagementSettings, updateEngagementMilestone } from "../actions";

const input = "mt-1 block w-full rounded-md border bg-background p-2 text-sm";

function Milestone({ row }: { row: ServiceMilestone }) {
  return (
    <details className="rounded-md border p-3 text-sm">
      <summary className="cursor-pointer">
        <strong>{row.label}</strong>
        <span className="ml-2 text-muted-foreground">{MILESTONE_STATES[row.status]}{row.due_on && " / " + row.due_on}</span>
      </summary>
      {row.status === "verified" ? (
        <div className="space-y-1 pt-3">
          <p>{row.assigned_to} / {row.verified_at?.slice(0, 10)}</p>
          {row.evidence_url && <a className="text-primary underline" href={row.evidence_url}>Review evidence</a>}
          {row.note && <p>{row.note}</p>}
        </div>
      ) : (
        <div className="pt-3">
          <ActionForm action={updateEngagementMilestone.bind(null, row.engagement_id, row.milestone_key)} submitLabel="Save milestone">
            <div className="grid gap-3 sm:grid-cols-2">
              <label>Status<select name="status" className={input} defaultValue={row.status}>
                {Object.entries(MILESTONE_STATES).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
              </select></label>
              <label>Responsible party<input name="assigned_to" className={input} defaultValue={row.assigned_to ?? ""} maxLength={150} /></label>
              <label>Due date<input name="due_on" type="date" className={input} defaultValue={row.due_on ?? ""} /></label>
              <label>Evidence URL<input name="evidence_url" type="url" className={input} defaultValue={row.evidence_url ?? ""} maxLength={1000} /></label>
            </div>
            <label>Milestone note<textarea name="note" className={input} defaultValue={row.note ?? ""} maxLength={2000} /></label>
          </ActionForm>
        </div>
      )}
    </details>
  );
}

export default async function EngagementDashboard({ params }: { params: { id: string } }) {
  const client = createClient(), db = bdClient(client);
  const result = await db.from("service_engagements").select("*").eq("id", params.id).maybeSingle();
  if (result.error || !result.data) notFound();
  const engagement = result.data;
  const [milestones, opportunity, project] = await Promise.all([
    db.from("service_engagement_milestones").select("*").eq("engagement_id", engagement.id).order("sequence"),
    resolveEngagementOpportunity(db,engagement),
    engagement.project_id ? client.from("projects").select("id,name").eq("id", engagement.project_id).maybeSingle() : null,
  ]);
  const definition = ENGAGEMENT_TYPES[engagement.engagement_type];
  const active = definition.services.filter(service => engagement.service_codes.includes(service));
  const parent = engagement.opportunity_id && opportunity?.data
    ? { name: opportunity.data.name, href: "/bd/opportunities/" + opportunity.data.id }
    : project?.data ? { name: project.data.name, href: "/projects/" + project.data.id } : null;
  const associatedProject = project?.data?.id ?? opportunity?.data?.project_id;
  const progress = engagementProgress([...active], milestones.data ?? []);
  const links: Partial<Record<keyof typeof SERVICE_LABELS, { label: string; href: string }>> = {
    commercial: { label: "Manage professional service fees", href: "/bd/engagements/" + engagement.id + "/fees" },
    feasibility: { label: "Open site feasibility review", href: "/bd/engagements/" + engagement.id + "/feasibility" },
    engineering: { label: "Open engineering register", href: "/bd/engagements/" + engagement.id + "/engineering" },
    production: { label: "Open drawing production", href: "/bd/engagements/" + engagement.id + "/engineering" },
    sourcing: opportunity?.data ? { label: "Open opportunity sourcing", href: "/bd/opportunities/" + opportunity.data.id + "/sourcing" } : undefined,
    permitting: { label: "Open permit register", href: "/bd/engagements/" + engagement.id + "/permits" },
    oversight: { label: "Open owner oversight", href: "/bd/engagements/" + engagement.id + "/oversight" },
    construction: associatedProject ? { label: "Open project dashboard", href: "/projects/" + associatedProject } : undefined,
    reporting: associatedProject ? { label: "Open construction reports", href: "/projects/" + associatedProject + "/reports" } : undefined,
  };
  return (
    <main className="space-y-5">
      <header className="space-y-2">
        <Link className="text-sm underline" href="/bd/engagements">Back to engagements</Link>
        <h1 className="text-3xl font-semibold">{parent?.name ?? definition.label}</h1>
        <p>{definition.label} / {OPERATING_COMPANIES[engagement.operating_company]}</p>
        <p className="text-sm text-muted-foreground">Delivery lead {engagement.delivery_lead ?? "Unassigned"}</p>
        <div className="flex flex-wrap gap-4 text-sm">
          {parent && <Link className="underline" href={parent.href}>Open linked record</Link>}
          {engagement.scope_source && <a className="underline" href={engagement.scope_source}>Contracted scope source</a>}
        </div>
      </header>
      {engagement.engagement_type === "rapid_precon" && <RapidCommandCenter engagement={engagement} opportunity={opportunity.data} opportunityError={!!opportunity.error} projectId={associatedProject ?? null} />}
      <PackageScope engagement={engagement} />
      {engagement.engagement_type==="rapid_precon"&&active.includes("sourcing")&&<Link className="inline-block rounded border px-4 py-2 text-sm" href={"/bd/engagements/"+engagement.id+"/preaward-sourcing"}>Pre-award procurement and EPC comparison</Link>}
      {engagement.engagement_type==="rapid_precon"&&<Link className="inline-block rounded border px-4 py-2 text-sm" href={"/bd/engagements/"+engagement.id+"/precon-schedule"}>Integrated pre-award schedule</Link>}
      {active.some(service=>service==="sourcing"||service==="reporting")&&<Link className="inline-block rounded border px-4 py-2 text-sm" href={"/bd/engagements/"+engagement.id+"/handoff"}>Pre-award finance and handoff</Link>}
      <Card title="Engagement progress">
        {milestones.error ? <Empty>Milestone status is unavailable.</Empty> : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <strong>{progress.completed} of {progress.total} milestones verified</strong>
              {!!progress.blocked && <span className="text-destructive">{progress.blocked} blocked</span>}
            </div>
            <progress className="h-2 w-full accent-primary" aria-label="Verified milestones"
              value={progress.completed} max={Math.max(1, progress.total)} />
          </div>
        )}
      </Card>
      <nav aria-label="Engagement services" className="flex flex-wrap gap-2">
        {active.map(service => <a key={service} href={"#service-" + service} className="rounded-md border px-3 py-2 text-sm hover:bg-muted">
          {SERVICE_LABELS[service]}
        </a>)}
      </nav>
      {active.map(service => (
        <section key={service} id={"service-" + service} className="scroll-mt-20">
          <Card title={SERVICE_LABELS[service]}>
            <div className="space-y-3">
              {links[service] && <Link className="text-sm underline" href={links[service]!.href}>{links[service]!.label}</Link>}
              {service==="permitting"&&<Link className="block text-sm underline" href={"/bd/engagements/"+engagement.id+"/interconnection"}>Open interconnection workspace</Link>}
              {service==="permitting"&&<Link className="block text-sm underline" href={"/bd/engagements/"+engagement.id+"/requirements"}>Reusable requirement templates</Link>}
              {(milestones.data ?? []).filter(row => row.service_code === service).map(row => <Milestone key={row.milestone_key} row={row} />)}
            </div>
          </Card>
        </section>
      ))}
      <details className="rounded-lg border bg-card p-4 text-sm">
        <summary className="cursor-pointer font-semibold">Workspace settings</summary>
        <div className="pt-3"><ActionForm action={saveEngagementSettings.bind(null, engagement.id)} submitLabel="Save service selections">
          <EngagementSettingsFields settings={engagement} />
        </ActionForm></div>
      </details>
    </main>
  );
}

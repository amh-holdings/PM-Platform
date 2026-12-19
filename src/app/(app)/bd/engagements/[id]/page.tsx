import Link from "next/link";
import { ArrowLeft, ArrowUpRight, Building2, ClipboardList, FileText, LayoutDashboard, Settings2 } from "lucide-react";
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

export default async function EngagementDashboard({ params, searchParams }: { params: { id: string }; searchParams: { view?: string } }) {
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
  const isRapid = engagement.engagement_type === "rapid_precon";
  const path = "/bd/engagements/" + engagement.id;
  const tabs = [
    { key: "overview", label: "Overview", icon: LayoutDashboard },
    { key: "scope", label: "Scope & packages", icon: FileText },
    { key: "milestones", label: "Milestones", icon: ClipboardList },
    { key: "settings", label: "Settings", icon: Settings2 },
  ];
  const view = tabs.some(tab => tab.key === searchParams.view) ? searchParams.view : "overview";
  const milestonePanel = (
    <div className="space-y-5">
      <Card title="Engagement progress">
        {milestones.error ? <Empty>Milestone status is unavailable.</Empty> : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <strong>{progress.completed} of {progress.total} milestones verified</strong>
              {!!progress.blocked && <span className="text-destructive">{progress.blocked} blocked</span>}
            </div>
            <progress className="h-2 w-full accent-primary" aria-label="Verified milestones" value={progress.completed} max={Math.max(1, progress.total)} />
          </div>
        )}
      </Card>
      <nav aria-label="Engagement services" className="flex flex-wrap gap-2">
        {active.map(service => <a key={service} href={"#service-" + service} className="rounded-md border px-3 py-2 text-sm hover:bg-muted">{SERVICE_LABELS[service]}</a>)}
      </nav>
      {active.map(service => (
        <section key={service} id={"service-" + service} className="scroll-mt-20">
          <Card title={SERVICE_LABELS[service]}>
            <div className="space-y-3">
              {links[service] && <Link className="text-sm underline" href={links[service]!.href}>{links[service]!.label}</Link>}
              {service==="permitting"&&<Link className="block text-sm underline" href={path+"/interconnection"}>Open interconnection workspace</Link>}
              {service==="permitting"&&<Link className="block text-sm underline" href={path+"/requirements"}>Reusable requirement templates</Link>}
              {(milestones.data ?? []).filter(row => row.service_code === service).map(row => <Milestone key={row.milestone_key} row={row} />)}
            </div>
          </Card>
        </section>
      ))}
    </div>
  );
  const settingsForm = <ActionForm action={saveEngagementSettings.bind(null, engagement.id)} submitLabel="Save service selections"><EngagementSettingsFields settings={engagement} /></ActionForm>;
  const handoffLink = active.some(service=>service==="sourcing"||service==="reporting");
  if (isRapid) return (
    <main className="mx-auto max-w-[1500px] space-y-6 pb-8">
      <header className="space-y-4">
        <Link className="inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground" href="/bd/engagements"><ArrowLeft className="h-4 w-4"/>Engagements</Link>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-muted-foreground"><span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-700 dark:bg-slate-800 dark:text-slate-200">Rapid Precon</span><span>{OPERATING_COMPANIES[engagement.operating_company]}</span></div>
            <h1 className="break-words text-3xl font-semibold tracking-tight sm:text-4xl">{parent?.name ?? definition.label}</h1>
            <p className="text-sm text-muted-foreground">Delivery lead <span className="font-medium text-foreground">{engagement.delivery_lead ?? "Unassigned"}</span></p>
          </div>
          <div className="flex flex-wrap gap-2 text-sm">
            {opportunity.data&&<Link className="inline-flex items-center gap-2 rounded-lg border bg-card px-3 py-2 font-medium hover:bg-muted" href={"/bd/opportunities/"+opportunity.data.id}>Opportunity <ArrowUpRight className="h-4 w-4 text-muted-foreground"/></Link>}
            {associatedProject&&<Link className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 font-medium text-primary-foreground hover:opacity-90" href={"/projects/"+associatedProject}><Building2 className="h-4 w-4"/>PM project <ArrowUpRight className="h-4 w-4"/></Link>}
          </div>
        </div>
      </header>
      <nav aria-label="Project workspace" className="flex flex-wrap gap-x-2 gap-y-1 border-b">
        {tabs.map(({key,label,icon:Icon})=><Link key={key} href={key==="overview"?path:path+"?view="+key} aria-current={view===key?"page":undefined} className={`inline-flex items-center gap-2 border-b-2 px-3 py-3 text-sm font-medium transition-colors ${view===key?"border-sky-600 text-sky-700 dark:border-sky-400 dark:text-sky-300":"border-transparent text-muted-foreground hover:text-foreground"}`}><Icon className="h-4 w-4"/>{label}</Link>)}
      </nav>
      {view==="overview"&&<RapidCommandCenter engagement={engagement} opportunity={opportunity.data} opportunityError={!!opportunity.error} projectId={associatedProject??null} progress={progress} progressError={!!milestones.error}/>}
      {view==="scope"&&<div className="space-y-4"><div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4"><div><h2 className="font-semibold">Contract and service scope</h2><p className="text-sm text-muted-foreground">Review agreement requirements and approved package history.</p></div><div className="flex flex-wrap items-center gap-3 text-sm">{engagement.scope_source&&<a className="underline" href={engagement.scope_source}>Contracted scope source</a>}<Link className="rounded-lg bg-primary px-3 py-2 font-medium text-primary-foreground" href={path+"/contract-intake"}>Contract intake</Link></div></div><PackageScope engagement={engagement}/></div>}
      {view==="milestones"&&milestonePanel}
      {view==="settings"&&<Card title="Workspace settings">{settingsForm}</Card>}
    </main>
  );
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
      <PackageScope engagement={engagement} />
      {handoffLink&&<Link className="inline-block rounded border px-4 py-2 text-sm" href={path+"/handoff"}>Pre-award finance and handoff</Link>}
      {milestonePanel}
      <details className="rounded-lg border bg-card p-4 text-sm">
        <summary className="cursor-pointer font-semibold">Workspace settings</summary>
        <div className="pt-3">{settingsForm}</div>
      </details>
    </main>
  );
}

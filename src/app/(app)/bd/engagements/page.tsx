import Link from "next/link";
import { bdClient } from "@/lib/bd-db";
import { ENGAGEMENT_TYPES, OPERATING_COMPANIES } from "@/lib/service-engagements";
import { createClient } from "@/lib/supabase/server";
import { ActionForm } from "../_components/action-form";
import { Card, Empty } from "../_components/fields";
import { createEngagement } from "./actions";
import { EngagementSettingsFields } from "./settings-fields";

export default async function EngagementsPage({ searchParams }: { searchParams: { parent?: string } }) {
  const supabase = createClient(), db = bdClient(supabase);
  const [engagements, opportunities, projects] = await Promise.all([
    db.from("service_engagements").select("*").order("updated_at", { ascending: false }).limit(300),
    db.from("bd_opportunities").select("id,name,project_id").order("name").limit(1000),
    supabase.from("projects").select("id,name").order("name").limit(1000),
  ]);
  const opportunityNames = new Map((opportunities.data ?? []).map(row => [row.id, row.name]));
  const projectNames = new Map((projects.data ?? []).map(row => [row.id, row.name]));
  const usedProjects = new Set((engagements.data??[]).flatMap(row=>row.project_id?[row.project_id]:(opportunities.data??[]).filter(o=>o.id===row.opportunity_id&&o.project_id).map(o=>o.project_id!)));
  const used = new Set((engagements.data ?? []).map(row => row.opportunity_id ? "opportunity/" + row.opportunity_id : "project/" + row.project_id));
  return (
    <div className="space-y-6">
      <header><Link href="/bd/engagements/catalog" className="text-sm underline">Service catalog</Link><Link href="/bd/engagements/packages" className="ml-4 text-sm underline">Service packages</Link><h1 className="text-2xl font-semibold">Engagements</h1><p className="mt-1 text-sm text-muted-foreground">Internal delivery workspaces for existing opportunities and projects.</p></header>
      {engagements.error ? <Card><Empty>Engagement workspaces are unavailable.</Empty></Card> : <>
        <Card title="Delivery workspaces">
          {!!engagements.data.length ? <ul className="divide-y">
            {engagements.data.map(row => (
              <li key={row.id} className="flex flex-wrap justify-between gap-2 py-3 text-sm">
                <Link className="font-medium text-primary underline" href={"/bd/engagements/" + row.id}>
                  {(row.opportunity_id ? opportunityNames.get(row.opportunity_id) : projectNames.get(row.project_id!)) ?? "Linked record"}
                </Link>
                <span className="text-muted-foreground">{ENGAGEMENT_TYPES[row.engagement_type].label} / {OPERATING_COMPANIES[row.operating_company]}</span>
              </li>
            ))}
          </ul> : <Empty>No configured engagement workspaces.</Empty>}
        </Card>
        <Card title="Configure an engagement">
          <ActionForm action={createEngagement} submitLabel="Create engagement workspace">
            <label className="block">Opportunity or project
              <select name="parent" className="mt-1 block w-full rounded border bg-background p-2 text-sm"
                defaultValue={searchParams.parent ?? ""} required>
                <option value="">Choose an existing record</option>
                <optgroup label="Opportunities">{(opportunities.data ?? []).filter(row => !used.has("opportunity/" + row.id)&&(!row.project_id||!usedProjects.has(row.project_id)))
                  .map(row => <option key={row.id} value={"opportunity/" + row.id}>{row.name}</option>)}</optgroup>
                <optgroup label="Projects">{(projects.data ?? []).filter(row => !used.has("project/" + row.id)&&!usedProjects.has(row.id))
                  .map(row => <option key={row.id} value={"project/" + row.id}>{row.name}</option>)}</optgroup>
              </select>
            </label>
            <EngagementSettingsFields />
          </ActionForm>
        </Card>
      </>}
    </div>
  );
}

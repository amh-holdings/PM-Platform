import Link from "next/link";
import { bdClient } from "@/lib/bd-db";
import { createClient } from "@/lib/supabase/server";
import { ActionForm } from "../../_components/action-form";
import { Card, Empty, Field } from "../../_components/fields";
import { createPackage } from "../package-actions";

const control = "block w-full rounded-md border bg-background p-2 text-sm";

export default async function PackagesPage() {
  const db = bdClient(createClient());
  const [packages, catalog] = await Promise.all([
    db.from("service_package_versions").select("*").order("created_at",{ascending:false}),
    db.from("service_catalog_versions").select("*").order("name"),
  ]);
  return <main className="space-y-5">
    <Link href="/bd/engagements" className="text-sm underline">Engagements</Link>
    <h1 className="text-2xl font-semibold">Service packages</h1>
    <Card title="Draft package versions">
      {packages.error || catalog.error ? <Empty>Package library unavailable.</Empty> :
        !packages.data.length ? <Empty>No draft packages. Create a version from reviewed catalog modules.</Empty> :
        packages.data.map(pkg => <article key={pkg.id} className="space-y-2 rounded-md border p-3">
          <h2 className="font-semibold">{pkg.name} · {pkg.revision}</h2>
          <p className="text-sm text-muted-foreground">{pkg.operating_company} · {pkg.audience}</p>
          <p className="whitespace-pre-wrap text-sm">{pkg.scope_note}</p>
          <ul className="list-inside list-disc text-sm">{catalog.data.filter(m=>pkg.module_ids.includes(m.id)||pkg.optional_module_ids.includes(m.id)).map(m=>
            <li key={m.id}>{m.name} ({m.revision}){pkg.optional_module_ids.includes(m.id) && " · Optional"}
            {pkg.module_plan?.find(p=>p.module_id===m.id)?.planning_hours!=null&&" · "+pkg.module_plan.find(p=>p.module_id===m.id)!.planning_hours+" planning hours"}</li>)}</ul>
        </article>)}
    </Card>
    {!catalog.error && !packages.error && <Card title="Create draft package version">
      <p className="text-sm text-muted-foreground">Use a new revision for subsequent changes. Scope review does not activate a fee or authorize production.</p>
      {!catalog.data.length ? <Link href="/bd/engagements/catalog" className="underline">Create reviewed catalog modules first</Link> :
      <ActionForm action={createPackage} submitLabel="Save draft package">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Company" htmlFor="company" required><select id="company" name="company" className={control}><option>AMH</option><option>AHC</option></select></Field>
          <Field label="Audience" htmlFor="audience" required><select id="audience" name="audience" className={control}><option value="either">Either</option><option value="epc">EPC</option><option value="developer">Developer</option></select></Field>
          <Field label="Package name" htmlFor="name" required><input id="name" name="name" required maxLength={150} className={control}/></Field>
          <Field label="Revision" htmlFor="revision" required><input id="revision" name="revision" required maxLength={50} className={control}/></Field>
        </div>
        <Field label="Draft scope and dependencies" htmlFor="scope_note" required><textarea id="scope_note" name="scope_note" required maxLength={5000} className={control}/></Field>
        <div className="divide-y">{catalog.data.map(m=><div key={m.id} className="space-y-2 py-2 text-sm">
          <div className="grid gap-1 sm:grid-cols-[1fr_auto_auto]">
            <span>{m.operating_company} · {m.name} ({m.revision})</span>
            <label><input type="checkbox" name="module" value={m.id}/> Required</label>
            <label><input type="checkbox" name="addon" value={m.id}/> Optional</label>
          </div>
          <details className="rounded border p-2"><summary className="cursor-pointer">Configure milestone and dependencies</summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              <label>Milestone label<input name={"label_"+m.id} className={control} maxLength={180} placeholder={m.name}/></label>
              <label>Planning hours<input name={"hours_"+m.id} type="number" min="0" step=".01" className={control} placeholder={m.planning_hours?.toString()??"Unknown"}/></label>
              <label>Due days from scope start<input name={"due_"+m.id} type="number" min="0" max="3650" className={control}/></label>
            </div>
            <label className="block mt-2">Prerequisite module revisions<select className={control} name={"depends_"+m.id} multiple>
            {catalog.data.filter(other=>other.operating_company===m.operating_company&&other.id!==m.id).map(other=><option key={other.id} value={other.id}>{other.name} ({other.revision})</option>)}
            </select></label>
          </details>
        </div>)}</div>
      </ActionForm>}
    </Card>}
  </main>;
}

import Link from "next/link";
import { bdClient } from "@/lib/bd-db";
import { OPERATING_COMPANIES, SERVICE_LABELS } from "@/lib/service-engagements";
import { createClient } from "@/lib/supabase/server";
import { ActionForm } from "../../_components/action-form";
import { Card, Empty, Field } from "../../_components/fields";
import { addCatalogVersion } from "../fee-actions";

const control = "block w-full rounded-md border bg-background p-2 text-sm";

export default async function ServiceCatalogPage() {
  const result = await bdClient(createClient()).from("service_catalog_versions").select("*")
    .order("created_at", { ascending: false }).limit(250);
  return <div className="space-y-5">
    <header><Link href="/bd/engagements" className="text-sm underline">Engagements</Link>
      <h1 className="mt-2 text-2xl font-semibold">Service catalog</h1>
    </header>
    <Card title="Reviewed scope versions">
      {result.error ? <Empty>Catalog unavailable.</Empty> : !result.data.length ? <Empty>No reviewed catalog versions.</Empty> :
        <div className="space-y-3">{result.data.map(item => <details key={item.id} className="rounded border p-3 text-sm">
          <summary className="cursor-pointer font-semibold">{item.name} / {item.revision}</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <p>{OPERATING_COMPANIES[item.operating_company]} / {SERVICE_LABELS[item.service_code]}</p>
            <p>Planning hours {item.planning_hours ?? "Unverified"}</p>
            {[["Scope", item.scope], ["Inclusions", item.inclusions], ["Exclusions", item.exclusions], ["Deliverables", item.deliverables]]
              .map(([label, value]) => <div key={label}><strong>{label}</strong><p className="whitespace-pre-wrap">{value}</p></div>)}
            <a className="underline" href={item.evidence_url}>Scope evidence</a>
          </div>
        </details>)}</div>}
    </Card>
    {!result.error && <Card title="Add reviewed catalog version">
      <ActionForm action={addCatalogVersion} submitLabel="Save catalog version">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Operating company" htmlFor="operating_company" required>
            <select id="operating_company" name="operating_company" className={control} required>
              <option value="">Choose operating company</option>
              {Object.entries(OPERATING_COMPANIES).map(([key,value])=><option key={key} value={key}>{value}</option>)}
            </select>
          </Field>
          <Field label="Service category" htmlFor="service_code" required>
            <select id="service_code" name="service_code" className={control} required>
              <option value="">Choose service category</option>
              {Object.entries(SERVICE_LABELS).map(([key,value])=><option key={key} value={key}>{value}</option>)}
            </select>
          </Field>
          <Field label="Name" htmlFor="name" required><input id="name" name="name" className={control} required maxLength={150} /></Field>
          <Field label="Revision" htmlFor="revision" required><input id="revision" name="revision" className={control} required maxLength={50} /></Field>
          {[["scope","Scope"],["inclusions","Inclusions"],["exclusions","Exclusions"],["deliverables","Deliverables"]].map(([key,label])=>
            <Field key={key} label={label} htmlFor={key} required><textarea id={key} name={key} className={control} required maxLength={5000} /></Field>,
          )}
          <Field label="Planning labor hours" htmlFor="planning_hours"><input id="planning_hours" name="planning_hours" type="number" step=".01" min="0" className={control} /></Field>
          <Field label="Scope evidence URL" htmlFor="evidence_url" required>
            <input id="evidence_url" name="evidence_url" type="url" className={control} required maxLength={1000} />
          </Field>
        </div>
      </ActionForm>
    </Card>}
  </div>;
}

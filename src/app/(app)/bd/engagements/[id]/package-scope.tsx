import Link from "next/link";
import { bdClient } from "@/lib/bd-db";
import { createClient } from "@/lib/supabase/server";
import type { ServiceEngagement } from "@/lib/service-engagements";
import { ActionForm } from "../../_components/action-form";
import { Card, Empty } from "../../_components/fields";
import { reviewPackageScope } from "../package-actions";

const control = "mt-1 block w-full rounded-md border bg-background p-2 text-sm";

export default async function PackageScope({engagement}: {engagement: ServiceEngagement}) {
  const db = bdClient(createClient());
  const [packages, scopes, catalog] = await Promise.all([
    db.from("service_package_versions").select("*").eq("operating_company",engagement.operating_company).order("created_at",{ascending:false}),
    db.from("service_package_scopes").select("*").eq("engagement_id",engagement.id).order("created_at",{ascending:false}),
    db.from("service_catalog_versions").select("*").eq("operating_company",engagement.operating_company),
  ]);
  if(packages.error || scopes.error || catalog.error) return <Card title="Package scope"><Empty>Package scope unavailable.</Empty></Card>;
  const modules = new Map(catalog.data.map(m=>[m.id,m]));
  const available = packages.data.filter(pkg=>pkg.module_ids.every(id=>engagement.service_codes.includes(modules.get(id)!.service_code)));
  return <Card title="Package scope history">
    <Link href="/bd/engagements/packages" className="text-sm underline">Manage package versions</Link>
    {scopes.data.length===0 && <Empty>No reviewed package scopes.</Empty>}
    {scopes.data.map(scope=>{
      const pkg = packages.data.find(p=>p.id===scope.package_version_id);
      return <article key={scope.id} className="space-y-2 rounded-md border p-3 text-sm">
        <h3 className="font-semibold">{pkg?.name} · Scope {scope.revision}</h3>
        <p>{scope.purpose} · Package revision {pkg?.revision} · {scope.created_at.slice(0,10)}</p>
        <p className="whitespace-pre-wrap">{pkg?.scope_note}</p>
        <ul className="list-inside list-disc">{[...(pkg?.module_ids??[]),...scope.selected_addons].map(id=><li key={id}>{modules.get(id)?.name} ({modules.get(id)?.revision})</li>)}</ul>
        <a className="underline" href={scope.review_source}>Scope review evidence</a>
      </article>;
    })}
    {!available.length ? <Empty>No compatible package versions. Enable the required service categories or configure a matching package.</Empty> :
      available.map(pkg=><details key={pkg.id} className="rounded-md border p-3 text-sm">
        <summary className="cursor-pointer">Review {pkg.name} · {pkg.revision}</summary>
        <ActionForm action={reviewPackageScope.bind(null,engagement.id)} submitLabel="Freeze reviewed scope">
          <input type="hidden" name="package" value={pkg.id}/>
          <p className="mt-2 whitespace-pre-wrap">{pkg.scope_note}</p>
          <p>Required modules: {pkg.module_ids.map(id=>modules.get(id)?.name).join(", ")}</p>
          {pkg.optional_module_ids.filter(id=>engagement.service_codes.includes(modules.get(id)!.service_code)).map(id=><label key={id} className="block"><input type="checkbox" name="addon" value={id}/> {modules.get(id)?.name}</label>)}
          <label className="block">Scope revision<input name="revision" required maxLength={50} className={control}/></label>
          <label className="block">Purpose<select name="purpose" className={control}><option value="initial">Initial</option><option value="upgrade">Upgrade</option><option value="amendment">Amendment</option><option value="independent">Independent scope</option></select></label>
          <label className="block">Review evidence URL<input name="review_source" type="url" required className={control}/></label>
          <p className="text-muted-foreground">Existing fee, contract, deposit and production approvals still apply.</p>
        </ActionForm>
      </details>)}
  </Card>;
}

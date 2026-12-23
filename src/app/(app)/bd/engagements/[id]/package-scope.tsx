import Link from "next/link";
import { bdClient } from "@/lib/bd-db";
import {formatCurrency} from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import type { ServiceEngagement } from "@/lib/service-engagements";
import { ActionForm } from "../../_components/action-form";
import { Card, Empty } from "../../_components/fields";
import { reviewPackageScope,updateScopeWork } from "../package-actions";

const control = "mt-1 block w-full rounded-md border bg-background p-2 text-sm";

export default async function PackageScope({engagement, mode="all"}: {engagement: ServiceEngagement; mode?: "all"|"current"|"history"}) {
  const db = bdClient(createClient());
  const [packages, scopes, catalog, fees] = await Promise.all([
    db.from("service_package_versions").select("*").eq("operating_company",engagement.operating_company).order("created_at",{ascending:false}),
    db.from("service_package_scopes").select("*").eq("engagement_id",engagement.id).order("created_at",{ascending:false}),
    db.from("service_catalog_versions").select("*").eq("operating_company",engagement.operating_company),
    mode==="current"?db.from("service_fee_revisions").select("scope_id,status,fee_cents,revision,purpose").eq("engagement_id",engagement.id).neq("status","superseded"):null,
  ]);
  if(packages.error || scopes.error || catalog.error || fees?.error) return <Card title="Package scope"><Empty>Package scope unavailable.</Empty></Card>;
  const work=scopes.data.length?await db.from("service_scope_work").select("*").in("scope_id",scopes.data.map(scope=>scope.id)):null;
  if(work?.error)return <Card title="Package scope"><Empty>Scope delivery records unavailable.</Empty></Card>;
  const modules = new Map(catalog.data.map(m=>[m.id,m]));
  const available = packages.data.filter(pkg=>pkg.module_ids.every(id=>modules.get(id)&&engagement.service_codes.includes(modules.get(id)!.service_code)));
  const currentScopes=scopes.data.filter((scope,index)=>index===0||scope.purpose==="independent"||fees?.data?.some(fee=>fee.scope_id===scope.id));
  return <Card title={mode==="current"?"Reviewed package basis":"Package scope history"}>
    <Link href="/bd/engagements/packages" className="text-sm underline">Manage package versions</Link>
    {scopes.data.length===0 && <Empty>No reviewed package scopes.</Empty>}
    {(mode==="current"?currentScopes:scopes.data).map(scope=>{
      const pkg = packages.data.find(p=>p.id===scope.package_version_id);
      return <article key={scope.id} className="space-y-2 rounded-md border p-3 text-sm">
        <h3 className="font-semibold">{pkg?.name} · Scope {scope.revision}</h3>
        <p>{scope.purpose} · Package revision {pkg?.revision} · {scope.created_at.slice(0,10)}</p>
        <p className="whitespace-pre-wrap">{pkg?.scope_note}</p>
        <div className="space-y-2">{[...(pkg?.module_ids??[]),...scope.selected_addons].map(id=>{const item=modules.get(id);return item?<details key={id} className="rounded border p-2"><summary className="cursor-pointer font-medium">{item.name} · {item.revision}</summary><dl className="mt-2 space-y-2">{[["Service scope",item.scope],["Included services",item.inclusions],["Deliverables",item.deliverables],["Exclusions",item.exclusions],["Catalog planning hours",item.planning_hours??"Unknown"]].map(([label,value])=><div key={label}><dt className="text-xs font-semibold text-muted-foreground">{label}</dt><dd className="whitespace-pre-wrap">{value}</dd></div>)}</dl><a className="mt-2 block underline" href={item.evidence_url}>Catalog evidence</a></details>:<p key={id}>Catalog version unavailable.</p>;})}</div>
        {mode==="current"&&<div className="rounded bg-muted/30 p-3"><p className="text-xs font-semibold text-muted-foreground">Scope-linked fee revisions</p>{fees?.data?.filter(fee=>fee.scope_id===scope.id).length?fees.data.filter(fee=>fee.scope_id===scope.id).map(fee=><p key={fee.revision} className="mt-1">{fee.revision} · {formatCurrency(Number(fee.fee_cents)/100)} · {fee.status}</p>):<p className="mt-1">Pricing pending</p>}<Link className="mt-1 block underline" href={`/bd/engagements/${engagement.id}/fees`}>Review pricing and approved commitments</Link></div>}
        <a className="underline" href={scope.review_source}>Scope review evidence</a>
        {(work?.data??[]).filter(row=>row.scope_id===scope.id).map(row=><details key={row.module_id} className="rounded border p-2">
          <summary className="cursor-pointer"><strong>{row.label}</strong> · {row.status} · {row.due_on??"Due unknown"} · {row.responsible_party??"Unassigned"}</summary>
          <p>Planning hours {row.planning_hours??"Unknown"} · Prerequisites {row.dependency_ids.map(id=>modules.get(id)?.name).join(", ")||"None"}</p>
          {row.status==="verified"?<a className="underline" href={row.evidence_url!}>Verified evidence</a>:
          <ActionForm action={updateScopeWork.bind(null,engagement.id,scope.id,row.module_id)} submitLabel="Save module work">
            <div className="grid gap-2 sm:grid-cols-2">
              <label>Status<select name="status" className={control} defaultValue={row.status}>{["planned","working","blocked","verified"].map(status=><option key={status}>{status}</option>)}</select></label>
              <label>Responsible party<input name="responsible_party" className={control} defaultValue={row.responsible_party??""}/></label>
              <label>Due date<input name="due_on" type="date" className={control} defaultValue={row.due_on??""}/></label>
              <label>Evidence URL<input name="evidence_url" type="url" className={control} defaultValue={row.evidence_url??""}/></label>
            </div>
            <label>Work note<textarea name="note" className={control} defaultValue={row.note??""}/></label>
          </ActionForm>}
        </details>)}
      </article>;
    })}
    {mode!=="history"&&(!available.length ? <Empty>No compatible package versions. Enable the required service categories or configure a matching package.</Empty> :
      available.map(pkg=><details key={pkg.id} className="rounded-md border p-3 text-sm">
        <summary className="cursor-pointer">Review {pkg.name} · {pkg.revision}</summary>
        <ActionForm action={reviewPackageScope.bind(null,engagement.id)} submitLabel="Freeze reviewed scope">
          <input type="hidden" name="package" value={pkg.id}/>
          <p className="mt-2 whitespace-pre-wrap">{pkg.scope_note}</p>
          <p>Required modules: {pkg.module_ids.map(id=>modules.get(id)?.name).join(", ")}</p>
          {pkg.optional_module_ids.filter(id=>modules.get(id)&&engagement.service_codes.includes(modules.get(id)!.service_code)).map(id=><label key={id} className="block"><input type="checkbox" name="addon" value={id}/> {modules.get(id)?.name}</label>)}
          <label className="block">Delivery start (optional)<input name="delivery_start" type="date" className={control}/></label>
          <label className="block">Scope revision<input name="revision" required maxLength={50} className={control}/></label>
          <label className="block">Purpose<select name="purpose" className={control}><option value="initial">Initial</option><option value="upgrade">Upgrade</option><option value="amendment">Amendment</option><option value="independent">Independent scope</option></select></label>
          <label className="block">Review evidence URL<input name="review_source" type="url" required className={control}/></label>
          <p className="text-muted-foreground">Existing fee, contract, deposit and production approvals still apply.</p>
        </ActionForm>
      </details>))}
  </Card>;
}

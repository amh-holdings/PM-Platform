import {FeasibilityContext} from "../../../_components/feasibility-context";
import Link from "next/link";
import {QuantityAssembly} from "./quantity-assembly";
import {AssemblyLibrary} from "./assembly-library";
import {SourceLibrary} from "./source-library";
import { notFound } from "next/navigation";

import { SCOPE_BY_CODE } from "@/lib/geo/scopes";
import { createClient } from "@/lib/supabase/server";
import { takeoffClient } from "@/lib/takeoff-db";
import { loadSizeRules } from "@/lib/takeoff-rules";
import { can } from "@/lib/roles";
import { getEffectiveRole } from "@/lib/roles-server";
import { Card, Empty } from "../../../_components/fields";
import { TakeoffTable, type TakeoffRow } from "./takeoff-table";
import { SizeEstimateForm } from "./size-estimate-form";
import { crossChecks, type DocFacts } from "@/lib/takeoff-checks";
import { formatQuantity } from "@/lib/takeoff";

export const metadata = { title: "Takeoff - Business Development" };

export default async function TakeoffPage({ params }: { params: { id: string } }) {
  const db = takeoffClient(createClient());

  const { data: opp } = await db.from("bd_opportunities").select("id, name, size_mw_dc").eq("id", params.id).maybeSingle();
  if (!opp) notFound();

  const [items, sources, sizeRules, { effective }] = await Promise.all([
    db
      .from("takeoff_items")
      .select("*")
      .eq("opportunity_id", opp.id)
      .order("is_pay_item", { ascending: false })
      .order("label"),
    db.from("takeoff_sources").select("*").eq("opportunity_id", opp.id).order("created_at", { ascending: false }),
    loadSizeRules(db),
    getEffectiveRole(),
  ]);
  const layerIds = Array.from(
    new Set((items.data ?? []).map((i) => i.layer_id).filter((id): id is string => !!id)),
  );
  const layers = layerIds.length
    ? await db.from("takeoff_layers").select("id, name, cad_layer").in("id", layerIds)
    : { data: [] as { id: string; name: string; cad_layer: string | null }[] };

  // Before 0096 is applied the tables do not exist; say so instead of showing an empty page.
  const notReady = !!items.error && /takeoff_items|does not exist|schema cache/i.test(items.error.message);

  // Bid sheet order: C-3, C-6, C-7 ... C-17, then anything without a code.
  const codeOrder = (code: string | null | undefined) => {
    const m = /^([A-Z])-(\d+)/.exec(code ?? "");
    return m ? m[1].charCodeAt(0) * 1000 + Number(m[2]) : 1_000_000;
  };
  const layerById = new Map((layers.data ?? []).map((l) => [l.id, l]));
  const rows: TakeoffRow[] = [...(items.data ?? [])]
    .sort(
      (a, b) =>
        codeOrder(SCOPE_BY_CODE.get(a.scope_code)?.bidCode) - codeOrder(SCOPE_BY_CODE.get(b.scope_code)?.bidCode) ||
        Number(b.derived_quantity ?? 0) - Number(a.derived_quantity ?? 0),
    )
    .map((i) => {
    const layer = i.layer_id ? layerById.get(i.layer_id) : undefined;
    return {
      id: i.id,
      label: i.label,
      unit: i.unit,
      derived_quantity: i.derived_quantity,
      previous_derived_quantity: i.previous_derived_quantity,
      manual_override: i.manual_override,
      override_reason: i.override_reason,
      quantity: i.quantity,
      is_pay_item: i.is_pay_item,
      computation: i.computation,
      bidCode: SCOPE_BY_CODE.get(i.scope_code)?.bidCode ?? null,
      bidUnit: SCOPE_BY_CODE.get(i.scope_code)?.bidUnit ?? null,
      layerName: layer?.name ?? null,
      cadLayer: layer?.cad_layer ?? null,
      needs_review: i.needs_review === true,
    };
  });

  // The same fact from every source that states it: bid record, PVsyst, drawings, size estimate.
  const checks = crossChecks({
    bidMwDc: opp.size_mw_dc == null ? null : Number(opp.size_mw_dc),
    docs: (sources.data ?? [])
      .filter((s) => !s.doc_superseded_by && s.doc_facts)
      .map((s) => ({ file: s.file_name, facts: s.doc_facts as DocFacts })),
    items: (items.data ?? []).map((i) => {
      const c = (i.computation ?? {}) as { source_file?: string; method?: string };
      return { scope_code: i.scope_code, derived_quantity: i.derived_quantity, file: c.source_file ?? null, method: c.method ?? null };
    }),
  });
  const proposedCount = rows.filter((r) => r.is_pay_item && r.needs_review).length;

  return (
    <div className="space-y-6">
      <header><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Quantity development</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Takeoff workspace</h1><p className="mt-1 text-sm text-muted-foreground">Verify source drawings, quantities and manual overrides before refreshing the estimate.</p></header>
    <FeasibilityContext opportunityId={opp.id}/>
      <section className="grid grid-cols-2 gap-4 rounded-2xl border border-border bg-card p-4 text-foreground sm:grid-cols-5">{[{label:"Pay items",n:rows.filter(r=>r.is_pay_item&&!r.needs_review).length},{label:"Proposed from drawings",n:proposedCount},{label:"Mapped pay items",n:rows.filter(r=>r.is_pay_item&&r.bidCode).length},{label:"Manual overrides",n:rows.filter(r=>r.manual_override!=null).length},{label:"Source files",n:sources.data?.length??0}].map(x=><div key={x.label}><p className="text-xs uppercase tracking-wider text-muted-foreground">{x.label}</p><p className="mt-1 text-3xl font-semibold tabular-nums">{items.error||sources.error?"-":x.n}</p></div>)}</section>

      {notReady ? (
        <Card>
          <Empty>Takeoff is not set up yet. Run migration 0096_bd_takeoff.sql in the Supabase SQL editor.</Empty>
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3"><span className="text-sm">Upload plan sets once in Documents & RFIs; supported quantities appear here.</span><Link className="text-sm font-semibold text-blue-700 underline dark:text-blue-300" href={"/bd/opportunities/"+opp.id+"/registers?kind=document"}>Open documents</Link></div>

          <details className="rounded-xl border bg-card p-5"><summary className="cursor-pointer text-base font-semibold">Estimate from size</summary><div className="mt-4">
            <SizeEstimateForm
              opportunityId={opp.id}
              mwDc={opp.size_mw_dc == null ? null : Number(opp.size_mw_dc)}
              rules={sizeRules.rules}
              edits={sizeRules.edits}
              canEditRules={can(effective, "editTakeoffRules")}
            />
          </div></details>

          {checks.length > 0 && (
            <Card title="Cross-checks between sources">
              <p className="mb-2 text-xs text-muted-foreground">The same quantity from every document that states it. When they differ, one source is out of date; settle which before pricing.</p>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <tbody>
                    {checks.map((c) => (
                      <tr key={c.key} className="border-t align-top">
                        <td className="px-3 py-2 font-medium">{c.label}</td>
                        <td className="px-3 py-2">
                          {c.values.map((v, i) => (
                            <div key={i} className="text-xs">
                              <span className="tabular-nums font-medium">{c.unit.startsWith("MW") ? `${v.value.toFixed(3)} ${c.unit}` : c.unit === "W" ? `${Math.round(v.value)} W` : formatQuantity(v.value, c.unit)}</span>{" "}
                              <span className="text-muted-foreground">{v.source}</span>
                            </div>
                          ))}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <span className={"rounded px-2 py-0.5 text-xs font-medium " + (c.status === "agree" ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200" : "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200")}>
                            {c.status === "agree" ? "Agree" : `Differ by ${Math.round(c.spread * 100)}%`}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          <SourceLibrary opportunityId={opp.id} measure/>
          <QuantityAssembly/>
          <AssemblyLibrary opportunityId={opp.id}/>
          <Card title="Bid quantities">
            <TakeoffTable opportunityId={opp.id} items={rows} />
          </Card>

        </>
      )}
    </div>
  );
}

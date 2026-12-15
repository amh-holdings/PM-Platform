import { notFound } from "next/navigation";

import { prettyLayerName } from "@/lib/geo/parse";
import { SCOPE_BY_CODE } from "@/lib/geo/scopes";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/format";
import { takeoffClient } from "@/lib/takeoff-db";
import { loadSizeRules } from "@/lib/takeoff-rules";
import { can } from "@/lib/roles";
import { getEffectiveRole } from "@/lib/roles-server";
import { Card, Empty } from "../../../_components/fields";
import { TakeoffTable, type TakeoffRow } from "./takeoff-table";
import { TakeoffUploader } from "./takeoff-uploader";
import { SizeEstimateForm } from "./size-estimate-form";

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
    };
  });

  return (
    <div className="space-y-6">
      <header><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Quantity development</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Takeoff workspace</h1><p className="mt-1 text-sm text-muted-foreground">Verify source drawings, quantities and manual overrides before refreshing the estimate.</p></header>
      <section className="grid grid-cols-2 gap-4 rounded-2xl border border-border bg-card p-4 text-foreground sm:grid-cols-4">{[{label:"Pay items",n:rows.filter(r=>r.is_pay_item).length},{label:"Mapped pay items",n:rows.filter(r=>r.is_pay_item&&r.bidCode).length},{label:"Manual overrides",n:rows.filter(r=>r.manual_override!=null).length},{label:"Source files",n:sources.data?.length??0}].map(x=><div key={x.label}><p className="text-xs uppercase tracking-wider text-muted-foreground">{x.label}</p><p className="mt-1 text-3xl font-semibold tabular-nums">{items.error||sources.error?"-":x.n}</p></div>)}</section>

      {notReady ? (
        <Card>
          <Empty>Takeoff is not set up yet. Run migration 0096_bd_takeoff.sql in the Supabase SQL editor.</Empty>
        </Card>
      ) : (
        <>
          <details className="rounded-xl border bg-card p-5" open={!sources.data?.length}><summary className="cursor-pointer text-base font-semibold">Add site files</summary><div className="mt-4"><TakeoffUploader opportunityId={opp.id} /></div></details>

          <details className="rounded-xl border bg-card p-5"><summary className="cursor-pointer text-base font-semibold">Estimate from size</summary><div className="mt-4">
            <SizeEstimateForm
              opportunityId={opp.id}
              mwDc={opp.size_mw_dc == null ? null : Number(opp.size_mw_dc)}
              rules={sizeRules.rules}
              edits={sizeRules.edits}
              canEditRules={can(effective, "editTakeoffRules")}
            />
          </div></details>

          <Card title="Bid quantities">
            <TakeoffTable opportunityId={opp.id} items={rows} />
          </Card>

          {(sources.data ?? []).length > 0 && (
            <Card title={`Source files (${sources.data!.length})`}>
              <ul className="space-y-2">
                {sources.data!.map((s) => (
                  <li key={s.id} className="text-sm">
                    <span className="font-mono text-xs text-muted-foreground">{s.kind.toUpperCase()}</span>{" "}
                    {["kml", "kmz", "geojson", "shapefile"].includes(s.kind) ? prettyLayerName(s.file_name) : s.file_name}
                    <span className="text-muted-foreground">
                      {" "}
                      &middot; {formatDate(s.created_at)}
                      {s.source_crs_label && <> &middot; {s.source_crs_label}</>}
                    </span>
                    {Array.isArray(s.warnings) &&
                      s.warnings.map((w, i) => (
                        <p key={i} className="mt-0.5 text-xs text-amber-700 dark:text-amber-300">
                          {String(w)}
                        </p>
                      ))}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

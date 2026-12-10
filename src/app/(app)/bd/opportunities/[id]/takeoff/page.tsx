import Link from "next/link";
import { notFound } from "next/navigation";

import { prettyLayerName } from "@/lib/geo/parse";
import { SCOPE_BY_CODE } from "@/lib/geo/scopes";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/format";
import { takeoffClient } from "@/lib/takeoff-db";
import { Card, Empty } from "../../../_components/fields";
import { TakeoffTable, type TakeoffRow } from "./takeoff-table";
import { TakeoffUploader } from "./takeoff-uploader";
import { SizeEstimateForm } from "./size-estimate-form";

export const metadata = { title: "Takeoff - Business Development" };

export default async function TakeoffPage({ params }: { params: { id: string } }) {
  const db = takeoffClient(createClient());

  const { data: opp } = await db.from("bd_opportunities").select("id, name, size_mw_dc").eq("id", params.id).maybeSingle();
  if (!opp) notFound();

  const [items, sources] = await Promise.all([
    db
      .from("takeoff_items")
      .select("*")
      .eq("opportunity_id", opp.id)
      .order("is_pay_item", { ascending: false })
      .order("label"),
    db.from("takeoff_sources").select("*").eq("opportunity_id", opp.id).order("created_at", { ascending: false }),
  ]);
  const layerIds = Array.from(
    new Set((items.data ?? []).map((i) => i.layer_id).filter((id): id is string => !!id)),
  );
  const layers = layerIds.length
    ? await db.from("takeoff_layers").select("id, name, cad_layer").in("id", layerIds)
    : { data: [] as { id: string; name: string; cad_layer: string | null }[] };

  // Before 0096 is applied the tables do not exist; say so instead of showing an empty page.
  const notReady = !!items.error && /takeoff_items|does not exist|schema cache/i.test(items.error.message);

  const layerById = new Map((layers.data ?? []).map((l) => [l.id, l]));
  const rows: TakeoffRow[] = (items.data ?? []).map((i) => {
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
      <div>
        <Link
          href={`/bd/opportunities/${opp.id}`}
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          &larr; {opp.name}
        </Link>
        <h1 className="mt-2 text-xl font-semibold">Takeoff</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Quantities measured from the site files on the WGS84 ellipsoid, with duplicates and reference lines
          caught before they reach the bid.
        </p>
      </div>

      {notReady ? (
        <Card>
          <Empty>Takeoff is not set up yet. Run migration 0096_bd_takeoff.sql in the Supabase SQL editor.</Empty>
        </Card>
      ) : (
        <>
          <Card title="Add site files">
            <TakeoffUploader opportunityId={opp.id} />
          </Card>

          <Card title="Estimate from size">
            <SizeEstimateForm
              opportunityId={opp.id}
              mwDc={opp.size_mw_dc == null ? null : Number(opp.size_mw_dc)}
            />
          </Card>

          <Card title="Bid quantities">
            <TakeoffTable opportunityId={opp.id} items={rows} />
          </Card>

          {(sources.data ?? []).length > 0 && (
            <Card title={`Source files (${sources.data!.length})`}>
              <ul className="space-y-2">
                {sources.data!.map((s) => (
                  <li key={s.id} className="text-sm">
                    <span className="font-mono text-xs text-muted-foreground">{s.kind.toUpperCase()}</span>{" "}
                    {prettyLayerName(s.file_name)}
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

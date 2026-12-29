"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { formatQuantity } from "@/lib/takeoff";
import { deleteTakeoffItem, setQuantityOverride } from "./actions";
import { acceptTakeoffItems } from "./drawing-actions";

export type TakeoffRow = {
  id: string;
  label: string;
  unit: string;
  derived_quantity: number | string | null;
  previous_derived_quantity: number | string | null;
  manual_override: number | string | null;
  override_reason: string | null;
  quantity: number | string | null;
  is_pay_item: boolean;
  computation: unknown;
  /** The AHC bid sheet line this quantity fills, e.g. C-13. */
  bidCode: string | null;
  /** When the sheet prices the line LS, the measured quantity is its basis. */
  bidUnit: string | null;
  layerName: string | null;
  cadLayer: string | null;
  /** Proposed from a drawing by the review job; off the bid until accepted. */
  needs_review?: boolean;
};

type Computation = {
  method?: string;
  formula?: string;
  replaced_by_measured?: boolean;
  replaced_by?: string;
  confidence?: string;
  source_file?: string;
  duplicates_removed?: number;
  naive_quantity?: number | null;
  page?: number;
  scale_text?: string;
  tool?: string;
  issues?: Array<{ kind: string; detail: string }>;
};

const num = (v: number | string | null) => (v == null ? 0 : Number(v));
const th = "px-3 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground";

export function TakeoffTable({ opportunityId, items }: { opportunityId: string; items: TakeoffRow[] }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [query,setQuery]=useState("");
  const [changedOnly,setChangedOnly]=useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (items.length === 0) {
    return <p className="text-sm text-muted-foreground">Upload a site file to measure quantities.</p>;
  }

  const visible=items.filter(i=>(i.label+" "+(i.bidCode??"")).toLowerCase().includes(query.toLowerCase())&&(!changedOnly||i.manual_override!=null||(i.previous_derived_quantity!=null&&Number(i.previous_derived_quantity)!==Number(i.derived_quantity))));
  const billable = visible.filter((i) => i.is_pay_item);
  const reference = visible.filter((i) => !i.is_pay_item);
  const proposed = items.filter((i) => i.needs_review && i.is_pay_item);

  async function run(fn: (fd: FormData) => Promise<{ ok: boolean; error?: string }>, fd: FormData, item: TakeoffRow) {
    setError(null);
    fd.set("item_id", item.id);
    fd.set("opportunity_id", opportunityId);
    const result = await fn(fd);
    if (!result.ok) {
      setError(result.error ?? "Something went wrong.");
      return;
    }
    setEditing(null);
    startTransition(() => router.refresh());
  }

  async function accept(ids: string[]) {
    setError(null);
    const r = await acceptTakeoffItems(opportunityId, ids);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    startTransition(() => router.refresh());
  }

  function source(item: TakeoffRow) {
    const comp = (item.computation ?? {}) as Computation;
    if (comp.method === "from_size") {
      return (
        <div className="mt-0.5 text-xs text-muted-foreground">
          <span className="mr-1.5 inline-block rounded bg-violet-100 px-1.5 py-0.5 font-medium text-violet-900 dark:bg-violet-950 dark:text-violet-200">
            From size
          </span>
          {comp.formula}
          {(comp.replaced_by_measured || comp.replaced_by) && <>, replaced by the {comp.replaced_by ?? "measured"} quantity</>}
        </div>
      );
    }
    if (comp.method === "pdf_vector" || comp.method === "pdf_manual") {
      const manual = comp.method === "pdf_manual";
      return (
        <div className="mt-0.5 text-xs text-muted-foreground">
          <span className={"mr-1.5 inline-block rounded px-1.5 py-0.5 font-medium " + (manual ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200" : "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200")}>
            {manual ? "Measured by hand" : "From drawing"}
          </span>
          {manual ? item.layerName : <>layer <span className="font-mono">{(item.cadLayer ?? item.layerName ?? "").split(/[$|]/).pop()}</span></>}
          {comp.source_file && <>, {comp.source_file.split("/").pop()}</>}
          {comp.page && <>, sheet {comp.page}</>}
          {comp.replaced_by && <>, not counted: replaced by the {comp.replaced_by}</>}
        </div>
      );
    }
    return (
      <div className="mt-0.5 text-xs text-muted-foreground">
        {item.cadLayer ? (
          <>
            {/* Layers from a linked drawing carry its name: "xESC-SITE - 113684006$0$C-EROS-SILT". */}
            CAD layer <span className="font-mono">{item.cadLayer.split(/[$|]/).pop()}</span>
          </>
        ) : (
          item.layerName
        )}
        {comp.source_file && <>, {comp.source_file}</>}
        {comp.replaced_by && <>, replaced by the {comp.replaced_by} quantity</>}
        {comp.confidence && comp.confidence !== "high" && comp.confidence !== "estimate" && (
          <span className="ml-2 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            {comp.confidence} confidence
          </span>
        )}
      </div>
    );
  }

  function catches(item: TakeoffRow) {
    const comp = (item.computation ?? {}) as Computation;
    const derived = num(item.derived_quantity);
    const prev = item.previous_derived_quantity;
    return (
      <>
        {/* Showing the work is what makes an estimator trust the number. */}
        {Number(comp.duplicates_removed) > 0 && comp.naive_quantity != null && (
          <p className="mt-1.5 rounded bg-emerald-50 px-2 py-1 text-xs text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
            Removed {comp.duplicates_removed} duplicate{comp.duplicates_removed === 1 ? "" : "s"}. Counted once at{" "}
            {formatQuantity(derived, item.unit)}; adding up every shape would have given{" "}
            {formatQuantity(comp.naive_quantity, item.unit)}.
          </p>
        )}
        {prev != null && Number(prev) !== derived && (
          <p className="mt-1.5 rounded bg-blue-50 px-2 py-1 text-xs text-blue-900 dark:bg-blue-950 dark:text-blue-200">
            Revised file moved this from {formatQuantity(prev, item.unit)} to {formatQuantity(derived, item.unit)}
            {item.manual_override != null && "; your override still stands"}.
          </p>
        )}
        {comp.issues
          ?.filter((i) => ["near_duplicate", "empty_geometry", "outside_site", "note"].includes(i.kind))
          .map((i, idx) => (
            <p
              key={idx}
              className="mt-1.5 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200"
            >
              {i.detail}
            </p>
          ))}
      </>
    );
  }

  function row(item: TakeoffRow) {
    const derived = num(item.derived_quantity);
    return (
      <tr key={item.id} className="border-t align-top">
        <td className="px-3 py-2">
          <div className="font-medium">
            {item.bidCode && <span className="mr-2 font-mono text-xs text-muted-foreground">{item.bidCode}</span>}
            {item.label}
            {item.needs_review && (
              <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                Proposed, not on the bid yet
              </span>
            )}
            {item.bidUnit === "LS" && (
              <span className="ml-2 text-xs font-normal text-muted-foreground">priced LS, quantity is the basis</span>
            )}
          </div>
          {source(item)}
          {catches(item)}
        </td>
        <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{item.derived_quantity==null?"Missing":formatQuantity(derived, item.unit)}{item.previous_derived_quantity!=null&&Number(item.previous_derived_quantity)!==derived&&<p className="text-xs text-muted-foreground">Prior: {formatQuantity(item.previous_derived_quantity,item.unit)}</p>}</td>
        <td className="px-3 py-2 text-right">
          {editing === item.id ? (
            <form action={(fd) => run(setQuantityOverride, fd, item)} className="flex items-center justify-end gap-1.5">
              <input
                name="manual_override"
                defaultValue={item.manual_override != null ? String(item.manual_override) : ""}
                inputMode="decimal"
                autoFocus
                placeholder={derived.toFixed(0)}
                aria-label="Override quantity"
                className="h-8 w-24 rounded border border-input bg-background px-2 text-right text-sm tabular-nums"
              />
              <input
                name="override_reason"
                defaultValue={item.override_reason ?? ""}
                placeholder="Reason"
                aria-label="Reason"
                className="h-8 w-32 rounded border border-input bg-background px-2 text-sm"
              />
              <button className="h-8 rounded bg-primary px-2.5 text-xs font-medium text-primary-foreground">Save</button>
              <button type="button" onClick={() => setEditing(null)} className="h-8 px-1.5 text-xs text-muted-foreground">
                Cancel
              </button>
            </form>
          ) : (
            <button
              onClick={() => setEditing(item.id)}
              className="tabular-nums underline-offset-4 hover:underline"
              title={item.override_reason ?? "Set an override"}
            >
              {item.manual_override != null ? formatQuantity(item.manual_override, item.unit) : "Override"}
            </button>
          )}
        </td>
        <td className="px-3 py-2 text-right font-medium tabular-nums">{item.quantity==null?"Missing":formatQuantity(item.quantity, item.unit)}</td>
        <td className="px-3 py-2 text-right">
          {item.needs_review && (
            <button type="button" onClick={() => void accept([item.id])} className="mb-1 block w-full rounded bg-primary px-2 py-1 text-xs font-medium text-primary-foreground">
              Accept
            </button>
          )}
          <form
            action={(fd) => {
              if (window.confirm(`Remove ${item.label} from this bid's takeoff?`)) void run(deleteTakeoffItem, fd, item);
            }}
          >
            <button className="text-xs text-muted-foreground hover:text-destructive">Remove</button>
          </form>
        </td>
      </tr>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3"><input aria-label="Search quantities" placeholder="Search scope or code" value={query} onChange={e=>setQuery(e.target.value)} className="rounded-md border bg-background px-3 py-2 text-sm"/><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={changedOnly} onChange={e=>setChangedOnly(e.target.checked)}/> Changed / overridden only</label></div>
      {proposed.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          <span>
            {proposed.length} quantit{proposed.length === 1 ? "y was" : "ies were"} read off the drawings and {proposed.length === 1 ? "is" : "are"} waiting for review. Check each against the sheet (Measure in the document viewer draws them over it), then accept. Until then the bid sheet does not use them.
          </span>
          <button type="button" onClick={() => void accept(proposed.map((i) => i.id))} className="rounded bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground">
            Accept all {proposed.length}
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">
          {error}
        </p>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className={`${th} text-left`}>Scope</th>
              <th className={`${th} text-right`}>Measured</th>
              <th className={`${th} text-right`}>Your override</th>
              <th className={`${th} text-right`}>Bid quantity</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {billable.length > 0 ? (
              billable.map(row)
            ) : (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-sm text-muted-foreground">
                  No billable scopes found in these files.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {reference.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold">Not counted in the bid</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Property lines, easements and existing features (not work), phase-plan copies, and quantities replaced
            by a better source for the same scope. Each says why.
          </p>
          <table className="mt-2 w-full text-sm">
            <tbody>
              {reference.map((item) => (
                <tr key={item.id} className="border-t align-top">
                  <td className="px-3 py-2">
                    <span className="text-muted-foreground">{item.label}</span>
                    {source(item)}
                    {catches(item)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                    {item.quantity==null?"Missing":formatQuantity(item.quantity, item.unit)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

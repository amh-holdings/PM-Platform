"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { EQUIPMENT_BASES, EQUIPMENT_LABEL, REVISION_LABEL, REVISION_TYPES, todayIso } from "@/lib/bd";
import {
  CARRY_LABEL,
  SECTIONS,
  SECTION_NAME,
  gcRowCost,
  isSubOverhead,
  linePrice,
  perWatt,
  rollup,
  type Carry,
  type LinePrice,
  type Section,
} from "@/lib/bid-sheet";
import type { BidSheet, BidSheetBid, BidSheetBidder, BidSheetGcRow, BidSheetLine } from "@/lib/bid-sheet-db";
import { cn } from "@/lib/utils";
import {
  addBidder,
  addGcRow,
  refreshFromTakeoff,
  removeBidder,
  removeGcRow,
  saveAsBidRevision,
  setBid,
  updateBidder,
  updateGcRow,
  updateLine,
  updateSheet,
} from "./actions";

const fmt$ = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const num = (v: unknown) => (v == null || v === "" ? 0 : Number(v) || 0);
const show = (v: unknown) => (v == null || v === "" ? "" : String(Number(v)));
const inputCls =
  "h-8 rounded-md border border-input bg-background px-2 text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const th = "px-2 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground whitespace-nowrap";

const BIDDER_STATUS: Record<string, string> = {
  invited: "Invited",
  intent: "Intent confirmed",
  received: "Bid received",
  at_risk: "At risk",
  declined: "Declined",
  awarded: "Awarded",
};

type Saver = (run: () => Promise<{ ok: boolean; error?: string }>) => Promise<boolean>;

/** A text input that keeps its own value while typing and saves when you leave it. */
function Cell({
  value,
  onSave,
  onLive,
  className,
  label,
  placeholder,
  align = "right",
}: {
  value: string;
  onSave: (v: string) => void;
  onLive?: (v: string) => void;
  className?: string;
  label: string;
  placeholder?: string;
  align?: "right" | "left";
}) {
  // Saves when the field is left holding something different from what it held when it
  // was entered. Comparing against the incoming value instead would miss every edit made
  // with onLive, because onLive feeds the typed value straight back in as that prop.
  const [v, setV] = useState(value);
  const focused = useRef(false);
  const atFocus = useRef(value);
  if (!focused.current && value !== v) setV(value);
  return (
    <input
      aria-label={label}
      inputMode={align === "right" ? "decimal" : undefined}
      placeholder={placeholder}
      className={cn(inputCls, align === "right" ? "text-right" : "text-left", className)}
      value={!focused.current && align === "right" && v !== "" && Number.isFinite(Number(v)) ? Number(v).toLocaleString("en-US", { maximumFractionDigits: 3 }) : v}
      onFocus={() => {
        focused.current = true;
        atFocus.current = v;
      }}
      onChange={(e) => {
        setV(e.target.value);
        onLive?.(e.target.value);
      }}
      onBlur={() => {
        focused.current = false;
        if (v !== atFocus.current) onSave(v);
      }}
    />
  );
}

function Seg<T extends string>({
  options,
  value,
  onPick,
  label,
}: {
  options: { v: T; label: string; disabled?: string }[];
  value: string;
  onPick: (v: T) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex overflow-hidden rounded-md border">
      {options.map((o, i) => (
        <button
          key={o.v}
          type="button"
          disabled={!!o.disabled}
          title={o.disabled}
          aria-pressed={value === o.v}
          onClick={() => onPick(o.v)}
          className={cn(
            "whitespace-nowrap px-2 py-1 text-xs",
            i > 0 && "border-l",
            value === o.v ? "bg-foreground font-medium text-background" : "bg-background text-muted-foreground hover:bg-accent",
            o.disabled && "cursor-not-allowed opacity-40 hover:bg-background",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function BidSheetEditor(props: {
  opportunityId: string;
  mwDc: number | null;
  sheet: BidSheet;
  lines: BidSheetLine[];
  bidders: BidSheetBidder[];
  bids: BidSheetBid[];
  gc: BidSheetGcRow[];
}) {
  const { opportunityId: opp, mwDc } = props;
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [sheet, setSheet] = useState(props.sheet);
  const [lines, setLines] = useState(props.lines);
  const [bidders, setBidders] = useState(props.bidders);
  const [bids, setBids] = useState<Record<string, string>>(() =>
    Object.fromEntries(props.bids.map((b) => [`${b.line_id}:${b.bidder_id}`, String(Number(b.amount))])),
  );
  const [gc, setGc] = useState(props.gc);
  const [tab, setTab] = useState<"sheet" | "gc" | "summary">("sheet");
  const [sec, setSec] = useState<Section>("C");
  const [status, setStatus] = useState<{ kind: "saving" | "saved" | "error"; text: string } | null>(null);

  const save: Saver = async (run) => {
    setStatus({ kind: "saving", text: "Saving..." });
    const r = await run();
    if (!r.ok) {
      setStatus({ kind: "error", text: r.error ?? "Not saved." });
      return false;
    }
    setStatus({ kind: "saved", text: "Saved" });
    return true;
  };

  // ---------------------------------------------------------------- pricing, live
  const prices = useMemo(() => {
    const m = new Map<string, LinePrice>();
    for (const l of lines) {
      const amounts = bidders.filter((b) => b.section === l.section).map((b) => num(bids[`${l.id}:${b.id}`]));
      m.set(l.id, linePrice(l, amounts, sheet.default_carry as Carry));
    }
    return m;
  }, [lines, bidders, bids, sheet.default_carry]);
  const r = useMemo(
    () => rollup(sheet, gc, lines.map((l) => ({ section: l.section, price: prices.get(l.id)! }))),
    [sheet, gc, lines, prices],
  );
  const w = perWatt(r.sell, mwDc);

  const patchLine = (id: string, p: Partial<BidSheetLine>) => setLines((ls) => ls.map((l) => (l.id === id ? { ...l, ...p } : l)));
  const lineField = (l: BidSheetLine, field: "qty" | "install" | "material" | "epc_material_amount" | "carry" | "ahc_estimate" | "notes", v: string) => {
    patchLine(l.id, { [field]: v === "" ? null : v, ...(field === "qty" ? { qty_source: v === "" ? null : "entered" } : {}) } as Partial<BidSheetLine>);
    void save(() => updateLine(opp, l.id, field, v));
  };
  const sheetField = (field: keyof BidSheet, v: string) => {
    setSheet((s) => ({ ...s, [field]: v }));
    void save(() => updateSheet(opp, sheet.id, field, v));
  };

  // ---------------------------------------------------------------- bid sheet tab
  const secLines = lines.filter((l) => l.section === sec);
  const work = secLines.filter((l) => !isSubOverhead(l.code));
  const overhead = secLines.filter((l) => isSubOverhead(l.code));
  const secBidders = bidders.filter((b) => b.section === sec);
  const [newBidder, setNewBidder] = useState("");

  function lineRows(l: BidSheetLine) {
    const p = prices.get(l.id)!;
    const isD = l.section === "D";
    const cols = 7 + secBidders.length;
    return (
      <tbody key={l.id} className="border-t">
        <tr className="align-top">
          <td className="px-2 pt-2">
            <span className="font-mono text-xs text-muted-foreground">{l.code}</span>{" "}
            <span className="font-medium">{l.name}</span>
            {l.required === "review" && <span className="ml-1.5 rounded bg-amber-100 px-1 py-0.5 text-[10px] font-semibold uppercase text-amber-900 dark:bg-amber-950 dark:text-amber-200">Review</span>}
          </td>
          <td className="whitespace-nowrap px-2 pt-2 text-right">
            {l.uom === "LS" ? (
              <span className="text-muted-foreground">1 LS</span>
            ) : (
              <span className="inline-flex items-center gap-1">
                <Cell label={`${l.code} quantity`} className="w-20" value={show(l.qty)} onSave={(v) => lineField(l, "qty", v)} />
                <span className="text-xs text-muted-foreground">{l.uom}</span>
              </span>
            )}
          </td>
          <td className="px-2 pt-2">
            {isD ? (
              <span className="text-xs text-muted-foreground">Vendor quote</span>
            ) : (
              <Seg
                label={`${l.code} who installs`}
                value={l.install}
                onPick={(v) => lineField(l, "install", v)}
                options={[
                  { v: "sub", label: "Subcontract" },
                  { v: "ns", label: "Not in scope" },
                  { v: "self", label: "Self-perform", disabled: "Self-perform pricing comes in phase 2" },
                ]}
              />
            )}
          </td>
          <td className="px-2 pt-2">
            <Seg
              label={`${l.code} who furnishes material`}
              value={l.material}
              onPick={(v) => lineField(l, "material", v)}
              options={isD ? [{ v: "epc", label: "EPC buys" }, { v: "owner", label: "Owner" }] : [{ v: "sub", label: "Sub" }, { v: "epc", label: "EPC" }, { v: "owner", label: "Owner" }]}
            />
          </td>
          {secBidders.map((b) => (
            <td key={b.id} className="px-2 pt-2">
              <Cell
                label={`${b.name} price for ${l.code}`}
                className="w-28"
                value={bids[`${l.id}:${b.id}`] ?? ""}
                onLive={(v) => setBids((m) => ({ ...m, [`${l.id}:${b.id}`]: v.replace(/[$,\s]/g, "") }))}
                onSave={(v) => void save(() => setBid(opp, l.id, b.id, v))}
              />
            </td>
          ))}
          <td className="px-2 pt-2">
            <select
              aria-label={`${l.code} carry`}
              className={cn(inputCls, "w-40")}
              value={l.carry ?? ""}
              onChange={(e) => lineField(l, "carry", e.target.value)}
            >
              <option value="">Sheet default: {CARRY_LABEL[sheet.default_carry as Carry].toLowerCase()}</option>
              {(Object.keys(CARRY_LABEL) as Carry[]).map((c) => (
                <option key={c} value={c}>
                  {CARRY_LABEL[c]}
                </option>
              ))}
            </select>
          </td>
          <td className="px-2 pt-2">
            <Cell label={`${l.code} AHC estimate`} className="w-28" value={show(l.ahc_estimate)} onLive={(v) => patchLine(l.id, { ahc_estimate: v.replace(/[$,\s]/g, "") })} onSave={(v) => lineField(l, "ahc_estimate", v)} />
          </td>
          <td className="whitespace-nowrap px-2 pt-2 text-right font-semibold tabular-nums">
            {p.status === "missing" ? (
              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200">No price yet</span>
            ) : p.status === "self_pending" ? (
              <span className="text-xs font-normal text-muted-foreground">Phase 2</span>
            ) : (
              fmt$(p.amount ?? 0)
            )}
          </td>
        </tr>
        <tr>
          <td colSpan={cols} className="px-2 pb-2 pt-0.5 text-xs text-muted-foreground">
            <span className="mr-3">{p.basis}</span>
            {p.bidCount > 1 && (
              <span className="mr-3 tabular-nums">
                range {fmt$(p.low!)} to {fmt$(p.high!)}
              </span>
            )}
            {l.qty_note && <span className="mr-3">{l.qty_note}</span>}
            {l.qty_source === "takeoff" && <span className="mr-3 rounded bg-blue-50 px-1.5 py-0.5 text-blue-800 dark:bg-blue-950 dark:text-blue-200">From takeoff</span>}
            {l.material === "epc" && !isD && (
              <span className="mr-3 inline-flex items-center gap-1">
                EPC material $
                <Cell label={`${l.code} EPC material cost`} className="h-7 w-24" value={show(l.epc_material_amount)} onLive={(v) => patchLine(l.id, { epc_material_amount: v.replace(/[$,\s]/g, "") })} onSave={(v) => lineField(l, "epc_material_amount", v)} />
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              Note
              <Cell label={`${l.code} note`} align="left" className="h-7 w-56" value={l.notes ?? ""} onSave={(v) => lineField(l, "notes", v)} />
            </span>
          </td>
        </tr>
      </tbody>
    );
  }

  const sheetTab = (
    <section className="space-y-3 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Sections">
        {SECTIONS.map((s) => (
          <button
            key={s.code}
            type="button"
            aria-pressed={sec === s.code}
            onClick={() => (s.code === "A" ? setTab("gc") : setSec(s.code))}
            className={cn("rounded-full border px-3 py-1 text-sm", sec === s.code ? "border-foreground bg-foreground text-background" : "hover:bg-accent")}
          >
            {s.code} &middot; {s.name} <span className="tabular-nums opacity-70">{fmt$(r.sections[s.code])}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted/50 p-2 text-sm">
        <span className="font-medium">{sec === "D" ? "Vendors" : "Bidders"} on {SECTION_NAME[sec]}:</span>
        {secBidders.length === 0 && <span className="text-muted-foreground">none yet</span>}
        {secBidders.map((b) => (
          <span key={b.id} title={[b.contact, b.email, b.notes].filter(Boolean).join("\n") || undefined} className="inline-flex items-center gap-1 rounded-md border bg-background px-1.5 py-1">
            <Cell
              label="Bidder name"
              align="left"
              className="h-7 w-52"
              value={b.name}
              onSave={(v) => {
                setBidders((bs) => bs.map((x) => (x.id === b.id ? { ...x, name: v } : x)));
                void save(() => updateBidder(opp, b.id, "name", v));
              }}
            />
            <select
              aria-label={`${b.name} status`}
              className={cn(inputCls, "h-7 text-xs")}
              value={b.status}
              onChange={(e) => {
                const v = e.target.value;
                setBidders((bs) => bs.map((x) => (x.id === b.id ? { ...x, status: v } : x)));
                void save(() => updateBidder(opp, b.id, "status", v));
              }}
            >
              {Object.entries(BIDDER_STATUS).map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="px-1 text-xs text-muted-foreground hover:text-destructive"
              aria-label={`Remove ${b.name}`}
              onClick={async () => {
                if (!window.confirm(`Remove ${b.name} and every price they bid on this sheet?`)) return;
                if (await save(() => removeBidder(opp, b.id))) setBidders((bs) => bs.filter((x) => x.id !== b.id));
              }}
            >
              Remove
            </button>
          </span>
        ))}
        <form
          className="inline-flex items-center gap-1"
          onSubmit={async (e) => {
            e.preventDefault();
            const name = newBidder.trim();
            if (!name) return;
            setStatus({ kind: "saving", text: "Saving..." });
            const res = await addBidder(opp, sheet.id, sec, name);
            if (!res.ok) return setStatus({ kind: "error", text: res.error });
            setBidders((bs) => [...bs, res.data]);
            setNewBidder("");
            setStatus({ kind: "saved", text: "Saved" });
          }}
        >
          <input aria-label="New bidder name" className={cn(inputCls, "h-7 w-40")} placeholder={sec === "D" ? "Vendor name" : "Sub's name"} value={newBidder} onChange={(e) => setNewBidder(e.target.value)} />
          <Button type="submit" size="sm" variant="outline" className="h-7">
            Add {sec === "D" ? "vendor" : "bidder"}
          </Button>
        </form>
        {sec === "C" && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="ml-auto h-7"
            onClick={async () => {
              const res = await refreshFromTakeoff(opp, sheet.id);
              if (!res.ok) return setStatus({ kind: "error", text: res.error });
              setStatus({ kind: "saved", text: `Updated ${res.data} quantit${res.data === 1 ? "y" : "ies"} from the takeoff` });
              startTransition(() => router.refresh());
            }}
          >
            Refresh quantities from takeoff
          </Button>
        )}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className={th}>Line</th>
              <th className={cn(th, "text-right")}>Qty</th>
              <th className={th}>Who installs</th>
              <th className={th}>Material</th>
              {secBidders.map((b) => (
                <th key={b.id} className={cn(th, "text-right")}>
                  {b.name}
                </th>
              ))}
              <th className={th}>Carry</th>
              <th className={cn(th, "text-right")}>AHC estimate</th>
              <th className={cn(th, "text-right")}>Carried</th>
            </tr>
          </thead>
          {work.map(lineRows)}
          {overhead.length > 0 && (
            <tbody>
              <tr>
                <td colSpan={7 + secBidders.length} className="px-2 pb-1 pt-5 text-xs uppercase tracking-wide text-muted-foreground">
                  The sub&apos;s own overhead and insurance
                </td>
              </tr>
            </tbody>
          )}
          {overhead.map(lineRows)}
          <tbody>
            <tr className="border-t bg-muted/50 font-semibold">
              <td colSpan={6 + secBidders.length} className="px-2 py-2">
                Section {sec} total
              </td>
              <td className="px-2 py-2 text-right tabular-nums">{fmt$(r.sections[sec])}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );

  // ---------------------------------------------------------------- GC build tab
  const gcField = (row: BidSheetGcRow, field: keyof BidSheetGcRow, v: string, live = false) => {
    setGc((rs) => rs.map((x) => (x.id === row.id ? { ...x, [field]: v } : x)));
    if (!live) void save(() => updateGcRow(opp, row.id, field, v));
  };
  const staff = gc.filter((g) => g.kind === "staff");
  const fac = gc.filter((g) => g.kind === "facility");
  const months = num(sheet.construction_weeks) / 4.333;
  const gcTab = (
    <section className="space-y-4 rounded-lg border bg-card p-4">
      <p className="text-sm text-muted-foreground">
        The template&apos;s A GC Build: staff are charged a share of each phase&apos;s weeks; facilities run monthly while on
        site, plus one-time costs. Rates start at the template&apos;s starter rates. Confirm them.
      </p>
      <div className="flex flex-wrap gap-4 text-sm">
        {(["precon_weeks", "construction_weeks", "closeout_weeks"] as const).map((f) => (
          <label key={f} className="grid gap-1 text-xs text-muted-foreground">
            {f === "precon_weeks" ? "Preconstruction weeks" : f === "construction_weeks" ? "Construction weeks on site" : "Closeout weeks"}
            <Cell label={f} className="w-24" value={show(sheet[f])} onLive={(v) => setSheet((s) => ({ ...s, [f]: v }))} onSave={(v) => sheetField(f, v)} />
          </label>
        ))}
        <div className="grid content-end text-xs text-muted-foreground">
          {(num(sheet.precon_weeks) + num(sheet.construction_weeks) + num(sheet.closeout_weeks)).toFixed(1)} weeks total &middot; {months.toFixed(1)} months on site
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className={th}>Code</th><th className={th}>Staff</th><th className={cn(th, "text-right")}>Weekly rate</th>
              <th className={cn(th, "text-right")}>% precon</th><th className={cn(th, "text-right")}>% construction</th><th className={cn(th, "text-right")}>% closeout</th>
              <th className={cn(th, "text-right")}>Weeks charged</th><th className={cn(th, "text-right")}>Cost</th><th />
            </tr>
          </thead>
          <tbody>
            {staff.map((g) => {
              const c = gcRowCost(g, sheet);
              return (
                <tr key={g.id} className="border-t align-top">
                  <td className="px-2 py-1.5"><Cell label="Code" align="left" className="w-16" value={g.code} onSave={(v) => gcField(g, "code", v)} /></td>
                  <td className="px-2 py-1.5"><Cell label="Item" align="left" className="w-64" value={g.item} onSave={(v) => gcField(g, "item", v)} />{g.notes && <div className="mt-0.5 text-xs text-muted-foreground">{g.notes}</div>}</td>
                  <td className="px-2 py-1.5 text-right"><Cell label={`${g.item} weekly rate`} className="w-24" value={show(g.weekly_rate)} onLive={(v) => gcField(g, "weekly_rate", v, true)} onSave={(v) => gcField(g, "weekly_rate", v)} /></td>
                  {(["pct_precon", "pct_construction", "pct_closeout"] as const).map((f) => (
                    <td key={f} className="px-2 py-1.5 text-right"><Cell label={`${g.item} ${f}`} className="w-16" value={show(g[f])} onLive={(v) => gcField(g, f, v, true)} onSave={(v) => gcField(g, f, v)} /></td>
                  ))}
                  <td className="px-2 py-1.5 text-right tabular-nums">{c.weeks.toFixed(1)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{fmt$(c.cost)}</td>
                  <td className="px-2 py-1.5"><button type="button" className="text-xs text-muted-foreground hover:text-destructive" onClick={async () => { if (await save(() => removeGcRow(opp, g.id))) setGc((rs) => rs.filter((x) => x.id !== g.id)); }}>Remove</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <Button type="button" size="sm" variant="outline" className="mt-2" onClick={async () => { const res = await addGcRow(opp, sheet.id, "staff"); if (res.ok) setGc((rs) => [...rs, res.data]); else setStatus({ kind: "error", text: res.error }); }}>Add a role</Button>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className={th}>Code</th><th className={th}>Site facilities and services</th><th className={cn(th, "text-right")}>Monthly rate</th>
              <th className={cn(th, "text-right")}>One-time</th><th className={cn(th, "text-right")}>Months</th><th className={cn(th, "text-right")}>Cost</th><th />
            </tr>
          </thead>
          <tbody>
            {fac.map((g) => {
              const c = gcRowCost(g, sheet);
              return (
                <tr key={g.id} className="border-t align-top">
                  <td className="px-2 py-1.5"><Cell label="Code" align="left" className="w-16" value={g.code} onSave={(v) => gcField(g, "code", v)} /></td>
                  <td className="px-2 py-1.5"><Cell label="Item" align="left" className="w-72" value={g.item} onSave={(v) => gcField(g, "item", v)} />{g.notes && <div className="mt-0.5 text-xs text-muted-foreground">{g.notes}</div>}</td>
                  <td className="px-2 py-1.5 text-right"><Cell label={`${g.item} monthly rate`} className="w-24" value={show(g.monthly_rate)} onLive={(v) => gcField(g, "monthly_rate", v, true)} onSave={(v) => gcField(g, "monthly_rate", v)} /></td>
                  <td className="px-2 py-1.5 text-right"><Cell label={`${g.item} one-time`} className="w-24" value={show(g.one_time)} onLive={(v) => gcField(g, "one_time", v, true)} onSave={(v) => gcField(g, "one_time", v)} /></td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{c.months.toFixed(1)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{fmt$(c.cost)}</td>
                  <td className="px-2 py-1.5"><button type="button" className="text-xs text-muted-foreground hover:text-destructive" onClick={async () => { if (await save(() => removeGcRow(opp, g.id))) setGc((rs) => rs.filter((x) => x.id !== g.id)); }}>Remove</button></td>
                </tr>
              );
            })}
            <tr className="border-t bg-muted/50 font-semibold"><td colSpan={5} className="px-2 py-2">Total general conditions (A)</td><td className="px-2 py-2 text-right tabular-nums">{fmt$(r.sections.A)}</td><td /></tr>
          </tbody>
        </table>
        <Button type="button" size="sm" variant="outline" className="mt-2" onClick={async () => { const res = await addGcRow(opp, sheet.id, "facility"); if (res.ok) setGc((rs) => [...rs, res.data]); else setStatus({ kind: "error", text: res.error }); }}>Add a cost</Button>
      </div>
    </section>
  );

  // ---------------------------------------------------------------- summary tab
  const excludedNames = lines.filter((l) => l.install === "ns" || (l.section === "D" && l.material === "owner")).map((l) => `${l.code} ${l.name}`);
  const [saveMsg, setSaveMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [savingRev, setSavingRev] = useState(false);
  const pctField = (f: keyof BidSheet, label: string, hint?: string) => (
    <label className="grid gap-1 text-xs text-muted-foreground">
      {label}
      <Cell label={label} className="w-24" value={show(sheet[f])} onLive={(v) => setSheet((s) => ({ ...s, [f]: v }))} onSave={(v) => sheetField(f, v)} />
      {hint && <span className="text-[11px]">{hint}</span>}
    </label>
  );
  const row = (k: string, v: number, strong = false) => (
    <tr className={cn("border-t", strong && "bg-muted/50 font-semibold")}>
      <td className="px-2 py-1.5">{k}</td>
      <td className="px-2 py-1.5 text-right tabular-nums">{fmt$(v)}</td>
    </tr>
  );
  const summaryTab = (
    <section className="grid gap-4 rounded-lg border bg-card p-4 lg:grid-cols-2">
      <div className="space-y-4">
        <div className="flex flex-wrap gap-4">
          <label className="grid gap-1 text-xs text-muted-foreground">
            Carry basis, every line unless changed
            <select className={cn(inputCls, "w-44")} value={sheet.default_carry} onChange={(e) => sheetField("default_carry", e.target.value)}>
              {(Object.keys(CARRY_LABEL) as Carry[]).map((c) => (
                <option key={c} value={c}>{CARRY_LABEL[c]}</option>
              ))}
            </select>
          </label>
          {pctField("insurance_pct", "Insurance, % of direct", "Template standard 1%")}
          {pctField("bond_pct", "Bond, % of sell price", "Template standard 2%")}
          {pctField("contingency_pct", "Contingency, % of base cost", "Risk bands: low 3, moderate 5, elevated 8")}
          {pctField("overhead_pct", "Overhead, % of base cost")}
          {pctField("profit_pct", "Profit margin, % of sell price", "Template standard 8%")}
          {pctField("sales_tax_pct", "Sales tax on equipment (D), %")}
          {pctField("escalation_pct", "Escalation, % of direct")}
          {pctField("state_tax_pct", "State contractor bond / tax, % of direct")}
          <label className="grid gap-1 text-xs text-muted-foreground">
            Risk escalation, $
            <Cell label="Risk escalation, $" className="w-28" value={show(sheet.risk_escalation)} onLive={(v) => setSheet((s) => ({ ...s, risk_escalation: v }))} onSave={(v) => sheetField("risk_escalation", v)} />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Prevailing wage, $
            <Cell label="Prevailing wage, $" className="w-28" value={show(sheet.prevailing_wage)} onLive={(v) => setSheet((s) => ({ ...s, prevailing_wage: v }))} onSave={(v) => sheetField("prevailing_wage", v)} />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Allowances, $
            <Cell label="Allowances, $" className="w-28" value={show(sheet.allowances)} onLive={(v) => setSheet((s) => ({ ...s, allowances: v }))} onSave={(v) => sheetField("allowances", v)} />
          </label>
        </div>

        <form
          className="space-y-3 rounded-lg border p-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setSavingRev(true);
            setSaveMsg(null);
            const res = await saveAsBidRevision(opp, new FormData(e.currentTarget));
            setSavingRev(false);
            if (!res.ok) return setSaveMsg({ ok: false, text: res.error });
            setSaveMsg({ ok: true, text: `Saved as a bid revision at ${fmt$(res.data.price)}. It is on the bid's page with its breakdown, and the follow-up clock has started.` });
            startTransition(() => router.refresh());
          }}
        >
          <h3 className="text-sm font-semibold">Save as a bid revision</h3>
          <div className="flex flex-wrap gap-3">
            <label className="grid gap-1 text-xs text-muted-foreground">Revision
              <select name="revision_type" defaultValue="final" className={inputCls}>
                {REVISION_TYPES.map((t) => (<option key={t} value={t}>{REVISION_LABEL[t]}</option>))}
              </select>
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">Submitted on
              <input type="date" name="submitted_on" defaultValue={todayIso()} className={inputCls} />
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">Expected decision
              <input type="date" name="expected_decision_date" className={inputCls} />
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">Equipment basis
              <select name="equipment_basis" defaultValue="epc_furnished" className={inputCls}>
                {EQUIPMENT_BASES.map((b) => (<option key={b} value={b}>{EQUIPMENT_LABEL[b]}</option>))}
              </select>
            </label>
          </div>
          <label className="grid gap-1 text-xs text-muted-foreground">Exclusions
            <textarea name="exclusions" rows={3} defaultValue={excludedNames.join("; ")} className="rounded-md border border-input bg-background px-2 py-1 text-sm" />
          </label>
          {(r.missing > 0 || r.selfPending > 0) && (
            <label className="flex items-center gap-2 text-sm text-amber-800 dark:text-amber-200">
              <input type="checkbox" name="allow_missing" /> Save anyway: {r.missing + r.selfPending} line{r.missing + r.selfPending === 1 ? " has" : "s have"} no price yet
            </label>
          )}
          <Button type="submit" disabled={savingRev}>{savingRev ? "Saving..." : `Save at ${fmt$(r.sell)}`}</Button>
          {saveMsg && (
            <p role={saveMsg.ok ? undefined : "alert"} className={cn("rounded-md px-3 py-2 text-sm", saveMsg.ok ? "bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200" : "bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-200")}>
              {saveMsg.text}
            </p>
          )}
        </form>
      </div>

      <div>
        <table className="w-full text-sm">
          <tbody>
            {SECTIONS.map((s) => row(`${s.code} · ${s.name}`, r.sections[s.code]))}
            {row("Direct cost", r.direct, true)}
            {row("Insurance", r.insurance)}
            {row("Bond", r.bond)}
            {r.prevailingWage > 0 && row("Prevailing wage", r.prevailingWage)}
            {r.salesTax > 0 && row("Sales tax on equipment", r.salesTax)}
            {r.stateTax > 0 && row("State contractor bond / tax", r.stateTax)}
            {r.escalation > 0 && row("Escalation", r.escalation)}
            {r.allowances > 0 && row("Allowances", r.allowances)}
            {row("Base cost", r.base, true)}
            {row("Contingency", r.contingency)}
            {r.overhead > 0 && row("Overhead", r.overhead)}
            {row("Profit", r.profit)}
            {row("Sell price", r.sell, true)}
            <tr className="border-t"><td className="px-2 py-1.5">$/W DC</td><td className="px-2 py-1.5 text-right tabular-nums">{w == null ? "Add the size on the bid" : `$${w.toFixed(3)}`}</td></tr>
          </tbody>
        </table>
      </div>
    </section>
  );

  // ---------------------------------------------------------------- frame
  return (
    <div className="space-y-4">
      <div className="sticky top-14 z-10 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border bg-card px-4 py-3 shadow-sm">
        <div><div className="text-[11px] uppercase tracking-wide text-muted-foreground">Sell price</div><div className="text-xl font-bold tabular-nums">{fmt$(r.sell)}</div></div>
        <div><div className="text-[11px] uppercase tracking-wide text-muted-foreground">$/W DC</div><div className="text-xl font-bold tabular-nums">{w == null ? "-" : `$${w.toFixed(3)}`}</div></div>
        <div><div className="text-[11px] uppercase tracking-wide text-muted-foreground">Direct cost</div><div className="text-base font-semibold tabular-nums">{fmt$(r.direct)}</div></div>
        {r.missing > 0 && <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200">{r.missing} line{r.missing === 1 ? "" : "s"} with no price yet</span>}
        <div className="flex-1" />
        {status && (
          <span role={status.kind === "error" ? "alert" : undefined} className={cn("text-xs", status.kind === "error" ? "text-destructive" : "text-muted-foreground")}>
            {status.text}
          </span>
        )}
      </div>

      <nav className="flex gap-1 border-b text-sm" role="tablist" aria-label="Bid sheet">
        {([["sheet", "Bid sheet"], ["gc", "A · GC build"], ["summary", "Summary and save"]] as const).map(([k, t]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={cn("border-b-2 px-3 py-2 font-medium", tab === k ? "border-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
            {t}
          </button>
        ))}
      </nav>

      {tab === "sheet" ? sheetTab : tab === "gc" ? gcTab : summaryTab}
    </div>
  );
}

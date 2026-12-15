"use client";

import { Fragment, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, ChevronRight, ClipboardCheck, Layers3, Search, Users, X } from "lucide-react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { EQUIPMENT_BASES, EQUIPMENT_LABEL, REVISION_LABEL, REVISION_TYPES, todayIso } from "@/lib/bd";
import {
  BID_SCOPE_LABEL,
  CARRY_LABEL,
  SECTIONS,
  SECTION_NAME,
  bidderLabel,
  coverage,
  gcRowCost,
  isSubOverhead,
  leveledAmount,
  levelBidder,
  perWatt,
  priceLines,
  rollup,
  type BidScope,
  type Carry,
  type Coverage,
  type LinePrice,
  type Section,
} from "@/lib/bid-sheet";
import type { BidSheet, BidSheetBid, BidSheetBidder, BidSheetGcRow, BidSheetLine } from "@/lib/bid-sheet-db";
import { cn } from "@/lib/utils";
import { benchmark, SCALE_BASES } from "@/lib/bd-benchmarks";
import {
  addBidder,
  addGcRow,
  carryBidder,
  carryLineBidder,
  refreshFromTakeoff,
  removeBidder,
  removeGcRow,
  saveAsBidRevision,
  setBidEntry,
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

/** Carry choices on one row at desktop width, however many there are (4 to 6). */
const BOX_COLS: Record<number, string> = { 4: "lg:grid-cols-4", 5: "lg:grid-cols-5", 6: "lg:grid-cols-6" };

/** "Worth a look": spreads count only on lines at least this big; the list shows this many before "Show all". */
const SPREAD_MIN = 50_000;
const NEEDS_SHOWN = 12;

/** One bidder's price on one line as the page holds it: typed text, saved on leave. */
type Entry = { amount: string; scope: BidScope; plug: string };
const BLANK: Entry = { amount: "", scope: "included", plug: "" };

type Saver =(run: () => Promise<{ ok: boolean; error?: string }>) => Promise<boolean>;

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
  initialSection?: string;
  mwDc: number | null;
  canRunRfp: boolean;
  benchmarkState: string | null;
  benchmarkRates: Parameters<typeof benchmark>[0];
  benchmarkError: boolean;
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
  const [bids, setBids] = useState<Record<string, Entry>>(() =>
    Object.fromEntries(
      props.bids.map((b) => [
        `${b.line_id}:${b.bidder_id}`,
        {
          amount: Number(b.amount) ? String(Number(b.amount)) : "",
          scope: ((b.scope as BidScope | undefined) ?? "included"),
          plug: b.plug == null || b.plug === "" ? "" : String(Number(b.plug)),
        },
      ]),
    ),
  );
  const entryOf = (lineId: string, bidderId: string): Entry | undefined => bids[`${lineId}:${bidderId}`];
  const [gc, setGc] = useState(props.gc);
  const [tab, setTab] = useState<"overview" | "lines" | "bidders" | "gc" | "summary" | "review">(props.initialSection==="A"?"gc":props.initialSection?"lines":"overview");
  const [mode, setMode] = useState<"estimate" | "leveling">("estimate");
  const [search, setSearch] = useState("");
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [benchmarkWage, setBenchmarkWage] = useState("");
  const [benchmarkMwAc, setBenchmarkMwAc] = useState("");
  const [sec, setSec] = useState<Section>((props.initialSection as Section|undefined)??"C");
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
  const prices = useMemo(
    () => priceLines(lines, bidders, (lineId, bidderId) => bids[`${lineId}:${bidderId}`], sheet.default_carry as Carry),
    [lines, bidders, bids, sheet.default_carry],
  );
  const r = useMemo(
    () => rollup(sheet, gc, lines.map((l) => ({ section: l.section, price: prices.get(l.id)! }))),
    [sheet, gc, lines, prices],
  );
  const w = perWatt(r.sell, mwDc);

  const patchLine = (id: string, p: Partial<BidSheetLine>) => setLines((ls) => ls.map((l) => (l.id === id ? { ...l, ...p } : l)));
  const lineField = (l: BidSheetLine, field: "qty" | "install" | "material" | "epc_material_amount" | "carry" | "ahc_estimate" | "notes", v: string) => {
    patchLine(l.id, {
      [field]: v === "" ? null : v,
      ...(field === "qty" ? { qty_source: v === "" ? null : "entered" } : {}),
      // A basis picked on the line replaces a bidder picked on the line.
      ...(field === "carry" && v ? { carry_bidder_id: null } : {}),
    } as Partial<BidSheetLine>);
    void save(() => updateLine(opp, l.id, field, v));
  };

  // ---------------------------------------------------------------- leveling
  const putEntry = (l: BidSheetLine, b: BidSheetBidder, patch: Partial<Entry>, persist = true) => {
    const k = `${l.id}:${b.id}`;
    const next = { ...(bids[k] ?? BLANK), ...patch };
    setBids((m) => ({ ...m, [k]: next }));
    if (persist) void save(() => setBidEntry(opp, l.id, b.id, next));
  };
  /** The bidder a section is carried on, if any. */
  const sectionPick = (section: string) => bidders.find((b) => b.section === section && b.carried);
  const pickSection = async (section: string, b: BidSheetBidder | null) => {
    const before = bidders;
    setBidders((bs) => bs.map((x) => (x.section === section ? { ...x, carried: !!b && x.id === b.id } : x)));
    if (!(await save(() => carryBidder(opp, sheet.id, section, b?.id ?? null)))) setBidders(before);
  };
  const pickLine = async (l: BidSheetLine, b: BidSheetBidder | null) => {
    const before = { carry: l.carry, carry_bidder_id: l.carry_bidder_id ?? null };
    patchLine(l.id, b ? { carry_bidder_id: b.id, carry: null } : { carry_bidder_id: null });
    if (!(await save(() => carryLineBidder(opp, l.id, b?.id ?? null)))) patchLine(l.id, before);
  };
  /** Who this line is carried on, and why: its own pick, its section's, or none (a basis). */
  const carriedOn = (l: BidSheetLine): { b: BidSheetBidder; from: "line" | "section" } | null => {
    const own = l.carry_bidder_id ? bidders.find((b) => b.id === l.carry_bidder_id) : undefined;
    if (own) return { b: own, from: "line" };
    const sec = !l.carry ? sectionPick(l.section) : undefined;
    return sec ? { b: sec, from: "section" } : null;
  };
  const sheetField = (field: keyof BidSheet, v: string) => {
    setSheet((s) => ({ ...s, [field]: v }));
    void save(() => updateSheet(opp, sheet.id, field, v));
  };

  // ---------------------------------------------------------------- reading the sheet
  const [open, setOpen] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);
  const [filt, setFilt] = useState<"all" | Coverage>("all");
  const [order, setOrder] = useState<"big" | "code">("big");
  const [showOh, setShowOh] = useState(false);
  const [showNs, setShowNs] = useState(false);
  const [showBidders, setShowBidders] = useState(false);
  const [allNeeds, setAllNeeds] = useState(false);
  const [newBidder, setNewBidder] = useState("");
  const [openBidder, setOpenBidder] = useState<string | null>(null);

  /**
   * Every bidder on the line's section: amount is their leveled price (their bid, $0 when
   * it is in another line, the plug when excluded), quoted is what they actually bid.
   */
  const lineBids = (l: BidSheetLine) =>
    bidders
      .filter((b) => b.section === l.section)
      .map((b) => {
        const e = entryOf(l.id, b.id);
        const scope = e?.scope ?? "included";
        return { b, e, scope, label: bidderLabel(b.name), amount: leveledAmount(e) ?? 0, quoted: scope === "included" ? num(e?.amount) : 0 };
      });
  const liveCount = (l: BidSheetLine) => lineBids(l).filter((x) => x.quoted > 0 && !x.label.reference).length;
  const inScope = (l: BidSheetLine) => prices.get(l.id)!.status !== "excluded";

  const COVER: Record<Coverage, { label: string; chip: string; edge: string; dot: string }> = {
    solid: { label: "2+ bids", chip: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200", edge: "shadow-[inset_4px_0_0_#16a34a]", dot: "bg-emerald-600" },
    thin: { label: "1 bid", chip: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200", edge: "shadow-[inset_4px_0_0_#f59e0b]", dot: "bg-amber-500" },
    none: { label: "No live bid", chip: "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200", edge: "shadow-[inset_4px_0_0_#dc2626]", dot: "bg-red-600" },
  };

  const goSection = (section: Section) => {
    setTab(section === "A" ? "gc" : "lines");
    setSec(section);
    setOpen(null);
    setMode("estimate");
    setFilt("all");
    setSearch("");
    setOnlyMissing(false);
    setShowOh(false);
    setShowNs(false);
    setShowBidders(false);
    setOpenBidder(null);
  };
  const openLine = (l: BidSheetLine) => {
    goSection(l.section as Section);
    setOpen(l.id);
  };
  const sectionHealth = (section: Section) => {
    const scoped = lines.filter((l) => l.section === section && inScope(l));
    const priced = scoped.filter((l) => prices.get(l.id)!.status === "priced").length;
    return { total: scoped.length, priced, missing: scoped.length - priced };
  };
  const inScopeCount = lines.filter(inScope).length;
  const pricedCount = lines.filter((l) => prices.get(l.id)!.status === "priced").length;
  const completion = inScopeCount ? Math.round(100 * pricedCount / inScopeCount) : 0;

  /** What deserves a look before the bid goes out. */
  const flagsFor = (l: BidSheetLine) => {
    const p = prices.get(l.id)!;
    if (p.status === "excluded") return [];
    const f: string[] = [];
    const lb = lineBids(l).filter((x) => x.quoted > 0);
    const live = lb.filter((x) => !x.label.reference).length;
    if (p.status === "missing" || p.status === "self_pending") f.push(p.basis.replace(/ \+ EPC material$/, ""));
    if (l.required === "review") f.push("Marked Review");
    if (lb.length && !live && !carriedOn(l) && (l.carry ?? sheet.default_carry) !== "ahc") f.push("Priced from a past bid only, no live bid");
    if (live === 1 && (p.amount ?? 0) >= 100000) f.push(`Only one live bid on a ${fmt$(p.amount ?? 0)} line`);
    // A wide spread only matters on a line big enough to move the price.
    if (!isSubOverhead(l.code) && (p.amount ?? 0) >= SPREAD_MIN && p.bidCount >= 2 && p.low && p.high && p.high / p.low >= 2) f.push(`Bids ${(p.high / p.low).toFixed(1)}x apart (${fmt$(p.low)} to ${fmt$(p.high)})`);
    return f;
  };
  const needs = lines
    .map((l) => ({ l, f: flagsFor(l), amount: prices.get(l.id)!.amount ?? 0 }))
    .filter((x) => x.f.length)
    .sort((a, b) => b.amount - a.amount);

  // ---------------------------------------------------------------- overview tab
  const maxSection = Math.max(1, ...SECTIONS.map((s) => r.sections[s.code]));
  const pctOf = (v: unknown) => `${show(v) || "0"}%`;
  const build: { label: string; v: number; strong?: boolean }[] = [
    { label: "Direct cost", v: r.direct, strong: true },
    { label: `Insurance (${pctOf(sheet.insurance_pct)} of direct)`, v: r.insurance },
    { label: `Bond (${pctOf(sheet.bond_pct)} of sell)`, v: r.bond },
    { label: "Prevailing wage", v: r.prevailingWage },
    { label: "Sales tax on equipment", v: r.salesTax },
    { label: "State contractor bond / tax", v: r.stateTax },
    { label: "Escalation", v: r.escalation },
    { label: "Allowances", v: r.allowances },
    { label: "Base cost", v: r.base, strong: true },
    { label: `Contingency (${pctOf(sheet.contingency_pct)} of base)`, v: r.contingency },
    { label: `Overhead (${pctOf(sheet.overhead_pct)} of base)`, v: r.overhead },
    { label: `Profit (${pctOf(sheet.profit_pct)} of sell)`, v: r.profit },
  ].filter((x) => x.strong || x.v > 0);
  const markups = r.insurance + r.bond + r.prevailingWage + r.salesTax + r.stateTax + r.escalation + r.allowances;
  const stack = [
    { title: "Direct cost", v: r.direct, cls: "bg-blue-900" },
    { title: "Insurance, bond, taxes, escalation", v: markups, cls: "bg-blue-600" },
    { title: "Contingency and overhead", v: r.contingency + r.overhead, cls: "bg-blue-300" },
    { title: "Profit", v: r.profit, cls: "bg-amber-500" },
  ].filter((g) => g.v > 0);

  const overviewTab = (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start gap-4">
        <section className="min-w-0 flex-[999_1_520px] rounded-lg border bg-card p-3">
          <h2 className="px-3 pt-1 text-base font-semibold">Where the money goes</h2>
          <p className="px-3 pb-2 text-sm text-muted-foreground">Direct cost by section. Click a section to open its lines.</p>
          {SECTIONS.map((s) => {
            const ls = lines.filter((l) => l.section === s.code);
            const scoped = ls.filter(inScope);
            const live = new Set<string>();
            for (const l of scoped) for (const x of lineBids(l)) if (x.quoted > 0 && !x.label.reference) live.add(x.label.who);
            const sub =
              s.code === "A"
                ? `Built from the schedule: ${show(sheet.precon_weeks) || 0} wk precon, ${show(sheet.construction_weeks) || 0} wk on site, ${show(sheet.closeout_weeks) || 0} wk closeout`
                : `${sectionHealth(s.code).priced} of ${scoped.length} priced | ${ls.length - scoped.length} excluded | ${live.size} live bidder${live.size === 1 ? "" : "s"}`;
            return (
              <button
                key={s.code}
                type="button"
                onClick={() => goSection(s.code)}
                className="grid w-full grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-3 rounded-xl border border-transparent px-3 py-3 text-left transition-colors hover:border-border hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-md bg-blue-50 font-bold text-blue-900 dark:bg-blue-950 dark:text-blue-200">{s.code}</span>
                <span className="min-w-0 space-y-1.5">
                  <span className="flex flex-wrap items-baseline gap-2">
                    <span className="font-semibold">{s.name}</span>
                    <span className="text-xs text-muted-foreground">{sub}</span>
                  </span>
                  <span className="block h-2 overflow-hidden rounded bg-muted">
                    <span className="block h-2 rounded bg-blue-700" style={{ width: `${Math.max(0, (r.sections[s.code] / maxSection) * 100)}%` }} />
                  </span>
                </span>
                <span className="text-right">
                  <span className="block font-semibold tabular-nums">{fmt$(r.sections[s.code])}</span>
                  <span className="block text-xs text-muted-foreground">{r.direct ? Math.round((r.sections[s.code] / r.direct) * 100) : 0}% of direct</span>
                </span>
              </button>
            );
          })}
        </section>

        <section className="min-w-0 flex-[1_1_360px] rounded-lg border bg-card p-4">
          <h2 className="text-base font-semibold">How the price builds</h2>
          <p className="mb-3 text-sm text-muted-foreground">Direct cost, then markups, to the sell price.</p>
          {r.sell > 0 && (
            <>
              <div className="mb-2 flex h-3.5 gap-0.5 overflow-hidden rounded-full">
                {stack.map((g) => (
                  <span key={g.title} title={`${g.title} ${fmt$(g.v)}`} className={g.cls} style={{ width: `${(g.v / r.sell) * 100}%` }} />
                ))}
              </div>
              <div className="mb-4 flex flex-wrap gap-x-4 gap-y-1">
                {stack.map((g) => (
                  <span key={g.title} className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span className={cn("inline-block h-2.5 w-2.5 rounded-sm", g.cls)} />
                    {g.title} {fmt$(g.v)}
                  </span>
                ))}
              </div>
            </>
          )}
          <div className="text-sm">
            {build.map((b) => (
              <div key={b.label} className={cn("flex justify-between gap-3 border-t py-1.5", b.strong ? "font-semibold" : "text-muted-foreground")}>
                <span>{b.strong ? b.label : `+ ${b.label}`}</span>
                <span className="tabular-nums">{fmt$(b.v)}</span>
              </div>
            ))}
            <div className="flex justify-between gap-3 border-t-2 border-foreground pt-2 text-base font-bold">
              <span>Sell price</span>
              <span className="tabular-nums">{fmt$(r.sell)}</span>
            </div>
          </div>
        </section>
      </div>

      <section className="rounded-lg border bg-card p-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-3 pb-2 pt-1">
          <div>
            <h2 className="text-base font-semibold">Worth a look before this goes out</h2>
            <p className="text-sm text-muted-foreground">Lines with no price, marked Review, priced from a past bid only, big lines with one bid, and bids far apart.</p>
          </div>
          <span className="text-sm text-muted-foreground">{needs.length} lines</span>
        </div>
        {needs.length === 0 && <p className="px-3 py-3 text-sm text-muted-foreground">Nothing stands out.</p>}
        {(allNeeds ? needs : needs.slice(0, NEEDS_SHOWN)).map(({ l, f, amount }) => (
          <button
            key={l.id}
            type="button"
            onClick={() => openLine(l)}
            className="grid w-full grid-cols-[64px_minmax(0,1fr)_120px] items-center gap-3 border-t px-3 py-2.5 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="font-mono text-xs text-muted-foreground">{l.code}</span>
            <span className="min-w-0">
              <span className="block font-medium">{l.name}</span>
              <span className="block text-xs text-amber-800 dark:text-amber-300">{f.join(" · ")}</span>
            </span>
            <span className="text-right font-semibold tabular-nums">{fmt$(amount)}</span>
          </button>
        ))}
        {needs.length > NEEDS_SHOWN && (
          <button type="button" onClick={() => setAllNeeds((v) => !v)} className="w-full border-t px-3 py-2.5 text-left text-sm text-blue-700 hover:underline dark:text-blue-300">
            {allNeeds ? "Show the biggest only" : `Show all ${needs.length}`}
          </button>
        )}
      </section>
    </div>
  );

  // ---------------------------------------------------------------- lines tab
  const secLines = lines.filter((l) => l.section === sec);
  const secBidders = bidders.filter((b) => b.section === sec);
  const priced = secLines.filter(inScope);
  const counts: Record<"all" | Coverage, number> = { all: priced.length, solid: 0, thin: 0, none: 0 };
  for (const l of priced) counts[coverage(liveCount(l))]++;
  const matchesSearch = (l: BidSheetLine) => !search.trim() || [l.code, l.name, l.notes, l.uom].some((v) => (v ?? "").toLowerCase().includes(search.trim().toLowerCase()));
  const pass = (l: BidSheetLine) => matchesSearch(l) && (!onlyMissing || prices.get(l.id)!.status !== "priced") && (filt === "all" || coverage(liveCount(l)) === filt);
  const sorted = (ls: BidSheetLine[]) => (order === "big" ? [...ls].sort((a, b) => (prices.get(b.id)!.amount ?? 0) - (prices.get(a.id)!.amount ?? 0)) : ls);
  const work = sorted(priced.filter((l) => !isSubOverhead(l.code) && pass(l)));
  const ohAll = priced.filter((l) => isSubOverhead(l.code));
  const oh = sorted(ohAll.filter(pass));
  const ohOpen = showOh || oh.some((l) => l.id === open);
  const ns = secLines.filter((l) => !inScope(l) && matchesSearch(l) && !onlyMissing);
  const nsOpen = showNs || ns.some((l) => l.id === open);

  // ---------------------------------------------------------------- leveling table
  const levelIds = secLines.filter((l) => !["excluded", "self_pending"].includes(prices.get(l.id)!.status)).map((l) => l.id);
  const levelRows = secBidders
    .map((b) => ({ b, label: bidderLabel(b.name), lv: levelBidder(levelIds, (id) => entryOf(id, b.id)) }))
    .filter((x) => x.lv.covered > 0 || x.b.carried)
    .sort((a, b) => Number(a.label.reference) - Number(b.label.reference) || a.lv.gaps - b.lv.gaps || a.lv.total - b.lv.total);
  const mixedLow = levelIds.reduce((t, id) => t + (prices.get(id)!.low ?? 0), 0);
  const secCarried = sectionPick(sec);
  const secHoles = secCarried ? levelIds.filter((id) => prices.get(id)!.status === "missing").length : 0;
  const unit = sec === "D" ? "vendor" : "sub";
  const levelTable = secBidders.length > 0 && (
    <div className="mx-4 mb-4 rounded-lg border">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-3 pb-1 pt-3">
        <h3 className="text-sm font-semibold">Level the {unit}s</h3>
        <span className="text-xs text-muted-foreground">
          {secCarried ? `Section carried on ${bidderLabel(secCarried.name).who}` : "No single " + unit + " carried: each line takes its carry basis"}
        </span>
      </div>
      <p className="px-3 pb-2 text-xs text-muted-foreground">
        Each {unit}&apos;s price over the {levelIds.length} lines in scope, with what they excluded plugged at our number. Carry one to price the whole section on what you would actually sign.
        {sec === "D" ? " Vendors usually quote one item each, so carry them line by line instead." : ""}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr>
              <th className={th}>{sec === "D" ? "Vendor" : "Sub"}</th>
              <th className={cn(th, "text-right")}>Covers</th>
              <th className={cn(th, "text-right")}>Quoted</th>
              <th className={cn(th, "text-right")}>Our plugs</th>
              <th className={cn(th, "text-right")}>Leveled total</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {levelRows.map(({ b, label, lv }) => {
              const partial = lv.covered < lv.lines / 2;
              const isOpen = openBidder === b.id;
              return (
                <Fragment key={b.id}>
                  <tr className={cn("border-t", b.carried && "bg-blue-50/60 dark:bg-blue-950/30")}>
                    <td className="px-2 py-2">
                      <span className="font-medium">{label.who}</span>
                      {label.reference && <span className="ml-1.5 rounded bg-muted px-1 py-0.5 text-[10px] font-semibold uppercase">Past bid</span>}
                      {b.carried && <span className="ml-1.5 rounded bg-foreground px-1 py-0.5 text-[10px] font-semibold uppercase text-background">Carried</span>}
                      <span className="block text-xs text-muted-foreground">
                        {[label.detail, BIDDER_STATUS[b.status] ?? b.status].filter(Boolean).join(" - ")}
                        {b.proposal_url && (
                          <>
                            {" - "}
                            <a href={b.proposal_url} target="_blank" rel="noreferrer" className="text-blue-700 hover:underline dark:text-blue-300">
                              Proposal
                            </a>
                          </>
                        )}
                      </span>
                      {b.exclusions && <span className="block max-w-md truncate text-xs text-amber-800 dark:text-amber-300" title={b.exclusions}>Excludes: {b.exclusions}</span>}
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">
                      {lv.covered} of {lv.lines}
                      {lv.gaps > 0 && <span className="block text-xs text-amber-800 dark:text-amber-300">{lv.gaps} with no price</span>}
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">{fmt$(lv.quoted)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{lv.plugs ? fmt$(lv.plugs) : "-"}</td>
                    <td className="px-2 py-2 text-right font-semibold tabular-nums">
                      {fmt$(lv.total)}
                      {partial && <span className="block text-xs font-normal text-muted-foreground">Partial scope</span>}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-right">
                      <button type="button" className="mr-3 text-xs text-muted-foreground hover:text-foreground hover:underline" aria-expanded={isOpen} onClick={() => setOpenBidder(isOpen ? null : b.id)}>
                        {isOpen ? "Close" : "Exclusions"}
                      </button>
                      {b.carried ? (
                        <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => void pickSection(sec, null)}>
                          Stop carrying
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          className="h-7"
                          title={partial ? `${label.who} priced ${lv.covered} of ${lv.lines} lines. Carry them on their own lines instead, from each line.` : undefined}
                          variant={partial ? "outline" : "default"}
                          onClick={() => void pickSection(sec, b)}
                        >
                          Carry
                        </Button>
                      )}
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className="border-t bg-muted/30">
                      <td colSpan={6} className="px-3 py-3">
                        <div className="grid gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                          <label className="grid gap-1 text-xs font-semibold text-muted-foreground">
                            Exclusions and qualifications, as their proposal states them
                            <NoteBox
                              label={`${label.who} exclusions`}
                              placeholder="Paste their exclusions and qualifications"
                              value={b.exclusions ?? ""}
                              onSave={(v) => {
                                setBidders((bs) => bs.map((x) => (x.id === b.id ? { ...x, exclusions: v.trim() || null } : x)));
                                void save(() => updateBidder(opp, b.id, "exclusions", v));
                              }}
                            />
                          </label>
                          <label className="grid content-start gap-1 text-xs font-semibold text-muted-foreground">
                            Link to their proposal (Drive)
                            <Cell
                              label={`${label.who} proposal link`}
                              align="left"
                              className="w-full"
                              placeholder="https://drive.google.com/..."
                              value={b.proposal_url ?? ""}
                              onSave={async (v) => {
                                if (await save(() => updateBidder(opp, b.id, "proposal_url", v))) setBidders((bs) => bs.map((x) => (x.id === b.id ? { ...x, proposal_url: v.trim() || null } : x)));
                              }}
                            />
                          </label>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            <tr className="border-t bg-muted/40 text-muted-foreground">
              <td className="px-2 py-2" colSpan={4}>
                Lowest leveled price on every line, mixed {unit}s. A floor to compare against, not a price anyone signs.
              </td>
              <td className="px-2 py-2 text-right tabular-nums">{fmt$(mixedLow)}</td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>
      {secHoles > 0 && (
        <p className="border-t px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
          {secHoles} line{secHoles === 1 ? "" : "s"} in this section {secHoles === 1 ? "has" : "have"} no price from {bidderLabel(secCarried!.name).who}. Open {secHoles === 1 ? "it" : "them"} below to enter their price, plug what they excluded, or carry another {unit} on that line.
        </p>
      )}
    </div>
  );

  function carryBoxes(l: BidSheetLine, p: LinePrice) {
    const current = (l.carry as Carry | null) ?? (sheet.default_carry as Carry);
    const value: Record<Carry, number | null> = { low: p.low, avg: p.avg, high: p.high, ahc: l.ahc_estimate == null || l.ahc_estimate === "" ? null : Number(l.ahc_estimate) };
    const on = carriedOn(l);
    const secPick = sectionPick(l.section);
    const box = (key: string, title: string, amount: number | null, isOn: boolean, onClick: () => void, disabled = false) => (
      <button
        key={key}
        type="button"
        aria-pressed={isOn}
        disabled={disabled}
        onClick={onClick}
        className={cn(
          "rounded-lg border px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          isOn ? "border-foreground bg-foreground text-background" : disabled ? "cursor-not-allowed border-dashed text-muted-foreground opacity-60" : "bg-background hover:bg-accent",
        )}
      >
        <span className="block text-xs opacity-80">{title}</span>
        <span className="block text-base font-bold tabular-nums">{amount == null ? (isOn ? "No price" : "n/a") : fmt$(amount)}</span>
      </button>
    );
    const leveledFor = (b: BidSheetBidder) => leveledAmount(entryOf(l.id, b.id));
    return (
      <div className="space-y-2">
        <div className="text-sm font-semibold">Which price goes in our bid</div>
        <div role="group" aria-label={`${l.code} carry`} className={cn("grid grid-cols-2 gap-2 sm:grid-cols-3", BOX_COLS[4 + (on?.from === "line" ? 1 : 0) + (secPick ? 1 : 0)])}>
          {on?.from === "line" && box("line", `${bidderLabel(on.b.name).who}, picked on this line (carried)`, leveledFor(on.b), true, () => void pickLine(l, null))}
          {secPick &&
            box(
              "section",
              `${bidderLabel(secPick.name).who}, the section's sub${on?.from === "section" ? " (carried)" : ""}`,
              leveledFor(secPick),
              on?.from === "section",
              () => {
                if (on?.from === "line") void pickLine(l, null);
                if (l.carry) lineField(l, "carry", "");
              },
            )}
          {(Object.keys(CARRY_LABEL) as Carry[]).map((c) =>
            box(
              c,
              `${CARRY_LABEL[c]}${!on && current === c ? " (carried)" : !secPick && c === sheet.default_carry ? " (sheet default)" : ""}`,
              value[c],
              !on && current === c,
              // With a section sub, the sheet default has to be written out, or the line
              // would fall back to following the sub.
              () => lineField(l, "carry", !secPick && c === sheet.default_carry ? "" : c),
              value[c] == null,
            ),
          )}
        </div>
        {on?.from === "line" && <p className="text-xs text-muted-foreground">Click it to go back to {secPick ? `the section's sub, ${bidderLabel(secPick.name).who}` : "the carry basis"}.</p>}
        {l.material === "epc" && l.section !== "D" && <p className="text-xs text-muted-foreground">Plus AHC-bought material of {fmt$(num(l.epc_material_amount))}, already in the carried price.</p>}
      </div>
    );
  }

  function lineHistory(l:BidSheetLine){
    if(!props.canRunRfp)return null;
    const eligible=props.benchmarkRates.filter(x=>x.line_code===l.code);
    const wages=Array.from(new Set(eligible.map(x=>x.wage_basis))).sort();
    const wage=wages.includes(benchmarkWage)?benchmarkWage:"";
    const current=prices.get(l.id)?.amount??null;
    const bases=[{basis:"mwdc",quantity:mwDc??0},{basis:"mwac",quantity:Number(benchmarkMwAc)||0},{basis:"site",quantity:1},{basis:"lf",quantity:l.uom.toUpperCase()==="LF"?num(l.qty):0}];
    const matches=props.benchmarkState&&wage?bases.flatMap(b=>{const stats=benchmark(eligible,{state:props.benchmarkState!,lineCode:l.code,basis:b.basis,quantity:b.quantity,wageBasis:wage,today:todayIso()});return stats?[{...b,stats}]:[]}):[];
    return <section className="rounded-xl border bg-muted/20 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="text-sm font-semibold">Historical pricing</h3><Link className="text-xs font-medium text-blue-700 hover:underline dark:text-blue-300" href={`/bd/opportunities/${opp}/benchmarks`}>Full benchmark review</Link></div>
      <p className="mt-1 text-xs text-muted-foreground">Verified same-state and scope-code observations within 12 months. Informational only; never changes the carry basis.</p>
      {props.benchmarkError?<p className="mt-3 text-sm text-amber-700 dark:text-amber-300">Historical pricing could not be loaded.</p>:!props.benchmarkState?<p className="mt-3 text-sm text-muted-foreground">Set the opportunity state before comparing.</p>:!eligible.length?<p className="mt-3 text-sm text-muted-foreground">No eligible historical observations for this scope.</p>:<>
      <div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="grid gap-1 text-xs text-muted-foreground">Confirmed wage basis<select className={inputCls} value={wage} onChange={e=>setBenchmarkWage(e.target.value)}><option value="">Select wage basis</option>{wages.map(w=><option key={w}>{w}</option>)}</select></label><label className="grid gap-1 text-xs text-muted-foreground">Verified MW AC (optional)<input type="number" min="0" step="any" className={inputCls} value={benchmarkMwAc} onChange={e=>setBenchmarkMwAc(e.target.value)}/></label></div>
      {!wage?<p className="mt-3 text-sm text-muted-foreground">Select the confirmed wage basis to compare.</p>:matches.length===0?<p className="mt-3 text-sm text-muted-foreground">No comparable observations at the supplied scale.</p>:<div className="mt-3 grid gap-2">{matches.map(({basis,stats})=><div key={basis} className="rounded-lg border bg-background p-3"><div className="flex flex-wrap justify-between gap-2"><span className="text-sm font-medium">{SCALE_BASES.find(x=>x.value===basis)?.label} ({stats.count} observations)</span><span className="text-xs text-muted-foreground">{current==null?"Unpriced":current<stats.low?"Below range":current>stats.high?"Above range":"In range"}</span></div><div className="mt-2 grid grid-cols-3 gap-2">{[["Low",stats.low],["Median",stats.median],["High",stats.high]].map(([label,value])=><div key={label} className="text-xs text-muted-foreground">{label}<div className="mt-1 font-semibold tabular-nums text-foreground">{fmt$(Number(value))}</div></div>)}</div></div>)}</div>}
      </>}
    </section>;
  }

  function lineDetail(l: BidSheetLine) {
    const p = prices.get(l.id)!;
    const isD = l.section === "D";
    const lb = lineBids(l);
    const current = (l.carry as Carry | null) ?? (sheet.default_carry as Carry);
    const priced = lb.filter((x) => x.amount > 0);
    const carriedHere = carriedOn(l);
    return (
      <div className="space-y-6 px-5 py-5 sm:px-7">
        {p.status !== "excluded" && p.status !== "self_pending" && carryBoxes(l, p)}

        <div className="space-y-2">
          <div className="text-sm font-semibold">{isD ? "Vendor quotes" : "Bids"}{secBidders.length ? "" : `: no ${isD ? "vendors" : "bidders"} on this section yet`}</div>
          {lb.length > 0 && (
            <>
              <p className="text-xs text-muted-foreground">
                Say what each price covers. Excluded: they left it out, so enter what it would cost us (the plug). In another line: they carry it inside another line&apos;s price.
              </p>
              <div className="max-w-4xl overflow-x-auto rounded-lg border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50">
                    <tr>
                      <th className={th}>{isD ? "Vendor" : "Bidder"}</th>
                      <th className={th}>Bid date</th>
                      <th className={th}>Covers</th>
                      <th className={cn(th, "text-right")}>Price</th>
                      <th className={cn(th, "text-right")}>Leveled</th>
                      <th className={th} />
                    </tr>
                  </thead>
                  <tbody>
                    {[...lb]
                      .sort((a, b) => (a.amount || Infinity) - (b.amount || Infinity))
                      .map(({ b, e, scope, label, amount }) => {
                        const k = `${l.id}:${b.id}`;
                        const carried = carriedHere
                          ? carriedHere.b.id === b.id
                          : amount > 0 && ((current === "low" && amount === p.low) || (current === "high" && amount === p.high) || (priced.length === 1 && current !== "ahc"));
                        const low = !carried && priced.length > 1 && amount > 0 && amount === p.low;
                        const hole = leveledAmount(e) == null;
                        return (
                          <tr key={b.id} className="border-t align-top">
                            <td className="px-2 py-1.5">
                              <span className="font-medium">{label.who}</span>
                              {label.reference && <span className="ml-1.5 rounded bg-muted px-1 py-0.5 text-[10px] font-semibold uppercase">Past bid</span>}
                              {carried && <span className="ml-1.5 rounded bg-foreground px-1 py-0.5 text-[10px] font-semibold uppercase text-background">Carried</span>}
                              {low && <span className="ml-1.5 rounded bg-emerald-100 px-1 py-0.5 text-[10px] font-semibold uppercase text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">Low</span>}
                            </td>
                            <td className="px-2 py-1.5 text-xs text-muted-foreground">{label.detail || "-"}</td>
                            <td className="px-2 py-1.5">
                              <select
                                aria-label={`What ${label.who}'s price covers on ${l.code}`}
                                className={cn(inputCls, "h-8 text-xs", scope !== "included" && "border-amber-400 dark:border-amber-600")}
                                value={scope}
                                onChange={(ev) => putEntry(l, b, { scope: ev.target.value as BidScope })}
                              >
                                {(Object.keys(BID_SCOPE_LABEL) as BidScope[]).map((sc) => (
                                  <option key={sc} value={sc}>{BID_SCOPE_LABEL[sc]}</option>
                                ))}
                              </select>
                            </td>
                            <td className="px-2 py-1.5 text-right">
                              {scope === "included" ? (
                                <Cell
                                  label={`${b.name} price for ${l.code}`}
                                  className={cn("w-32", carried && "font-semibold")}
                                  placeholder="No bid"
                                  value={bids[k]?.amount ?? ""}
                                  onLive={(v) => putEntry(l, b, { amount: v.replace(/[$,\s]/g, "") }, false)}
                                  onSave={(v) => putEntry(l, b, { amount: v.replace(/[$,\s]/g, "") })}
                                />
                              ) : scope === "excluded" ? (
                                <Cell
                                  label={`Plug for ${b.name} on ${l.code}`}
                                  className="w-32 border-amber-400 dark:border-amber-600"
                                  placeholder="Our plug $"
                                  value={bids[k]?.plug ?? ""}
                                  onLive={(v) => putEntry(l, b, { plug: v.replace(/[$,\s]/g, "") }, false)}
                                  onSave={(v) => putEntry(l, b, { plug: v.replace(/[$,\s]/g, "") })}
                                />
                              ) : (
                                <span className="inline-block py-1.5 text-xs text-muted-foreground">In their other lines</span>
                              )}
                            </td>
                            <td className={cn("px-2 py-1.5 text-right tabular-nums", hole && "text-amber-800 dark:text-amber-300")}>
                              {hole ? (scope === "excluded" ? "Needs a plug" : "No price") : fmt$(leveledAmount(e)!)}
                            </td>
                            <td className="px-2 py-1.5 text-right">
                              {carriedHere?.from === "line" && carriedHere.b.id === b.id ? (
                                <button type="button" className="whitespace-nowrap text-xs text-blue-700 hover:underline dark:text-blue-300" onClick={() => void pickLine(l, null)}>
                                  Stop carrying
                                </button>
                              ) : (
                                <button type="button" className="whitespace-nowrap text-xs text-blue-700 hover:underline dark:text-blue-300" onClick={() => void pickLine(l, b)}>
                                  Carry on this line
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-end gap-x-6 gap-y-3 text-sm">
          <label className="grid gap-1 text-xs text-muted-foreground">
            Quantity
            {l.uom === "LS" ? (
              <span className="py-1.5 text-sm text-foreground">Lump sum</span>
            ) : (
              <span className="inline-flex items-center gap-1">
                <Cell label={`${l.code} quantity`} className="w-24" value={show(l.qty)} onSave={(v) => lineField(l, "qty", v)} />
                <span className="text-sm text-foreground">{l.uom}</span>
              </span>
            )}
          </label>
          {!isD && (
            <div className="grid gap-1 text-xs text-muted-foreground">
              Who installs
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
            </div>
          )}
          <div className="grid gap-1 text-xs text-muted-foreground">
            Material
            <Seg
              label={`${l.code} who furnishes material`}
              value={l.material}
              onPick={(v) => lineField(l, "material", v)}
              options={isD ? [{ v: "epc", label: "AHC buys" }, { v: "owner", label: "Owner" }] : [{ v: "sub", label: "Sub" }, { v: "epc", label: "AHC buys" }, { v: "owner", label: "Owner" }]}
            />
          </div>
          {l.material === "epc" && !isD && (
            <label className="grid gap-1 text-xs text-muted-foreground">
              AHC material $
              <Cell label={`${l.code} EPC material cost`} className="w-28" value={show(l.epc_material_amount)} onLive={(v) => patchLine(l.id, { epc_material_amount: v.replace(/[$,\s]/g, "") })} onSave={(v) => lineField(l, "epc_material_amount", v)} />
            </label>
          )}
          <label className="grid gap-1 text-xs text-muted-foreground">
            AHC estimate $
            <Cell label={`${l.code} AHC estimate`} className="w-28" value={show(l.ahc_estimate)} onLive={(v) => patchLine(l.id, { ahc_estimate: v.replace(/[$,\s]/g, "") })} onSave={(v) => lineField(l, "ahc_estimate", v)} />
          </label>
        </div>
        {(l.qty_note || l.qty_source === "takeoff") && (
          <p className="text-xs text-muted-foreground">
            {l.qty_source === "takeoff" && <span className="mr-2 rounded bg-blue-50 px-1.5 py-0.5 text-blue-800 dark:bg-blue-950 dark:text-blue-200">From takeoff</span>}
            {l.qty_note}
          </p>
        )}

        {lineHistory(l)}
        <label className="grid max-w-3xl gap-1 text-xs font-semibold text-muted-foreground">
          Notes
          <NoteBox label={`${l.code} note`} value={l.notes ?? ""} onSave={(v) => lineField(l, "notes", v)} />
        </label>
      </div>
    );
  }

  function lineRow(l: BidSheetLine) {
    const p = prices.get(l.id)!;
    const isOpen = open === l.id;
    const excluded = p.status === "excluded";
    // Bids actually quoted on this line. A plug is our number and "in another line" is $0
    // here; neither is a bid, so neither counts toward coverage.
    const lb = lineBids(l).filter((x) => x.quoted > 0);
    const live = lb.filter((x) => !x.label.reference);
    const cov = COVER[coverage(live.length)];
    const scopeNotes = lineBids(l)
      .filter((x) => x.e && x.scope !== "included")
      .map((x) => `${x.label.who} ${x.scope === "excluded" ? "excludes it" : "has it in another line"}`);
    const current = (l.carry as Carry | null) ?? (sheet.default_carry as Carry);
    const summary = excluded
      ? p.basis
      : !lb.length
        ? l.ahc_estimate != null && l.ahc_estimate !== "" ? "No bids yet, using the AHC estimate" : "No bids yet"
        : !live.length
          ? `Priced from a past bid (${lb[0].label.who.replace(/^Past bids: /, "")})`
          : lb.length === 1
            ? `Bid by ${lb[0].label.who}`
            : `${lb.length} bids, ${fmt$(Math.min(...lb.map((x) => x.quoted)))} to ${fmt$(Math.max(...lb.map((x) => x.quoted)))}${live.length < lb.length ? " (includes a past bid)" : ""}`;
    const summaryText = excluded || !scopeNotes.length ? summary : `${summary}. ${scopeNotes.join(", ")}`;
    const carriedHere = carriedOn(l);
    const how =
      p.status !== "priced"
        ? ""
        : carriedHere
          ? `${carriedHere.from === "line" ? "Picked: " : ""}${p.basis.replace(/ \+ EPC material$/, "")}${l.material === "epc" && l.section !== "D" ? " + material" : ""}`
          : (!lb.length || current === "ahc" ? "AHC estimate" : lb.length === 1 ? "The only bid" : CARRY_LABEL[current]) + (l.material === "epc" && l.section !== "D" ? " + material" : "");
    return (
      <div key={l.id} id={`line-${l.id}`} className={cn("mx-3 mb-2 overflow-hidden rounded-xl border bg-card transition-colors hover:border-blue-300 dark:hover:border-blue-800 sm:mx-5", isOpen && "border-blue-400 bg-blue-50/50 dark:bg-blue-950/20")}>
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => setOpen(isOpen ? null : l.id)}
          className="grid w-full grid-cols-[minmax(0,1fr)_auto_16px] items-center gap-3 px-4 py-4 text-left hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="min-w-0 space-y-1.5">
            <span className="block text-[11px] font-medium tracking-wide text-muted-foreground">{l.code} / {l.uom === "LS" ? "Lump sum" : `${l.qty == null || l.qty === "" ? "Quantity not set" : num(l.qty).toLocaleString("en-US")} ${l.uom ?? ""}`}</span>
            <span className="flex flex-wrap items-center gap-2">
              <span className={cn("font-semibold", excluded && "font-normal text-muted-foreground")}>{l.name}</span>
              {!excluded && <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", cov.chip)}>{cov.label}</span>}
              {l.required === "review" && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-900 dark:bg-amber-950 dark:text-amber-200">Review</span>}
            </span>
            <span className="block text-xs text-muted-foreground">{summaryText}</span>
          </span>
          <span className="text-right">
            {p.status === "missing" ? (
              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200">{carriedHere ? p.basis.replace(/ \+ EPC material$/, "") : "No price yet"}</span>
            ) : p.status === "self_pending" ? (
              <span className="text-xs text-muted-foreground">Phase 2</span>
            ) : excluded ? (
              <span className="text-sm text-muted-foreground">$0</span>
            ) : (
              <>
                <span className="block text-base font-bold tabular-nums">{fmt$(p.amount ?? 0)}</span>
                <span className="block text-xs text-muted-foreground">{how}</span>
              </>
            )}
          </span>
          <ChevronRight aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
        </button>
      </div>
    );
  }

  const groupHead = (title: string, sub: string, isOpen: boolean, toggle: () => void) => (
    <div className="flex flex-wrap items-baseline gap-2 border-b bg-muted/40 px-4 py-3">
      <span className="text-sm font-semibold">{title}</span>
      <span className="text-xs text-muted-foreground">{sub}</span>
      <button type="button" aria-expanded={isOpen} onClick={toggle} className="ml-auto text-sm text-blue-700 hover:underline dark:text-blue-300">
        {isOpen ? "Hide" : "Show"}
      </button>
    </div>
  );

  const biddersAdmin = (
    <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 p-2 text-sm">
      {secBidders.length === 0 && <span className="text-muted-foreground">No {sec === "D" ? "vendors" : "bidders"} yet.</span>}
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
    </div>
  );

  const linesTab = (
    <div className="space-y-3">
      <section className="overflow-hidden rounded-lg border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-2 pt-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Section {sec}</p>
            <h2 className="text-2xl font-semibold tracking-tight">{SECTION_NAME[sec]}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{sectionHealth(sec).priced} of {sectionHealth(sec).total} in-scope lines priced</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" aria-expanded={showBidders} onClick={() => setShowBidders((v) => !v)}>
              {sec === "D" ? "Vendors" : "Bidders"} ({secBidders.length})
            </Button>
            {sec === "C" && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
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
        </div>
        <div className="mx-4 mb-4 grid gap-3 rounded-xl border bg-muted/25 p-4 sm:grid-cols-3">
          <div><div className="text-xs text-muted-foreground">Carried direct cost</div><div className="mt-1 text-xl font-semibold tabular-nums">{fmt$(r.sections[sec])}</div></div>
          <div><div className="text-xs text-muted-foreground">Unpriced scope lines</div><div className={cn("mt-1 text-xl font-semibold tabular-nums", sectionHealth(sec).missing > 0 && "text-amber-700 dark:text-amber-300")}>{sectionHealth(sec).missing}</div></div>
          <div><div className="text-xs text-muted-foreground">Registered bidders / vendors</div><div className="mt-1 text-xl font-semibold tabular-nums">{secBidders.length}</div></div>
        </div>
        <div className="mx-4 mb-4 flex flex-wrap items-center gap-2">
          <Seg label="Working view" value={mode} onPick={(v: "estimate" | "leveling") => setMode(v)} options={[{v:"estimate",label:"Estimate"},{v:"leveling",label:"Bid leveling"}]} />
          <span className="text-xs text-muted-foreground">{mode === "estimate" ? "Open a scope item to inspect or edit its pricing." : "Compare quotes, exclusions, plugs and carried bidder."}</span>
        </div>
        {(showBidders || mode === "leveling") && <div className="px-4 pb-3">{biddersAdmin}</div>}
        {mode === "leveling" && (levelTable || <div className="mx-4 mb-4 rounded-xl border border-dashed p-5 text-sm text-muted-foreground">Add a bidder or vendor above to compare pricing. You can enter internal estimates without a vendor quote.</div>)}

        <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
          <label className="flex min-w-[180px] flex-1 items-center gap-2 rounded-lg border bg-background px-3"><Search aria-hidden="true" className="h-4 w-4 text-muted-foreground"/><input aria-label="Search scope items" className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none" placeholder="Find scope, code or notes..." value={search} onChange={(e)=>setSearch(e.target.value)}/></label>
          <Button type="button" size="sm" variant={onlyMissing ? "default" : "outline"} aria-pressed={onlyMissing} onClick={()=>setOnlyMissing(v=>!v)}>Needs price</Button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-3">
          <div role="group" aria-label="Show lines" className="flex flex-wrap gap-1.5">
            {(
              [
                ["all", "All coverage", "bg-zinc-400"],
                ["solid", COVER.solid.label, COVER.solid.dot],
                ["thin", COVER.thin.label, COVER.thin.dot],
                ["none", COVER.none.label, COVER.none.dot],
              ] as const
            ).map(([k, t, dot]) => (
              <button
                key={k}
                type="button"
                aria-pressed={filt === k}
                onClick={() => setFilt(k)}
                className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm", filt === k ? "border-foreground bg-foreground text-background" : "bg-background hover:bg-accent")}
              >
                <span className={cn("inline-block h-2 w-2 rounded-full", dot)} />
                {t} &middot; {counts[k]}
              </button>
            ))}
          </div>
          <Seg
            label="Order"
            value={order}
            onPick={setOrder}
            options={[
              { v: "big", label: "Biggest first" },
              { v: "code", label: "Workbook order" },
            ]}
          />
        </div>

        <div className="flex items-center justify-between border-t px-5 pb-3 pt-4 text-xs font-medium uppercase tracking-wider text-muted-foreground"><span>Scope items</span><span>Carried price</span></div>
        {work.length === 0 && <p className="px-5 py-5 text-sm text-muted-foreground">No scope items match these filters.</p>}
        {work.map(lineRow)}

        {ohAll.length > 0 && (
          <>
            {groupHead(
              `The subs' own overhead and insurance · ${fmt$(ohAll.reduce((s, l) => s + (prices.get(l.id)!.amount ?? 0), 0))}`,
              `${ohAll.length} lines: supervision, temporary facilities, safety, cleanup, insurance and bond, as the subs priced them`,
              ohOpen,
              () => setShowOh(!ohOpen),
            )}
            {ohOpen && oh.map(lineRow)}
          </>
        )}
        {ns.length > 0 && (
          <>
            {groupHead(`Not in scope · ${ns.length} lines`, "Carried at $0. Open one to put it back in scope.", nsOpen, () => setShowNs(!nsOpen))}
            {nsOpen && ns.map(lineRow)}
          </>
        )}
      </section>
    </div>
  );

  // ---------------------------------------------------------------- bidders tab
  const companies = (() => {
    const m = new Map<string, { who: string; reference: boolean; details: Set<string>; sections: Set<string>; lines: number; lows: number; total: number; statuses: Set<string> }>();
    for (const l of lines) {
      if (!inScope(l)) continue;
      const lb = lineBids(l).filter((x) => x.quoted > 0);
      const low = lb.length > 1 ? Math.min(...lb.map((x) => x.quoted)) : null;
      for (const x of lb) {
        const c = m.get(x.label.who) ?? { who: x.label.who, reference: x.label.reference, details: new Set<string>(), sections: new Set<string>(), lines: 0, lows: 0, total: 0, statuses: new Set<string>() };
        if (x.label.detail) c.details.add(x.label.detail);
        c.sections.add(l.section);
        c.statuses.add(BIDDER_STATUS[x.b.status] ?? x.b.status);
        c.lines++;
        c.total += x.quoted;
        if (low != null && x.quoted === low) c.lows++;
        m.set(x.label.who, c);
      }
    }
    return Array.from(m.values()).sort((a, b) => Number(a.reference) - Number(b.reference) || b.lines - a.lines);
  })();
  const liveCompanies = companies.filter((c) => !c.reference).length;
  const biddersTab = (
    <section className="rounded-lg border bg-card p-4">
      <h2 className="text-base font-semibold">Who bid</h2>
      <p className="mb-3 text-sm text-muted-foreground">
        {liveCompanies} compan{liveCompanies === 1 ? "y" : "ies"} bid, plus {companies.length - liveCompanies} past-bid price{companies.length - liveCompanies === 1 ? "" : "s"} used as references. One row per company, across every section they priced. Add or rename bidders from a section on the Lines tab.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className={th}>Bidder</th>
              <th className={th}>Bid date / revision</th>
              <th className={th}>Sections</th>
              <th className={th}>Status</th>
              <th className={cn(th, "text-right")}>Lines priced</th>
              <th className={cn(th, "text-right")}>Low on</th>
              <th className={cn(th, "text-right")}>Their total</th>
            </tr>
          </thead>
          <tbody>
            {companies.length === 0 && (
              <tr>
                <td colSpan={7} className="px-2 py-4 text-muted-foreground">
                  No prices yet.
                </td>
              </tr>
            )}
            {companies.map((c) => (
              <tr key={c.who} className="border-t">
                <td className="px-2 py-2 font-medium">
                  {c.who}
                  {c.reference && <span className="ml-1.5 rounded bg-muted px-1 py-0.5 text-[10px] font-semibold uppercase">Past bid</span>}
                </td>
                <td className="px-2 py-2 text-xs text-muted-foreground">{Array.from(c.details).join(", ") || "-"}</td>
                <td className="px-2 py-2">{Array.from(c.sections).sort().join(", ")}</td>
                <td className="px-2 py-2 text-xs">{Array.from(c.statuses).join(", ")}</td>
                <td className="px-2 py-2 text-right tabular-nums">{c.lines}</td>
                <td className="px-2 py-2 text-right tabular-nums">{c.lows ? `${c.lows} line${c.lows === 1 ? "" : "s"}` : "-"}</td>
                <td className="px-2 py-2 text-right font-semibold tabular-nums">{fmt$(c.total)}</td>
              </tr>
            ))}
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
  const gcInput=(g:BidSheetGcRow,f:keyof BidSheetGcRow,label:string,numeric=true)=>(
    <label className="grid min-w-0 gap-1 text-xs text-muted-foreground">{label}<Cell label={g.item+" "+label} align={numeric?"right":"left"} className="w-full" value={numeric?show(g[f]):String(g[f]??"")} onLive={numeric?(v)=>gcField(g,f,v,true):undefined} onSave={(v)=>gcField(g,f,v)}/></label>
  );
  const gcGroup=(title:string,description:string,kind:"staff"|"facility",rows:BidSheetGcRow[])=>(
    <section className="rounded-xl border bg-card p-4">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-lg font-semibold">{title}</h3><p className="text-sm text-muted-foreground">{description}</p></div><Button size="sm" variant="outline" type="button" onClick={async()=>{const res=await addGcRow(opp,sheet.id,kind);if(res.ok)setGc(rs=>[...rs,res.data]);else setStatus({kind:"error",text:res.error});}}>Add {kind==="staff"?"role":"cost"}</Button></div>
      <div className="space-y-2">{rows.map(g=>{const cost=gcRowCost(g,sheet);return <details key={g.id} className="rounded-xl border bg-muted/20">
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-muted/40"><div className="min-w-0"><div className="text-[11px] text-muted-foreground">{g.code} / {kind==="staff"?cost.weeks.toFixed(1)+" charged weeks":cost.months.toFixed(1)+" months"}</div><div className="font-medium">{g.item}</div><div className="text-xs text-muted-foreground">{kind==="staff"?fmt$(num(g.weekly_rate))+" / week":fmt$(num(g.monthly_rate))+" / month + "+fmt$(num(g.one_time))+" one-time"}</div></div><span className="flex items-center gap-2 font-semibold tabular-nums">{fmt$(cost.cost)} <ChevronRight className="h-4 w-4 text-muted-foreground"/></span></summary>
        <div className="space-y-3 border-t bg-card p-4"><div className="grid gap-3 sm:grid-cols-[100px_minmax(0,1fr)]">{gcInput(g,"code","Code",false)}{gcInput(g,"item","Description",false)}</div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{kind==="staff"?<>{gcInput(g,"weekly_rate","Weekly rate ($)")}{gcInput(g,"pct_precon","Precon (%)")}{gcInput(g,"pct_construction","Construction (%)")}{gcInput(g,"pct_closeout","Closeout (%)")}</>:<>{gcInput(g,"monthly_rate","Monthly rate ($)")}{gcInput(g,"one_time","One-time cost ($)")}</>}</div>
        {g.notes&&<p className="text-xs text-muted-foreground">{g.notes}</p>}<button type="button" className="text-xs text-muted-foreground hover:text-destructive" onClick={async()=>{if(await save(()=>removeGcRow(opp,g.id)))setGc(rs=>rs.filter(x=>x.id!==g.id));}}>Remove {kind==="staff"?"role":"cost"}</button>
        </div></details>})}{!rows.length&&<p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">No items in this group.</p>}</div>
      <div className="mt-4 flex justify-between border-t pt-3 font-semibold"><span>{title} subtotal</span><span className="tabular-nums">{fmt$(rows.reduce((sum,g)=>sum+gcRowCost(g,sheet).cost,0))}</span></div>
    </section>
  );
  const gcTab = (
    <div className="space-y-4">
      <section className="rounded-xl border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Section A</p><h2 className="mt-1 text-2xl font-semibold tracking-tight">General conditions</h2><p className="mt-1 text-sm text-muted-foreground">Schedule-driven staffing, facilities and one-time costs. Confirm template starter rates.</p></div><div className="rounded-xl border bg-muted/30 px-4 py-3"><p className="text-xs text-muted-foreground">Total general conditions</p><p className="mt-1 text-2xl font-semibold tabular-nums">{fmt$(r.sections.A)}</p></div></div>
        <div className="mt-5 grid gap-3 sm:grid-cols-3">{(["precon_weeks","construction_weeks","closeout_weeks"] as const).map(f=><label key={f} className="grid gap-2 rounded-xl border bg-muted/20 p-4 text-xs font-medium text-muted-foreground">{f==="precon_weeks"?"Preconstruction weeks":f==="construction_weeks"?"On-site construction weeks":"Closeout weeks"}<Cell label={f} className="w-full text-lg" value={show(sheet[f])} onLive={v=>setSheet(s=>({...s,[f]:v}))} onSave={v=>sheetField(f,v)}/></label>)}</div>
        <div className="mt-4 flex flex-wrap items-center gap-3 text-sm text-muted-foreground"><span className="font-semibold text-foreground">{(num(sheet.precon_weeks)+num(sheet.construction_weeks)+num(sheet.closeout_weeks)).toFixed(1)} total weeks</span><span>{months.toFixed(1)} months on site</span></div>
      </section>
      {gcGroup("Staffing","Weekly rates multiplied by time allocated to each phase.","staff",staff)}
      {gcGroup("Facilities & services","Monthly site costs and one-time charges.","facility",fac)}
    </div>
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
        <div><h2 className="text-xl font-semibold tracking-tight">Commercial inputs</h2><p className="mt-1 text-sm text-muted-foreground">Review rates and allowances. Changes update the working estimate, not the submitted proposal.</p></div>
        <div className="grid grid-cols-2 gap-4 rounded-xl border bg-muted/20 p-4 xl:grid-cols-3">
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

        <details className="rounded-xl border p-4"><summary className="cursor-pointer text-sm font-medium">Record an already-submitted bid (legacy)</summary>
        <form
          className="mt-4 space-y-3"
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
          <h3 className="text-sm font-semibold">Record submitted bid revision</h3>
          <p className="text-sm text-muted-foreground">Estimate changes save separately. This action records a client submission and starts the follow-up clock.</p>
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
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="confirm_submitted" required className="mt-1"/> I confirm this price was actually sent to the client.</label>
          <Button type="submit" disabled={savingRev}>{savingRev ? "Saving..." : `Record submission at ${fmt$(r.sell)}`}</Button>
          {saveMsg && (
            <p role={saveMsg.ok ? undefined : "alert"} className={cn("rounded-md px-3 py-2 text-sm", saveMsg.ok ? "bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200" : "bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-200")}>
              {saveMsg.text}
            </p>
          )}
        </form></details>
      </div>

      <div className="rounded-xl border bg-muted/20 p-4"><h2 className="mb-3 text-lg font-semibold">Price build</h2>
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

  // ---------------------------------------------------------------- workspace
  const selected = open ? lines.find((l) => l.id === open) : undefined;
  const money = [
    {label:"Direct cost", value:fmt$(r.direct)},
    {label:"Total cost", value:fmt$(r.sell-r.profit)},
    {label:"Gross profit", value:fmt$(r.profit)},
    {label:"Margin", value:r.sell > 0 ? (100*r.profit/r.sell).toFixed(1)+"%" : "-"},
    {label:"EPC sell price", value:fmt$(r.sell), accent:true},
    {label:"$/W DC", value:w == null ? "-" : "$"+w.toFixed(3)},
  ];
  const unresolved = r.missing+r.selfPending;
  const nav = (label:string, detail:string, active:boolean, pick:()=>void, icon:React.ReactNode) => (
    <button type="button" aria-current={active ? "page" : undefined} onClick={pick} className={cn("flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors",active?"bg-blue-50 text-blue-900 ring-1 ring-blue-200 dark:bg-blue-950 dark:text-blue-100 dark:ring-blue-900":"hover:bg-muted/70")}>
      {icon}<span className="min-w-0 flex-1"><span className="block text-sm font-medium">{label}</span><span className="block text-xs text-muted-foreground">{detail}</span></span><ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 opacity-50"/>
    </button>
  );
  const goTab=(next:typeof tab)=>{setOpen(null);setTab(next);};
  const reviewTab=(
    <div className="space-y-4">
      <section className="rounded-xl border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Internal review</p><h2 className="mt-1 text-2xl font-semibold tracking-tight">Estimate readiness</h2><p className="mt-1 text-sm text-muted-foreground">Resolve pricing gaps and review the scope before freezing the proposal.</p></div><Button asChild><Link href={`/bd/opportunities/${opp}/proposals`}>Freeze estimate / approvals <ArrowRight className="ml-2 h-4 w-4"/></Link></Button></div>
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          {[["Scope lines priced",pricedCount+" / "+inScopeCount],["Missing or pending",String(unresolved)],["Lines flagged for review",String(needs.length)]].map(([label,value])=><div key={label} className="rounded-xl border bg-muted/30 p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p></div>)}
        </div>
        <p className="mt-4 text-xs text-muted-foreground">Pricing completeness is not approval. Confirm general conditions, commercial rates, risk and the required owner bid form separately.</p>
      </section>
      <section className="rounded-xl border bg-card p-4">
        <h3 className="mb-3 text-lg font-semibold">Resolve line items</h3>
        {needs.length===0?<p className="text-sm text-muted-foreground">No line flags identified by current pricing checks.</p>:needs.map(({l,f,amount})=><button key={l.id} type="button" onClick={()=>openLine(l)} className="flex w-full items-center justify-between gap-4 border-t px-2 py-3 text-left hover:bg-muted/50"><span><span className="block text-xs text-muted-foreground">{l.code}</span><span className="block font-medium">{l.name}</span><span className="block text-xs text-amber-800 dark:text-amber-300">{f.join(" | ")}</span></span><span className="flex shrink-0 items-center gap-2 text-sm font-semibold tabular-nums">{fmt$(amount)}<ChevronRight className="h-4 w-4"/></span></button>)}
      </section>
      <div className="grid gap-3 sm:grid-cols-2">
        <Link className="rounded-xl border bg-card p-4 hover:bg-muted/30" href={`/bd/opportunities/${opp}/registers?kind=risk`}><p className="font-semibold">Risk register</p><p className="mt-1 text-sm text-muted-foreground">Review evidence and contingency basis.</p></Link>
        {props.canRunRfp && <Link className="rounded-xl border bg-card p-4 hover:bg-muted/30" href={`/bd/opportunities/${opp}/benchmarks`}><p className="font-semibold">Historical pricing</p><p className="mt-1 text-sm text-muted-foreground">Compare carried costs to verified observations.</p></Link>}
      </div>
    </div>
  );
  return (
    <div className="min-w-0 space-y-5">
      <section aria-label="Working estimate totals" className="overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-sm lg:sticky lg:top-14 lg:z-20">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3">
          <div className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-sky-400"/><span className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Working estimate</span><span className={cn("rounded-full px-2 py-0.5 text-xs",unresolved?"bg-amber-500/20 text-amber-200":"bg-sky-500/20 text-blue-700 dark:text-blue-300")}>{unresolved ? unresolved+" unpriced / pending" : "Line pricing complete"}</span></div>
          <span role={status?.kind==="error"?"alert":"status"} className={cn("text-xs",status?.kind==="error"?"text-red-300":"text-muted-foreground")}>{status?.text ?? "Not a submitted price"}</span>
        </div>
        <div className="grid grid-cols-2 divide-x divide-border sm:grid-cols-3 xl:grid-cols-6">
          {money.map((m)=><div key={m.label} className={cn("min-w-0 px-4 py-4 sm:px-5",m.accent&&"bg-blue-50 dark:bg-blue-950")}><p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{m.label}</p><p className={cn("mt-1 break-words text-lg font-semibold tracking-tight tabular-nums sm:text-xl",m.accent?"text-blue-700 dark:text-blue-300":"text-foreground")}>{m.value}</p></div>)}
        </div>
        <div className="flex flex-wrap items-center gap-3 border-t border-border px-5 py-2.5"><span className="text-xs text-muted-foreground">{pricedCount} of {inScopeCount} scope lines priced</span><div className="h-1.5 min-w-16 flex-1 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label="Scope pricing completion" aria-valuemin={0} aria-valuemax={100} aria-valuenow={completion}><div className="h-full rounded-full bg-sky-400" style={{width:completion+"%"}}/></div><span className="text-xs font-semibold tabular-nums text-blue-700 dark:text-blue-300">{completion}%</span><button type="button" onClick={()=>goTab("review")} className="flex items-center gap-1 text-xs font-medium text-amber-200 hover:underline">{needs.length} review flags <ArrowRight className="h-3 w-3"/></button></div>
      </section>
      <div className="grid min-w-0 items-start gap-5 xl:grid-cols-[235px_minmax(0,1fr)]">
        <aside aria-label="Estimate navigation" className="min-w-0 rounded-xl border bg-card p-2 xl:sticky xl:top-[15rem] xl:max-h-[calc(100vh-16rem)] xl:overflow-y-auto">
          <p className="px-3 pb-2 pt-2 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">Workspace</p>
          {nav("Estimate overview","Price composition",tab==="overview",()=>goTab("overview"),<Layers3 className="h-4 w-4 shrink-0"/>)}
          {nav("Bidders & vendors",bidders.length+" section registrations",tab==="bidders",()=>goTab("bidders"),<Users className="h-4 w-4 shrink-0"/>)}
          <p className="mt-2 border-t px-3 pb-2 pt-4 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">Estimate sections</p>
          <div className="grid grid-cols-1 gap-1 sm:grid-cols-2 xl:grid-cols-1">
          {SECTIONS.map((s)=>{const health=sectionHealth(s.code);const active=s.code==="A"?tab==="gc":tab==="lines"&&sec===s.code;return <button type="button" key={s.code} aria-current={active?"page":undefined} onClick={()=>goSection(s.code)} className={cn("rounded-lg px-3 py-2.5 text-left transition-colors",active?"bg-blue-50 ring-1 ring-blue-200 dark:bg-blue-950 dark:ring-blue-900":"hover:bg-muted/70")}><span className="flex items-center gap-2"><span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-xs font-semibold",active?"bg-blue-700 text-white":"bg-muted text-muted-foreground")}>{s.code}</span><span className="min-w-0 flex-1 text-xs font-semibold">{s.name}</span></span><span className="mt-1 flex items-center justify-between gap-2 pl-9 text-[11px]"><span className="font-medium tabular-nums">{fmt$(r.sections[s.code])}</span>{s.code!=="A"&&<span className={cn("tabular-nums",health.missing?"text-amber-700 dark:text-amber-300":"text-muted-foreground")}>{health.priced}/{health.total}</span>}</span>{s.code!=="A"&&health.total>0&&<span className="ml-9 mt-1.5 block h-1 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-blue-600" style={{width:100*health.priced/health.total+"%"}}/></span>}</button>})}
          </div>
          {nav("H - Commercial","Rates & allowances",tab==="summary",()=>goTab("summary"),<span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-semibold">H</span>)}
          <p className="mt-2 border-t px-3 pb-2 pt-4 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">Check & finalize</p>
          {nav("Final review",needs.length+" flagged lines",tab==="review",()=>goTab("review"),<ClipboardCheck className="h-4 w-4 shrink-0"/>)}
          <Link href={`/bd/opportunities/${opp}/proposals`} className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium hover:bg-muted/70"><CheckCircle2 className="h-4 w-4 shrink-0"/> Proposal approvals <ChevronRight className="ml-auto h-4 w-4 opacity-50"/></Link>
        </aside>
        <div className="min-w-0">{tab==="overview"?overviewTab:tab==="lines"?linesTab:tab==="bidders"?biddersTab:tab==="gc"?gcTab:tab==="summary"?summaryTab:reviewTab}</div>
      </div>
      <dialog ref={dialogRef} aria-labelledby="estimate-line-title" onClose={()=>setOpen(null)} onCancel={()=>setOpen(null)} className="fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-none w-full max-w-[920px] overflow-y-auto border-l bg-background p-0 text-foreground shadow-2xl backdrop:bg-slate-950/50">
        {selected&&<><header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b bg-background px-5 py-5 sm:px-7"><div><p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Section {selected.section} / {selected.code}</p><h2 id="estimate-line-title" className="mt-1 text-xl font-semibold tracking-tight">{selected.name}</h2><p className="mt-2 text-sm text-muted-foreground">{prices.get(selected.id)!.basis} | <span className="font-semibold text-foreground">{prices.get(selected.id)!.amount==null?"Unpriced":fmt$(prices.get(selected.id)!.amount!)}</span></p></div><Button variant="outline" size="sm" type="button" onClick={()=>setOpen(null)} aria-label="Close line detail"><X className="h-4 w-4"/></Button></header>{lineDetail(selected)}<footer className="sticky bottom-0 flex items-center justify-between gap-4 border-t bg-background px-5 py-3"><span role="status" className={cn("text-xs",status?.kind==="error"?"text-destructive":"text-muted-foreground")}>{status?.text??"Edits save when you leave a field."}</span><Button type="button" onClick={()=>setOpen(null)}>Done</Button></footer></>}
      </dialog>
    </div>
  );
}

/** A multi-line note that keeps its own text while typing and saves when you leave it. */
function NoteBox({ value, onSave, label, placeholder }: { value: string; onSave: (v: string) => void; label: string; placeholder?: string }) {
  const [v, setV] = useState(value);
  const focused = useRef(false);
  const atFocus = useRef(value);
  if (!focused.current && value !== v) setV(value);
  return (
    <textarea
      aria-label={label}
      rows={Math.min(8, Math.max(2, Math.ceil(v.length / 110)))}
      className="w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm font-normal leading-relaxed text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      value={v}
      placeholder={placeholder ?? "Anything worth remembering about this line"}
      onFocus={() => {
        focused.current = true;
        atFocus.current = v;
      }}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => {
        focused.current = false;
        if (v !== atFocus.current) onSave(v);
      }}
    />
  );
}

// Inline SVG charts for the BD dashboard. Server-rendered, no chart library;
// hover is the native SVG <title> tooltip.

import { EQUIPMENT_LABEL, formatPerWatt } from "@/lib/bd";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const shortDate = (iso: string) => formatDate(iso).replace(/,\s*\d{4}$/, "");

/** Team touches per week, with the summed weekly goal as a dashed line. */
export function WeeklyTrend({ weeks, counts, goal }: { weeks: string[]; counts: number[]; goal: number }) {
  const W = 1040;
  const H = 190;
  const pad = { l: 28, r: 8, t: 16, b: 22 };
  const max = Math.max(goal, ...counts, 1);
  const top = Math.ceil((max * 1.1) / 5) * 5;
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / top);
  const slot = (W - pad.l - pad.r) / weeks.length;
  const barW = Math.min(36, slot - 8);
  const last = counts.length - 1;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Touches logged per week, last 12 weeks">
      {[0, top / 2, top].map((v) => (
        <g key={v}>
          <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} className="stroke-border" strokeWidth={1} />
          <text x={pad.l - 6} y={y(v) + 3} textAnchor="end" className="fill-muted-foreground text-[10px]">
            {v}
          </text>
        </g>
      ))}
      {weeks.map((w, i) => {
        const x = pad.l + slot * i + (slot - barW) / 2;
        const h = Math.max(0, y(0) - y(counts[i]));
        return (
          <g key={w}>
            <title>{`Week of ${shortDate(w)}: ${counts[i]} touch${counts[i] === 1 ? "" : "es"}`}</title>
            {/* full-height hit target, bigger than the mark */}
            <rect x={pad.l + slot * i} y={pad.t} width={slot} height={H - pad.t - pad.b} fill="transparent" />
            {h > 0 && (
              <rect
                x={x}
                y={y(counts[i])}
                width={barW}
                height={h}
                rx={2}
                className={i === last ? "fill-foreground" : "fill-foreground/60"}
              />
            )}
            {(i % 2 === last % 2) && (
              <text x={x + barW / 2} y={H - 6} textAnchor="middle" className="fill-muted-foreground text-[10px]">
                {i === last ? "This wk" : shortDate(w)}
              </text>
            )}
          </g>
        );
      })}
      {goal > 0 && (
        <g>
          <line
            x1={pad.l}
            x2={W - pad.r}
            y1={y(goal)}
            y2={y(goal)}
            className="stroke-foreground/50"
            strokeDasharray="4 4"
            strokeWidth={1}
          />
          <text x={W - pad.r} y={y(goal) - 4} textAnchor="end" className="fill-muted-foreground text-[10px]">
            Team goal {goal}/wk
          </text>
        </g>
      )}
      <text
        x={pad.l + slot * last + slot / 2}
        y={y(counts[last]) - 4}
        textAnchor="middle"
        className="fill-foreground text-[10px] font-semibold"
      >
        {counts[last]}
      </text>
    </svg>
  );
}

/** Tiny per-owner weekly bars, oldest to newest. */
export function Sparkline({ weeks, counts }: { weeks: string[]; counts: number[] }) {
  const W = 96;
  const H = 22;
  const max = Math.max(1, ...counts);
  const slot = W / counts.length;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-[22px] w-24" aria-hidden>
      <line x1={0} x2={W} y1={H - 0.5} y2={H - 0.5} className="stroke-border" strokeWidth={1} />
      {counts.map((c, i) => {
        const h = c ? Math.max(2, (c / max) * (H - 2)) : 0;
        return (
          <g key={weeks[i]}>
            <title>{`Week of ${shortDate(weeks[i])}: ${c}`}</title>
            <rect x={slot * i} y={0} width={slot} height={H} fill="transparent" />
            {h > 0 && (
              <rect
                x={slot * i + 1}
                y={H - h}
                width={slot - 2}
                height={h}
                rx={1}
                className={i === counts.length - 1 ? "fill-foreground" : "fill-foreground/50"}
              />
            )}
          </g>
        );
      })}
    </svg>
  );
}

export type PerWattPoint = {
  n: number;
  name: string;
  mw: number;
  perWatt: number;
  basis: string;
  submitted: string;
};

// Categorical slots 1-3, validated light and dark. Shape repeats the basis so
// color is never the only cue.
const BASIS_STYLE: Record<string, { cls: string; shape: "circle" | "square" | "triangle" }> = {
  epc_furnished: { cls: "fill-[#257de0] dark:fill-[#338ced]", shape: "circle" },
  owner_furnished: { cls: "fill-[#f47230] dark:fill-[#e76624]", shape: "square" },
  partial: { cls: "fill-[#00b894] dark:fill-[#00a888]", shape: "triangle" },
};

function Marker({ x, y, basis }: { x: number; y: number; basis: string }) {
  const s = BASIS_STYLE[basis] ?? BASIS_STYLE.epc_furnished;
  const ring = cn(s.cls, "stroke-card");
  if (s.shape === "square") return <rect x={x - 5} y={y - 5} width={10} height={10} rx={1.5} className={ring} strokeWidth={2} />;
  if (s.shape === "triangle")
    return <path d={`M${x} ${y - 6.5} L${x + 6} ${y + 4.5} L${x - 6} ${y + 4.5} Z`} className={ring} strokeWidth={2} />;
  return <circle cx={x} cy={y} r={5.5} className={ring} strokeWidth={2} />;
}

/** Bid $/W against project size, one point per job (its latest bid). */
export function PerWattScatter({ points }: { points: PerWattPoint[] }) {
  const W = 640;
  const H = 260;
  const pad = { l: 58, r: 16, t: 14, b: 34 };
  const rawMax = Math.max(1, ...points.map((p) => p.mw)) * 1.08;
  const xStep = [1, 2, 2.5, 5, 10, 20, 25, 50, 100].find((st) => rawMax / st <= 5) ?? 100;
  const maxX = Math.ceil(rawMax / xStep) * xStep;
  const maxY = Math.max(0.5, Math.ceil((Math.max(...points.map((p) => p.perWatt)) * 1.15) / 0.25) * 0.25);
  const x = (v: number) => pad.l + (W - pad.l - pad.r) * (v / maxX);
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / maxY);
  const xTicks = Array.from({ length: Math.round(maxX / xStep) + 1 }, (_, i) => i * xStep);
  const yTicks = Array.from({ length: Math.round(maxY / 0.25) + 1 }, (_, i) => i * 0.25).filter(
    (v, i, a) => a.length <= 7 || i % 2 === 0,
  );
  const bases = Array.from(new Set(points.map((p) => p.basis)));

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
        {bases.map((b) => (
          <span key={b} className="flex items-center gap-1.5">
            <svg viewBox="0 0 14 14" className="h-3.5 w-3.5" aria-hidden>
              <Marker x={7} y={7} basis={b} />
            </svg>
            {EQUIPMENT_LABEL[b as keyof typeof EQUIPMENT_LABEL] ?? b}
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Bid dollars per watt by project size">
        {yTicks.map((v) => (
          <g key={`y${v}`}>
            <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} className="stroke-border" strokeWidth={1} />
            <text x={pad.l - 6} y={y(v) + 3} textAnchor="end" className="fill-muted-foreground text-[10px]">
              ${v.toFixed(2)}
            </text>
          </g>
        ))}
        {xTicks.map((v) => (
          <text key={`x${v}`} x={x(v)} y={H - pad.b + 14} textAnchor="middle" className="fill-muted-foreground text-[10px]">
            {Number.isInteger(v) ? v : v.toFixed(1)}
          </text>
        ))}
        <text x={(pad.l + W - pad.r) / 2} y={H - 4} textAnchor="middle" className="fill-muted-foreground text-[10px]">
          Project size (MW DC)
        </text>
        <text
          x={12}
          y={(pad.t + H - pad.b) / 2}
          textAnchor="middle"
          transform={`rotate(-90 12 ${(pad.t + H - pad.b) / 2})`}
          className="fill-muted-foreground text-[10px]"
        >
          $/W DC
        </text>
        {placeLabels(points.map((p) => ({ x: x(p.mw), y: y(p.perWatt), text: String(p.n) }))).map((l, i) => {
          const p = points[i];
          return (
          <g key={p.n}>
            <title>{`#${p.n} ${p.name}: ${p.mw} MW, ${formatPerWatt(p.perWatt)}, ${
              EQUIPMENT_LABEL[p.basis as keyof typeof EQUIPMENT_LABEL] ?? p.basis
            }, bid ${formatDate(p.submitted)}`}</title>
            <circle cx={x(p.mw)} cy={y(p.perWatt)} r={12} fill="transparent" />
            <Marker x={x(p.mw)} y={y(p.perWatt)} basis={p.basis} />
            {l.leader && (
              <line x1={x(p.mw)} y1={y(p.perWatt)} x2={l.lx} y2={l.ly} className="stroke-muted-foreground/60" strokeWidth={1} />
            )}
            <text x={l.tx} y={l.ty} textAnchor={l.anchor} className="fill-foreground text-[10px] font-medium">
              {p.n}
            </text>
          </g>
          );
        })}
      </svg>
    </div>
  );
}

type Placed = { tx: number; ty: number; anchor: "start" | "end" | "middle"; leader: boolean; lx: number; ly: number };

/**
 * Put each number label beside its point without landing on an earlier label
 * or another marker. Tries close spots first, then farther ones with a leader.
 */
function placeLabels(pts: { x: number; y: number; text: string }[]): Placed[] {
  const boxes: { x0: number; y0: number; x1: number; y1: number }[] = pts.map((p) => ({
    x0: p.x - 6,
    y0: p.y - 6,
    x1: p.x + 6,
    y1: p.y + 6,
  }));
  const hits = (b: { x0: number; y0: number; x1: number; y1: number }) =>
    boxes.some((o) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0);
  return pts.map((p) => {
    const w = 6 * p.text.length + 2;
    const tries: [number, number, "start" | "end" | "middle"][] = [];
    for (const r of [9, 20, 32]) {
      tries.push([r, -r * 0.6, "start"], [-r, -r * 0.6, "end"], [r, r * 0.6 + 8, "start"], [-r, r * 0.6 + 8, "end"]);
      tries.push([0, -r - 2, "middle"], [0, r + 10, "middle"]);
    }
    for (const [dx, dy, anchor] of tries) {
      const tx = p.x + dx;
      const ty = p.y + dy;
      const x0 = anchor === "start" ? tx : anchor === "end" ? tx - w : tx - w / 2;
      const box = { x0, y0: ty - 9, x1: x0 + w, y1: ty + 2 };
      if (!hits(box)) {
        boxes.push(box);
        const far = Math.abs(dx) > 9 || Math.abs(dy) > 14;
        return { tx, ty, anchor, leader: far, lx: anchor === "end" ? box.x1 + 1 : anchor === "start" ? box.x0 - 1 : tx, ly: ty - 4 };
      }
    }
    return { tx: p.x + 9, ty: p.y - 6, anchor: "start", leader: false, lx: 0, ly: 0 };
  });
}

// Sequential blue, 4 steps, validated as an ordinal ramp in each mode. Light
// mode darkens with value; dark mode lightens with value.
const MAP_BINS = [
  "fill-[#84b9f3] dark:fill-[#1b64be]",
  "fill-[#519ced] dark:fill-[#338ced]",
  "fill-[#2370cd] dark:fill-[#6aabf1]",
  "fill-[#0f4a96] dark:fill-[#b6d5f8]",
];
const MAP_LABEL_ON = [
  "fill-slate-900 dark:fill-white",
  "fill-slate-900 dark:fill-white",
  "fill-white dark:fill-slate-900",
  "fill-white dark:fill-slate-900",
];

export type MapStateValue = { value: number; label: string; tooltip: string; href: string };
export type MapPinInfo = { key: string; x: number; y: number; status: "open" | "won" | "closed"; count: number; tooltip: string };

// Small East Coast states whose label would sit on a neighbor: nudge it.
const LABEL_NUDGE: Record<string, [number, number]> = {
  DE: [14, 4], MD: [-6, -26], NJ: [12, 0], CT: [6, 8], RI: [10, 6], DC: [10, 10], MA: [12, -4], NH: [6, -6], VT: [-6, -10],
};

/** Real US map: states shaded by value, one pin per county with jobs. */
export function UsMapView({
  width,
  height,
  states,
  values,
  pins,
  formatValue,
}: {
  width: number;
  height: number;
  states: { abbr: string; d: string; labelX: number; labelY: number; inFocus: boolean }[];
  values: Map<string, MapStateValue>;
  pins: MapPinInfo[];
  formatValue: (v: number) => string;
}) {
  const max = Math.max(0, ...Array.from(values.values()).map((v) => v.value));
  const bin = (v: number) => (max > 0 ? Math.min(3, Math.max(0, Math.ceil((v / max) * 4) - 1)) : 0);
  const legend = max > 0 ? [0, 1, 2, 3].map((i) => ({ i, upTo: (max * (i + 1)) / 4 })) : [];
  const zoomed = states.some((s) => !s.inFocus);

  return (
    <div className="space-y-3">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="mx-auto h-auto w-full max-w-[900px] overflow-hidden rounded-md bg-muted/30"
        role="img"
        aria-label="Map of bids by state"
      >
        {states.map((s) => {
          const v = values.get(s.abbr);
          if (!v) return <path key={s.abbr} d={s.d} className="fill-muted stroke-card" strokeWidth={1} />;
          return (
            <a key={s.abbr} href={v.href} aria-label={v.tooltip}>
              <title>{v.tooltip}</title>
              <path d={s.d} className={cn(MAP_BINS[bin(v.value)], "stroke-card transition-opacity hover:opacity-85")} strokeWidth={1} />
            </a>
          );
        })}
        {states.map((s) => {
          const v = values.get(s.abbr);
          // Whole-country view: labels would pile up on the small eastern
          // states, so hover and the table below carry the numbers.
          if (!zoomed || s.abbr === "DC") return null;
          const [nx, ny] = LABEL_NUDGE[s.abbr] ?? [0, 0];
          if (!v) {
            return (
              <text key={s.abbr} x={s.labelX + nx} y={s.labelY + ny + 4} textAnchor="middle" className="pointer-events-none fill-muted-foreground/70 text-[11px]">
                {s.abbr}
              </text>
            );
          }
          const on = MAP_LABEL_ON[bin(v.value)];
          return (
            <g key={s.abbr} className="pointer-events-none">
              <text x={s.labelX + nx} y={s.labelY + ny} textAnchor="middle" className={cn(on, "text-[12px] font-semibold")}>
                {s.abbr}
              </text>
              <text x={s.labelX + nx} y={s.labelY + ny + 13} textAnchor="middle" className={cn(on, "text-[10px]")}>
                {v.label}
              </text>
            </g>
          );
        })}
        {pins.map((p) => (
          <g key={p.key}>
            <title>{p.tooltip}</title>
            <circle cx={p.x} cy={p.y} r={12} fill="transparent" />
            <circle
              cx={p.x}
              cy={p.y}
              r={p.count > 1 ? 7 : 5.5}
              strokeWidth={2}
              className={cn(
                p.status === "open" && "fill-white stroke-slate-900 dark:fill-slate-900 dark:stroke-white",
                p.status === "won" && "fill-slate-900 stroke-white dark:fill-white dark:stroke-slate-900",
                p.status === "closed" && "fill-slate-400 stroke-white dark:fill-slate-500 dark:stroke-slate-900",
              )}
            />
            {p.count > 1 && (
              <text x={p.x} y={p.y + 3} textAnchor="middle" className="pointer-events-none fill-slate-900 text-[9px] font-bold dark:fill-white">
                {p.count}
              </text>
            )}
          </g>
        ))}
      </svg>
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
        {legend.map((l) => (
          <span key={l.i} className="flex items-center gap-1.5">
            <svg viewBox="0 0 12 12" className="h-3 w-3" aria-hidden>
              <rect width={12} height={12} rx={2} className={MAP_BINS[l.i]} />
            </svg>
            up to {formatValue(l.upTo)}
          </span>
        ))}
        <span className="mx-1 text-border">|</span>
        {(
          [
            ["open", "Open job"],
            ["won", "Won"],
            ["closed", "Lost or closed"],
          ] as const
        ).map(([k, label]) => (
          <span key={k} className="flex items-center gap-1.5">
            <svg viewBox="0 0 14 14" className="h-3.5 w-3.5" aria-hidden>
              <circle
                cx={7}
                cy={7}
                r={4.5}
                strokeWidth={2}
                className={cn(
                  k === "open" && "fill-white stroke-slate-900 dark:fill-slate-900 dark:stroke-white",
                  k === "won" && "fill-slate-900 stroke-white dark:fill-white dark:stroke-slate-900",
                  k === "closed" && "fill-slate-400 stroke-white dark:fill-slate-500 dark:stroke-slate-900",
                )}
              />
            </svg>
            {label}
          </span>
        ))}
        <span>Pins sit at the job&apos;s county; a number means several jobs there.</span>
      </div>
    </div>
  );
}

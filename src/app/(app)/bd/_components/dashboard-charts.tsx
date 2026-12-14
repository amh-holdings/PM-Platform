// Inline SVG for the BD dashboard (owner sparklines, the US map). Server-rendered, no chart library;
// hover is the native SVG <title> tooltip.

import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const shortDate = (iso: string) => formatDate(iso).replace(/,\s*\d{4}$/, "");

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

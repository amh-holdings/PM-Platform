"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { manualQuantity, scaleFromKnownLength, type ManualKind } from "@/lib/geo/pdf-vector";
import { SCOPES } from "@/lib/geo/scopes";
import { formatQuantity } from "@/lib/takeoff";
import { drawingOverlay, saveManualMeasurement, type OverlayShape } from "./drawing-actions";

type Pdf = Awaited<ReturnType<typeof import("pdfjs-dist")["getDocument"]>["promise"]>;
type Tool = ManualKind | "scale";
type Pt = [number, number];

// Measuring on a PDF sheet: set the scale (read from the title block when the review
// job found it, or from two clicks on a known dimension), then click along a fence for
// length, around an area, or on items to count them. Points are PDF points on the
// sheet, the same coordinates the review job measures in, so both draw in one overlay.

const COMMON_SCALES = [10, 20, 30, 40, 50, 60, 75, 80, 100, 150, 200, 300, 400];
const UNIT_FOR: Record<ManualKind, string[]> = { line: ["LF"], area: ["AC", "SF"], count: ["EA"] };
const SCOPE_CHOICES = SCOPES.filter((s) => s.isPayItem);
const scaleKey = (sourceId: string, page: number) => `takeoff-scale:${sourceId}:${page}`;

export function PdfMeasure({ opportunityId, sourceId, url, name }: { opportunityId: string; sourceId: string; url: string; name: string }) {
  const router = useRouter();
  const [doc, setDoc] = useState<Pdf | null>(null);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(100);
  const [error, setError] = useState("");
  const [tool, setTool] = useState<Tool>("line");
  const [pts, setPts] = useState<Pt[]>([]);
  const [hover, setHover] = useState<Pt | null>(null);
  const [ftPerIn, setFtPerIn] = useState<number | null>(null);
  const [scaleSource, setScaleSource] = useState("");
  const [knownFeet, setKnownFeet] = useState("");
  const [scope, setScope] = useState("");
  const [label, setLabel] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [overlay, setOverlay] = useState<{ shapes: OverlayShape[]; sheets: { page: number; ft_per_in: number; scale_text: string }[]; status: string | null; note: string | null } | null>(null);
  const [showOverlay, setShowOverlay] = useState(true);
  const canvas = useRef<HTMLCanvasElement>(null);
  const svg = useRef<SVGSVGElement>(null);

  useEffect(() => {
    let live = true;
    let loaded: Pdf | null = null;
    void (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        const r = await fetch(url);
        if (!r.ok) throw Error("Could not read the PDF.");
        loaded = await pdfjs.getDocument({ data: new Uint8Array(await r.arrayBuffer()) }).promise;
        if (live) setDoc(loaded);
        else void loaded.destroy();
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : "Could not open the PDF.");
      }
    })();
    return () => {
      live = false;
      if (loaded) void loaded.destroy();
    };
  }, [url]);

  const loadOverlay = useCallback(async () => {
    const r = await drawingOverlay(opportunityId, sourceId);
    if (r.ok) setOverlay({ shapes: r.shapes, sheets: r.sheets, status: r.status, note: r.note });
  }, [opportunityId, sourceId]);
  useEffect(() => {
    void loadOverlay();
  }, [loadOverlay]);

  // Scale for this sheet: one set by hand earlier on this computer, else the title block.
  useEffect(() => {
    const saved = Number(typeof window !== "undefined" ? window.localStorage.getItem(scaleKey(sourceId, page)) : "");
    const found = overlay?.sheets.find((s) => s.page === page);
    if (saved > 0) {
      setFtPerIn(saved);
      setScaleSource("set by hand");
    } else if (found) {
      setFtPerIn(found.ft_per_in);
      setScaleSource(`title block, ${found.scale_text}`);
    } else {
      setFtPerIn(null);
      setScaleSource("");
    }
  }, [overlay, page, sourceId]);

  useEffect(() => {
    if (!doc || !canvas.current) return;
    let live = true;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    void (async () => {
      try {
        const p = await doc.getPage(page);
        const base = p.getViewport({ scale: 1 });
        if (!live) return;
        setSize({ w: base.width, h: base.height });
        const width = canvas.current!.parentElement?.clientWidth ?? 1000;
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        const scale = Math.min(6, ((width / base.width) * zoom) / 100) * ratio;
        const viewport = p.getViewport({ scale });
        const c = canvas.current!;
        c.width = Math.round(viewport.width);
        c.height = Math.round(viewport.height);
        const ctx = c.getContext("2d")!;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, c.width, c.height);
        task = p.render({ canvas: c, canvasContext: ctx, viewport });
        await task.promise;
      } catch (e) {
        if (live && !(e instanceof Error && /cancel/i.test(e.message))) setError(e instanceof Error ? e.message : "Could not draw the sheet.");
      }
    })();
    return () => {
      live = false;
      task?.cancel();
    };
  }, [doc, page, zoom]);

  useEffect(() => {
    setPts([]);
    setMessage("");
  }, [page, tool]);

  const toPt = (e: React.MouseEvent): Pt | null => {
    if (!svg.current || !size) return null;
    const r = svg.current.getBoundingClientRect();
    let p: Pt = [((e.clientX - r.left) / r.width) * size.w, ((e.clientY - r.top) / r.height) * size.h];
    // Shift holds the segment level or plumb, the way a CAD ortho does.
    if (e.shiftKey && pts.length && tool !== "count") {
      const last = pts[pts.length - 1];
      p = Math.abs(p[0] - last[0]) > Math.abs(p[1] - last[1]) ? [p[0], last[1]] : [last[0], p[1]];
    }
    return p;
  };

  const click = (e: React.MouseEvent) => {
    const p = toPt(e);
    if (!p) return;
    if (tool === "scale") {
      setPts((prev) => (prev.length >= 2 ? [p] : [...prev, p]));
      return;
    }
    setPts((prev) => [...prev, p]);
  };

  const measured = useMemo(() => {
    if (tool === "scale" || !pts.length) return null;
    if (tool !== "count" && !ftPerIn) return null;
    return manualQuantity(tool, pts, ftPerIn ?? 0);
  }, [tool, pts, ftPerIn]);
  const scopeChoices = tool === "scale" ? [] : SCOPE_CHOICES.filter((s) => UNIT_FOR[tool].includes(s.unit));
  const chosen = scopeChoices.find((s) => s.code === scope);
  const shown = measured && chosen ? (chosen.unit === "AC" ? measured.quantity / 43_560 : measured.quantity) : measured?.quantity;
  const shownUnit = chosen?.unit ?? measured?.unit ?? "";

  function applyScale(v: number, from: string) {
    setFtPerIn(v);
    setScaleSource(from);
    window.localStorage.setItem(scaleKey(sourceId, page), String(v));
  }

  async function save() {
    if (!measured || !chosen || !ftPerIn && tool !== "count") return;
    setSaving(true);
    setMessage("");
    const r = await saveManualMeasurement({
      opportunityId,
      sourceId,
      page,
      ftPerIn: ftPerIn ?? 0,
      kind: tool as ManualKind,
      points: pts,
      scopeCode: chosen.code,
      label,
    });
    setSaving(false);
    if (!r.ok) {
      setMessage(r.error);
      return;
    }
    setMessage(`Saved ${formatQuantity(r.quantity, r.unit)} of ${chosen.label} to the takeoff.`);
    setPts([]);
    setLabel("");
    await loadOverlay();
    router.refresh();
  }

  const onPage = (overlay?.shapes ?? []).filter((s) => s.page === page);
  const stroke = (s: OverlayShape) => (!s.counted ? "#94a3b8" : s.manual ? "#16a34a" : s.proposed ? "#d97706" : "#2563eb");
  const w = size?.w ?? 1;
  const lw = w / 900;
  const path = (p: Pt[]) => p.map((q) => q.join(",")).join(" ");
  const draft = hover && tool !== "count" && pts.length && (tool !== "scale" || pts.length < 2) ? [...pts, hover] : pts;

  if (error) return <p role="alert" className="p-6 text-sm text-red-600">{error}</p>;
  return (
    <div className="space-y-2 p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-md border bg-muted/30 p-0.5" role="group" aria-label="Measure tool">
          {(
            [
              ["line", "Length"],
              ["area", "Area"],
              ["count", "Count"],
              ["scale", "Set scale"],
            ] as const
          ).map(([t, l]) => (
            <button key={t} type="button" onClick={() => setTool(t)} className={"rounded px-2.5 py-1.5 " + (tool === t ? "bg-card font-semibold shadow-sm" : "text-muted-foreground")}>
              {l}
            </button>
          ))}
        </div>
        {doc && doc.numPages > 1 && (
          <label className="flex items-center gap-1">
            Sheet
            <input aria-label="Sheet" type="number" min={1} max={doc.numPages} value={page} onChange={(e) => setPage(Math.max(1, Math.min(doc.numPages, Number(e.target.value) || 1)))} className="w-16 rounded border bg-background p-1.5" />
            <span className="text-muted-foreground">of {doc.numPages}</span>
          </label>
        )}
        <label className="flex items-center gap-1">
          Zoom
          <input aria-label="Zoom" type="range" min={50} max={400} step={25} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} />
        </label>
        <label className="flex items-center gap-1">
          Scale
          <select
            aria-label="Drawing scale"
            value={ftPerIn ?? ""}
            onChange={(e) => e.target.value && applyScale(Number(e.target.value), "chosen")}
            className="rounded border bg-background p-1.5"
          >
            <option value="">Not set</option>
            {Array.from(new Set([...(ftPerIn ? [ftPerIn] : []), ...COMMON_SCALES])).sort((a, b) => a - b).map((v) => (
              <option key={v} value={v}>{`1" = ${Math.round(v * 100) / 100}'`}</option>
            ))}
          </select>
        </label>
        {scaleSource && <span className="text-muted-foreground">({scaleSource})</span>}
        <label className="ml-auto flex items-center gap-1">
          <input type="checkbox" checked={showOverlay} onChange={(e) => setShowOverlay(e.target.checked)} />
          Show measured
        </label>
      </div>

      {overlay?.note && <p className="text-muted-foreground">Drawing review: {overlay.note}</p>}
      {tool === "scale" ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted/40 p-2">
          <span>Click both ends of a dimension you know (a labelled road width, a scale bar), then enter its length.</span>
          <input aria-label="Known length in feet" inputMode="decimal" placeholder="feet" value={knownFeet} onChange={(e) => setKnownFeet(e.target.value)} className="w-20 rounded border bg-background p-1.5" />
          <button
            type="button"
            disabled={pts.length < 2 || !(Number(knownFeet) > 0)}
            onClick={() => {
              const v = scaleFromKnownLength(pts[0], pts[1], Number(knownFeet));
              if (v) {
                applyScale(Math.round(v * 100) / 100, `set from a ${knownFeet} ft dimension`);
                setPts([]);
                setTool("line");
              }
            }}
            className="rounded-md bg-primary px-2.5 py-1.5 font-semibold text-primary-foreground disabled:opacity-50"
          >
            Use this scale
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted/40 p-2">
          <span>
            {tool === "line" ? "Click along the line. Hold Shift to keep a segment level or plumb." : tool === "area" ? "Click around the area; it closes back to the first point." : "Click each item once."}
          </span>
          {!ftPerIn && tool !== "count" && <span className="font-semibold text-amber-700 dark:text-amber-300">Set the scale first.</span>}
          {measured && (
            <strong className="tabular-nums">
              {formatQuantity(shown ?? 0, shownUnit)}
              {tool === "area" && chosen?.unit === "AC" && ` (${formatQuantity(measured.quantity, "SF")})`}
            </strong>
          )}
          <button type="button" disabled={!pts.length} onClick={() => setPts((p) => p.slice(0, -1))} className="rounded border px-2 py-1 disabled:opacity-40">Undo point</button>
          <button type="button" disabled={!pts.length} onClick={() => setPts([])} className="rounded border px-2 py-1 disabled:opacity-40">Clear</button>
          <select aria-label="What this measures" value={scope} onChange={(e) => setScope(e.target.value)} className="rounded border bg-background p-1.5">
            <option value="">What is it?</option>
            {scopeChoices.map((s) => (
              <option key={s.code} value={s.code}>
                {(s.bidCode ? s.bidCode + " " : "") + s.label + " (" + s.unit + ")"}
              </option>
            ))}
          </select>
          <input aria-label="Measurement name" placeholder="Name, e.g. north fence" value={label} onChange={(e) => setLabel(e.target.value)} className="w-40 rounded border bg-background p-1.5" />
          <button type="button" disabled={!measured || !chosen || saving} onClick={() => void save()} className="rounded-md bg-primary px-2.5 py-1.5 font-semibold text-primary-foreground disabled:opacity-50">
            {saving ? "Saving..." : "Save to takeoff"}
          </button>
        </div>
      )}
      {message && <p role="status" className="text-muted-foreground">{message}</p>}

      <div className="max-h-[70vh] overflow-auto rounded-lg border bg-slate-100 dark:bg-slate-900">
        <div className="relative" style={{ width: zoom + "%" }}>
          <canvas ref={canvas} className="block h-auto w-full bg-white" aria-label={"Sheet " + page + " of " + name} />
          {size && (
            <svg
              ref={svg}
              viewBox={`0 0 ${size.w} ${size.h}`}
              className="absolute inset-0 h-full w-full cursor-crosshair"
              onClick={click}
              onMouseMove={(e) => setHover(toPt(e))}
              onMouseLeave={() => setHover(null)}
              onDoubleClick={(e) => e.preventDefault()}
              role="img"
              aria-label="Measurement layer"
            >
              {showOverlay &&
                onPage.map((s, i) =>
                  s.kind === "points" ? (
                    s.pts.map((p, j) => <circle key={i + "-" + j} cx={p[0]} cy={p[1]} r={lw * 3} fill={stroke(s)} opacity={0.8} />)
                  ) : s.kind === "area" ? (
                    <polygon key={i} points={path(s.pts)} fill={stroke(s)} fillOpacity={0.12} stroke={stroke(s)} strokeWidth={lw * 1.5} strokeDasharray={s.counted ? undefined : `${lw * 4} ${lw * 3}`}>
                      <title>{`${s.label}: ${s.layer}`}</title>
                    </polygon>
                  ) : (
                    <polyline key={i} points={path(s.pts)} fill="none" stroke={stroke(s)} strokeWidth={lw * 2} strokeDasharray={s.counted ? undefined : `${lw * 4} ${lw * 3}`}>
                      <title>{`${s.label}: ${s.layer}`}</title>
                    </polyline>
                  ),
                )}
              {tool === "count"
                ? pts.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r={lw * 4} fill="#dc2626" />)
                : draft.length > 0 && (
                    <>
                      {tool === "area" && draft.length > 2 ? (
                        <polygon points={path(draft)} fill="#dc2626" fillOpacity={0.15} stroke="#dc2626" strokeWidth={lw * 2} />
                      ) : (
                        <polyline points={path(draft)} fill="none" stroke="#dc2626" strokeWidth={lw * 2} />
                      )}
                      {pts.map((p, i) => (
                        <circle key={i} cx={p[0]} cy={p[1]} r={lw * 2.5} fill="#dc2626" />
                      ))}
                    </>
                  )}
            </svg>
          )}
        </div>
      </div>
      <p className="text-muted-foreground">
        Overlay: amber proposed from the drawing, blue accepted, green measured by hand, grey dashed not counted. Quantities measured by hand go straight to the takeoff.
      </p>
    </div>
  );
}

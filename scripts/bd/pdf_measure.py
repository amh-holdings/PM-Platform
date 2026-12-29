"""Measure the line work in a drawing PDF, layer by layer.

Used by intake-review.py on Phil's Mac. An engineer's PDF exported from AutoCAD or
Civil 3D keeps its layers (PDF optional content groups) and its vector line work, so
the fence, road, pads and modules can be measured from the file itself, the way a DXF
is. This module only turns each layer into shapes in feet; deciding what a layer is
and how it is counted happens in the app (src/lib/geo/pdf-vector.ts), with the same
engine the DXF upload uses, so the two never disagree about a fence.

Three traps, all found on the Sussex CSG 1 site plan (Site Plan_Shore.pdf, 2026-12-29):

 1. Dashed lines. A fence is drawn as 130-odd short dashes. Each dash is its own path,
    so the gaps between dashes are bridged when the next dash carries on in the same
    direction. Without that the fence reads 3,020 ft instead of 3,480.
 2. Hatches. The gravel road is two edge lines plus 27,000 short hatch strokes. Summed as
    lines that is 63,000 ft of "road". A layer made mostly of tiny strokes is measured
    as filled area instead (rasterized at about a foot a pixel), and its road length
    comes from area over width.
 3. Duplicates. A pad is drawn as a fill and again as an outline. Identical shapes on
    one layer are counted once, and the count of removed copies is reported.

The scale comes from the title block text ("SCALE: 1" = 75'-0""). A sheet with no
readable scale is not measured: a guessed scale is worse than none.
"""
import math
import re
from collections import defaultdict

VERSION = "pdf-vector-1"

# Paper-space tolerances, in PDF points (1/72 in), so they mean the same at any scale.
TOUCH_PT = 0.6  # endpoints this close are the same point
BRIDGE_PT = 14.0  # longest dash gap bridged (about 0.2 in on paper)
ALIGN_DEG = 25.0  # a bridged gap must carry on in the line's direction
HATCH_MIN_STROKES = 300
HATCH_SHORT_PT = 14.0  # a stroke shorter than this on paper, left after joining, is hatch

SCALE_PATTERNS = [
    # 1" = 75'-0"   1" = 75'   1"=75 FT
    (re.compile(r"1\s*(?:\"|''|”|IN(?:CH)?\.?)\s*=\s*(\d+(?:\.\d+)?)\s*(?:'|’|FT|FEET)", re.I), lambda m: float(m.group(1))),
    # 1/8" = 1'-0"  (architectural)
    (re.compile(r"(\d+)\s*/\s*(\d+)\s*(?:\"|”)\s*=\s*1\s*(?:'|’)\s*-?\s*0?", re.I), lambda m: float(m.group(2)) / float(m.group(1))),
    # SCALE 1:600  (ratio: 1 in = 600 in)
    (re.compile(r"SCALE\s*:?\s*1\s*:\s*(\d{2,6})\b", re.I), lambda m: float(m.group(1)) / 12.0),
]


def find_scales(text):
    """Every drawing scale written on the sheet, in feet per paper inch, most likely first."""
    found = defaultdict(lambda: {"count": 0, "labelled": False, "text": ""})
    for pattern, value in SCALE_PATTERNS:
        for m in pattern.finditer(text):
            try:
                v = round(value(m), 4)
            except (ValueError, ZeroDivisionError):
                continue
            if not 0.05 <= v <= 5000:
                continue
            entry = found[v]
            entry["count"] += 1
            entry["text"] = entry["text"] or m.group(0).strip()
            before = text[max(0, m.start() - 12): m.start()].upper()
            if "SCALE" in before or "SCALE" in m.group(0).upper():
                entry["labelled"] = True
    ranked = sorted(found.items(), key=lambda kv: (not kv[1]["labelled"], -kv[1]["count"]))
    return [{"ft_per_in": v, "text": e["text"], "labelled": e["labelled"]} for v, e in ranked]


def _dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def _area(pts):
    n = len(pts)
    return abs(sum(pts[i][0] * pts[(i + 1) % n][1] - pts[(i + 1) % n][0] * pts[i][1] for i in range(n))) / 2


def _length(pts, closed=False):
    total = sum(_dist(pts[i - 1], pts[i]) for i in range(1, len(pts)))
    return total + (_dist(pts[-1], pts[0]) if closed and len(pts) > 2 else 0)


def _bezier(p0, p1, p2, p3, n=6):
    out = []
    for i in range(1, n + 1):
        t = i / n
        u = 1 - t
        out.append((u**3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t**3 * p3[0],
                    u**3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t**3 * p3[1]))
    return out


def path_pieces(path):
    """One PDF path as polylines in points: (pts, closed)."""
    pieces = []
    cur = []

    def flush(closed=False):
        nonlocal cur
        if len(cur) >= 2:
            pieces.append((cur, closed))
        cur = []

    for item in path["items"]:
        op = item[0]
        if op == "re":
            flush()
            r = item[1]
            pieces.append(([(r.x0, r.y0), (r.x1, r.y0), (r.x1, r.y1), (r.x0, r.y1)], True))
        elif op == "qu":
            flush()
            q = item[1]
            pieces.append(([(q.ul.x, q.ul.y), (q.ur.x, q.ur.y), (q.lr.x, q.lr.y), (q.ll.x, q.ll.y)], True))
        elif op in ("l", "c"):
            a = (item[1].x, item[1].y)
            if cur and _dist(cur[-1], a) > TOUCH_PT:
                flush()
            if not cur:
                cur = [a]
            if op == "l":
                cur.append((item[2].x, item[2].y))
            else:
                cur.extend(_bezier(a, (item[2].x, item[2].y), (item[3].x, item[3].y), (item[4].x, item[4].y)))
    if cur:
        closed = bool(path.get("closePath")) or bool(path.get("fill")) or (len(cur) > 2 and _dist(cur[0], cur[-1]) <= TOUCH_PT)
        flush(closed)
    return pieces


def _direction(a, b):
    d = _dist(a, b)
    return ((b[0] - a[0]) / d, (b[1] - a[1]) / d) if d > 1e-9 else None


def _aligned(u, v):
    if not u or not v:
        return False
    return (u[0] * v[0] + u[1] * v[1]) >= math.cos(math.radians(ALIGN_DEG))


def chain(lines):
    """Join open polylines that touch, then bridge dash gaps that carry straight on."""
    lines = [list(p) for p in lines]
    for tol, need_align in ((TOUCH_PT, False), (BRIDGE_PT, True)):
        changed = True
        while changed:
            changed = False
            cell = tol * 2
            grid = defaultdict(list)
            for i, p in enumerate(lines):
                if p is None:
                    continue
                for end in (0, -1):
                    x, y = p[end]
                    grid[(int(x // cell), int(y // cell))].append((i, end))
            for i, p in enumerate(lines):
                if p is None:
                    continue
                for end in (-1, 0):
                    if lines[i] is None:
                        break
                    p = lines[i]
                    pt = p[end]
                    out = _direction(p[-2], p[-1]) if end == -1 else _direction(p[1], p[0])
                    best = None
                    gx, gy = int(pt[0] // cell), int(pt[1] // cell)
                    for dx in (-1, 0, 1):
                        for dy in (-1, 0, 1):
                            for j, jend in grid.get((gx + dx, gy + dy), ()):
                                if j == i or lines[j] is None:
                                    continue
                                q = lines[j]
                                d = _dist(pt, q[jend])
                                if d > tol:
                                    continue
                                if need_align:
                                    # The gap must carry straight on from this line. The next
                                    # dash may turn (a fence corner), so its own direction is free.
                                    gap = _direction(pt, q[jend])
                                    if gap and not _aligned(out, gap):
                                        continue
                                if best is None or d < best[0]:
                                    best = (d, j, jend)
                    if best is None:
                        continue
                    _, j, jend = best
                    q = lines[j]
                    if jend == -1:
                        q = q[::-1]
                    joined = (p + q) if end == -1 else (q[::-1] + p)
                    lines[i], lines[j] = joined, None
                    changed = True
    out = []
    for p in lines:
        if p is None:
            continue
        closed = len(p) > 3 and _dist(p[0], p[-1]) <= BRIDGE_PT
        out.append((p, closed))
    return out


def _side_by_side(strokes):
    """True for hatch: short strokes whose nearest neighbour sits beside them, not ahead.

    The dashes of a dashed line sit end to end along their own direction; hatch strokes
    sit in parallel rows. Measured on a sample so a 27,000-stroke gravel hatch stays fast.
    """
    import numpy as np
    from scipy.spatial import cKDTree

    sample = strokes[:: max(1, len(strokes) // 2000)]
    mids = np.array([((p[0][0] + p[-1][0]) / 2, (p[0][1] + p[-1][1]) / 2) for p in sample])
    dirs = []
    for p in sample:
        d = _direction(p[0], p[-1])
        dirs.append(d or (1.0, 0.0))
    dirs = np.array(dirs)
    _, idx = cKDTree(mids).query(mids, k=2)
    to = mids[idx[:, 1]] - mids
    norm = np.linalg.norm(to, axis=1)
    ok = norm > 1e-6
    cos = np.abs((to[ok] * dirs[ok]).sum(axis=1) / norm[ok])
    return bool(len(cos)) and float(np.median(cos)) < 0.9  # dashes sit at about 1.0


def _raster_areas(segments, k, hatch_short):
    """Filled regions of a hatched layer, in feet.

    Returns ([(area_sf, width_ft, bbox_pt)], mask, origin_pt, pixels_per_pt, pad_px).
    """
    import numpy as np
    from scipy import ndimage
    from scipy.spatial import cKDTree

    xs = [c for s in segments for c in (s[0][0], s[1][0])]
    ys = [c for s in segments for c in (s[0][1], s[1][1])]
    x0, y0, x1, y1 = min(xs), min(ys), max(xs), max(ys)
    span_ft = max(x1 - x0, y1 - y0) * k
    res = max(1.0, span_ft / 4000.0)  # feet per pixel
    ppt = k / res  # pixels per point
    mids = np.array([((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) for a, b in hatch_short]) if hatch_short else None
    spacing_ft = 3.0
    if mids is not None and len(mids) > 3:
        d, _ = cKDTree(mids).query(mids, k=2)
        spacing_ft = float(np.median(d[:, 1])) * k
    it = max(1, min(10, int(math.ceil(spacing_ft * 1.5 / res))))
    # Margin wider than the closing, so closing never eats the edge of the drawing.
    pad = it + 3
    w, h = int((x1 - x0) * ppt) + 2 * pad + 1, int((y1 - y0) * ppt) + 2 * pad + 1
    grid = np.zeros((h, w), dtype=bool)
    for a, b in segments:
        n = max(2, int(_dist(a, b) * ppt * 2) + 1)
        t = np.linspace(0, 1, n)
        cx = ((a[0] + (b[0] - a[0]) * t) - x0) * ppt + pad
        cy = ((a[1] + (b[1] - a[1]) * t) - y0) * ppt + pad
        grid[cy.astype(int), cx.astype(int)] = True
    closed = ndimage.binary_closing(grid, iterations=it)
    # Fill only small holes (gaps in the hatch). The middle of a ring road is not road.
    holes = ndimage.binary_fill_holes(closed) & ~closed
    hole_labels, _ = ndimage.label(holes)
    if hole_labels.max():
        sizes = ndimage.sum(holes, hole_labels, index=range(1, hole_labels.max() + 1)) * res * res
        small = [i + 1 for i, a in enumerate(sizes) if a <= max(100.0, (spacing_ft * 4) ** 2)]
        closed = closed | np.isin(hole_labels, small)
    labels, _ = ndimage.label(closed)
    regions = []
    for idx, sl in enumerate(ndimage.find_objects(labels), start=1):
        comp = labels[sl] == idx
        area_sf = float(comp.sum()) * res * res
        if area_sf < 20:
            continue
        # Width of a strip from its distance transform: the mean distance to the edge of
        # a strip w wide is w/4. Padded, so the slice edge is not mistaken for the inside.
        dt = ndimage.distance_transform_edt(np.pad(comp, 1))[1:-1, 1:-1] * res
        width = max(res, 4.0 * (float(dt[comp].mean()) - res / 2))
        bbox = ((sl[1].start - pad) / ppt + x0, (sl[0].start - pad) / ppt + y0, (sl[1].stop - pad) / ppt + x0, (sl[0].stop - pad) / ppt + y0)
        regions.append((area_sf, width, bbox))
    return regions, closed, (x0, y0), ppt, pad


def _r(v):
    return round(v, 2)


def measure_page(page, ft_per_in):
    k = ft_per_in / 72.0
    by_layer = defaultdict(list)
    for path in page.get_drawings():
        layer = path.get("layer") or ""
        if layer:
            by_layer[layer].append(path)
    shapes, layers, notes = [], [], []
    for layer, paths in by_layer.items():
        closed_polys, open_lines = [], []
        for path in paths:
            for pts, closed in path_pieces(path):
                (closed_polys if closed and len(pts) >= 3 else open_lines).append(pts)
        short = [p for p in open_lines if _length(p) < HATCH_SHORT_PT]
        hatch = (len(short) >= HATCH_MIN_STROKES and len(short) > 0.6 * max(1, len(open_lines) + len(closed_polys))
                 and _side_by_side(short))
        layer_shapes = []
        chains = None
        if hatch:
            lengths = [_length(p) for p in open_lines]
            segs = [(p[i - 1], p[i]) for p in open_lines + closed_polys for i in range(1, len(p))]
            short_segs = [(p[0], p[-1]) for p in short]
            regions, mask, (ox, oy), ppt, pad = _raster_areas(segs, k, short_segs)
            # Many small separate patches are symbols (plants, markers), one per patch.
            symbols = len(regions) >= 5 and sorted(r[0] for r in regions)[len(regions) // 2] < 2500
            for area_sf, width, (bx0, by0, bx1, by1) in regions:
                if symbols:
                    layer_shapes.append({
                        "kind": "area",
                        "pts": [[_r(bx0 * k), _r(by0 * k)], [_r(bx1 * k), _r(by0 * k)], [_r(bx1 * k), _r(by1 * k)], [_r(bx0 * k), _r(by1 * k)]],
                        "area": _r(area_sf), "length": _r(2 * ((bx1 - bx0) + (by1 - by0)) * k), "symbol": True,
                    })
                    continue
                centerline = area_sf / width
                layer_shapes.append({
                    "kind": "area",
                    "pts": [[_r(bx0 * k), _r(by0 * k)], [_r(bx1 * k), _r(by0 * k)], [_r(bx1 * k), _r(by1 * k)], [_r(bx0 * k), _r(by1 * k)]],
                    "area": _r(area_sf),
                    # Perimeter of the strip with this area and width, so the app's
                    # outline-to-centerline rule gives area / width back.
                    "length": _r(2 * centerline + 2 * width),
                    "hatched": True,
                    "width_ft": _r(width),
                })
            # Long lines inside a hatched region are its edges, not extra work.
            import numpy as np
            keep = []
            for p, L in zip(open_lines, lengths):
                if L < HATCH_SHORT_PT:
                    continue
                mx, my = (p[0][0] + p[-1][0]) / 2, (p[0][1] + p[-1][1]) / 2
                ix, iy = int((mx - ox) * ppt) + pad, int((my - oy) * ppt) + pad
                inside = 0 <= iy < mask.shape[0] and 0 <= ix < mask.shape[1] and bool(np.any(mask[max(0, iy - 2): iy + 3, max(0, ix - 2): ix + 3]))
                if not inside:
                    keep.append(p)
            chains = [(p, False) for p in keep]
            closed_polys = []
        for pts, closed in chains if chains is not None else chain(open_lines):
            ft = [[_r(x * k), _r(y * k)] for x, y in pts]
            if closed:
                layer_shapes.append({"kind": "area", "pts": ft, "area": _r(_area(pts) * k * k), "length": _r(_length(pts, True) * k)})
            else:
                layer_shapes.append({"kind": "line", "pts": ft, "area": 0, "length": _r(_length(pts) * k)})
        for pts in closed_polys:
            a = _area(pts) * k * k
            if a < 0.01:
                continue
            ft = [[_r(x * k), _r(y * k)] for x, y in pts]
            layer_shapes.append({"kind": "area", "pts": ft, "area": _r(a), "length": _r(_length(pts, True) * k)})
        # The same shape drawn twice (a fill and its outline) counts once.
        seen, unique, dupes = set(), [], 0
        for s in layer_shapes:
            xs = [p[0] for p in s["pts"]]
            ys = [p[1] for p in s["pts"]]
            key = (s["kind"], round(min(xs), 1), round(min(ys), 1), round(max(xs), 1), round(max(ys), 1)) + ((round(s["length"], 0),) if s["kind"] == "line" else ())
            if key in seen:
                dupes += 1
                continue
            seen.add(key)
            unique.append(s)
        for s in unique:
            s["layer"] = layer
        shapes.extend(unique)
        layers.append({"name": layer, "paths": len(paths), "shapes": len(unique), "hatched": hatch, "duplicates_removed": dupes})
    return shapes, layers, notes


def measure_pdf(data):
    """Measure every sheet of a drawing PDF given as bytes. Returns a JSON-ready dict."""
    import fitz

    doc = fitz.open(stream=data, filetype="pdf")
    ocgs = doc.get_ocgs() or {}
    result = {"version": VERSION, "status": "measured", "note": "", "pages": [], "warnings": []}
    if not ocgs:
        result["status"] = "no_layers"
        result["note"] = "No CAD layers in this PDF. Measure it by hand in the viewer."
        return result
    measured = 0
    for page in doc:
        text = page.get_text()
        scales = find_scales(text)
        w_in, h_in = page.rect.width / 72.0, page.rect.height / 72.0
        entry = {"page": page.number + 1, "width_pt": _r(page.rect.width), "height_pt": _r(page.rect.height), "scales": scales, "shapes": [], "layers": []}
        if not scales:
            entry["note"] = "No drawing scale found on this sheet."
            result["pages"].append(entry)
            continue
        scale = scales[0]
        entry["scale_ft_per_in"] = scale["ft_per_in"]
        entry["scale_text"] = scale["text"]
        others = [s["text"] for s in scales[1:]]
        if others:
            result["warnings"].append(f"Sheet {page.number + 1} also shows {', '.join(others)}; measured at {scale['text']}, the main plan scale. Details drawn at other scales are set aside.")
        if max(w_in, h_in) < 30:
            result["warnings"].append(f"Sheet {page.number + 1} is {max(w_in, h_in):.0f} x {min(w_in, h_in):.0f} in. If this is a reduced print of a full-size sheet, the written scale does not hold. Check one known length.")
        shapes, layers, _ = measure_page(page, scale["ft_per_in"])
        entry["shapes"], entry["layers"] = shapes, layers
        measured += 1 if shapes else 0
        result["pages"].append(entry)
    if not measured:
        result["status"] = "no_scale"
        result["note"] = "The PDF has CAD layers but no readable drawing scale. Measure it by hand in the viewer after setting the scale."
    else:
        n = sum(len(p["shapes"]) for p in result["pages"])
        result["note"] = f"Measured {n} shapes on {measured} sheet{'s' if measured != 1 else ''}."
    return result

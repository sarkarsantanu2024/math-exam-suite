"""Read a printed maths paper that carries no marks or codes: tables with a dark strip of question numbers,
the printed sums under it and one answer row at the bottom. Works from the printed lines, table by table, so creased paper is fine."""
from __future__ import annotations

import cv2
import numpy as np

from .page import PageError

LONG = 2600  # pixels on the longer side while looking for tables
TILTS = np.linspace(-6.0, 6.0, 49)  # how much a row may climb per column


def _fit(img: np.ndarray) -> np.ndarray:
    k = LONG / max(img.shape[:2])
    return cv2.resize(img, None, fx=k, fy=k, interpolation=cv2.INTER_AREA if k < 1 else cv2.INTER_CUBIC)


def light(img: np.ndarray) -> np.ndarray:
    """Grey picture with shadows and uneven lamp light divided out: paper is about 255."""
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    small = cv2.resize(gray, None, fx=0.25, fy=0.25, interpolation=cv2.INTER_AREA)
    bg = cv2.GaussianBlur(cv2.medianBlur(cv2.dilate(small, np.ones((21, 21), np.uint8)), 31), (0, 0), 6)
    bg = cv2.resize(bg, (gray.shape[1], gray.shape[0]), interpolation=cv2.INTER_LINEAR)
    return np.clip(gray.astype(np.float32) / np.maximum(bg, 30) * 255, 0, 255).astype(np.uint8)


def strips(lit: np.ndarray) -> list[np.ndarray]:
    """Masks of the dark strips with the question numbers, top to bottom. Pieces of one strip (glare, a worn print) are joined."""
    H, W = lit.shape
    dark = (cv2.GaussianBlur(lit, (5, 5), 0) < 150).astype(np.uint8)
    dark = cv2.morphologyEx(dark, cv2.MORPH_CLOSE, np.ones((9, 25), np.uint8))
    dark = cv2.morphologyEx(dark, cv2.MORPH_OPEN, np.ones((15, 61), np.uint8))
    n, lab, stats, _ = cv2.connectedComponentsWithStats(dark)
    parts = []
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        if w < 0.03 * W or x <= 2 or x + w >= W - 2 or y + h >= H - 2 or area > 90 * w:
            continue
        ys, xs = np.where(lab[y : y + h, x : x + w] == i)
        thick = area / w
        if not 18 <= thick <= 80 or lit[y : y + h, x : x + w][lab[y : y + h, x : x + w] == i].mean() > 135:
            continue
        k, c = np.polyfit(xs + x, ys + y, 1)
        parts.append({"ids": [i], "x0": x, "x1": x + w, "k": k, "c": c, "t": thick})
    parts.sort(key=lambda p: p["x0"])
    joined: list[dict] = []
    for p in parts:
        for q in joined:
            mid = (q["x1"] + p["x0"]) / 2
            if -20 < p["x0"] - q["x1"] < 0.35 * W and abs((q["k"] * mid + q["c"]) - (p["k"] * mid + p["c"])) < 26 and 0.5 < p["t"] / q["t"] < 2 and abs(p["k"] - q["k"]) < 0.08:
                ys, xs = np.where(np.isin(lab, q["ids"] + p["ids"]))
                q["ids"] += p["ids"]
                q["x1"] = max(q["x1"], p["x1"])
                q["k"], q["c"] = np.polyfit(xs, ys, 1)
                break
        else:
            joined.append(p)
    joined = [q for q in joined if q["x1"] - q["x0"] > 0.2 * W and q["x1"] - q["x0"] > 8 * q["t"]]
    joined.sort(key=lambda q: q["k"] * (q["x0"] + q["x1"]) / 2 + q["c"])
    return [np.isin(lab, q["ids"]).astype(np.uint8) for q in joined]


def _edge(mask: np.ndarray) -> tuple[int, int, np.ndarray, np.ndarray]:
    """Left, right, and the smooth top and bottom edge of a strip for every x between."""
    xs = np.where(mask.any(axis=0))[0]
    x0, x1 = int(xs[0]), int(xs[-1])
    top = np.array([np.argmax(mask[:, x]) for x in xs], np.float32)
    bot = np.array([mask.shape[0] - 1 - np.argmax(mask[::-1, x]) for x in xs], np.float32)
    grid = np.arange(x0, x1 + 1)

    def smooth(v):
        v = np.interp(grid, xs, v).astype(np.float32)
        pad = 90
        v = np.concatenate([2 * v[0] - v[pad:0:-1], v, 2 * v[-1] - v[-2 : -pad - 2 : -1]])
        v = np.array([np.median(v[max(0, i - 60) : i + 61]) for i in range(len(v))], np.float32)
        return cv2.GaussianBlur(v[None], (0, 0), 12)[0][pad : pad + len(grid)]

    return x0, x1, smooth(top), smooth(bot)


def tables(lit: np.ndarray) -> list[dict]:
    """Every table: its columns with the printed sum and the answer cell as four corner points in the picture."""
    masks = strips(lit)
    edges = [_edge(m) for m in masks]
    out = []
    for n, (x0, x1, top, bot) in enumerate(edges):
        side = 30
        w = x1 - x0 + 1 + 2 * side
        k = np.polyfit(np.arange(len(bot)), bot, 1)[0]
        line = np.concatenate([bot[0] - k * np.arange(side, 0, -1), bot, bot[-1] + k * np.arange(1, side + 1)])
        depth = int(lit.shape[0] - line.min()) - 5
        for a0, a1, t2, _ in edges[n + 1 :]:
            lo, hi = max(a0, x0), min(a1, x1)
            if hi - lo > 50:
                depth = min(depth, int(np.max(t2[lo - a0 : hi - a0] - bot[lo - x0 : hi - x0])) + 16)
        depth = min(depth, 620)
        # u runs along the strip, v straight down from its lower edge
        mu = np.tile(np.arange(w, dtype=np.float32) + x0 - side, (depth, 1))
        mv = (line[None] + np.arange(depth)[:, None]).astype(np.float32)
        flat = cv2.remap(lit, mu, mv, cv2.INTER_LINEAR, borderValue=255)
        t = _table(flat, side, float(np.median(bot - top)))
        if t:
            t["at"] = lambda u, v, mu=mu, line=line, x0=x0, side=side: (u + x0 - side, float(np.interp(u, np.arange(len(line)), line)) + v)
            t["flat"] = flat
            out.append(t)
    return out


def _table(flat: np.ndarray, side: int, strip: float) -> dict | None:
    H, W = flat.shape
    ink = cv2.morphologyEx(flat, cv2.MORPH_BLACKHAT, np.ones((15, 15), np.uint8))
    ink = (ink > 28).astype(np.uint8)
    # upright lines: long runs, allowed to lean a little
    up = cv2.morphologyEx(cv2.dilate(ink, np.ones((1, 5), np.uint8)), cv2.MORPH_OPEN, np.ones((61, 1), np.uint8))
    n, lab, stats, _ = cv2.connectedComponentsWithStats(up)
    lines = []
    for i in range(1, n):
        x, y, w, h, _ = stats[i]
        if h > 75 and w < 90 and y < 45:  # printed lines start at the strip, pen strokes do not
            ys, xs = np.where(lab == i)
            lean = np.polyfit(ys, xs, 1)
            if -14 < np.polyval(lean, 10) - side < W - 2 * side + 14:
                lines.append({"end": y + h, "fit": lean, "u": float(np.polyval(lean, 10))})
    lines.sort(key=lambda q: q["u"])
    kept: list[dict] = []
    for q in lines:  # a frame around the table gives double lines at its sides: the inner one is the table
        if kept and q["u"] - kept[-1]["u"] <= 32:
            if q["u"] < W / 2:
                kept[-1] = q
            continue
        kept.append(q)
    lines = kept
    if len(lines) < 3:
        return None
    # columns are equally wide on paper, and narrow evenly towards the far side in a tilted photo; fill in lines that were missed
    u = np.array([q["u"] for q in lines])
    gap = np.diff(u)
    whole = gap < 1.5 * np.median(gap)
    mid = (u[1:] + u[:-1]) / 2
    k, c = np.polyfit(mid[whole], gap[whole], 1) if whole.sum() > 3 else (0.0, float(np.median(gap)))
    if abs(k) > 0.05:
        k, c = 0.0, float(np.median(gap[whole]))

    def width(at: float) -> float:
        return max(20.0, k * at + c)

    cols = [lines[0]["fit"]]
    for q, r in zip(lines, lines[1:]):
        d = r["u"] - q["u"]
        steps = max(1, round(d / width((q["u"] + r["u"]) / 2)))
        cols += [q["fit"] + (r["fit"] - q["fit"]) * j / steps for j in range(1, steps)] + [r["fit"]]
    while (at := float(np.polyval(cols[0], 10))) - side > 0.6 * width(at):
        cols.insert(0, cols[0] - np.array([0, width(at)]))
    while W - side - (at := float(np.polyval(cols[-1], 10))) > 0.6 * width(at):
        cols.append(cols[-1] + np.array([0, width(at)]))
    count = len(cols) - 1
    if not 2 <= count <= 30:
        return None
    # level lines: dark across nearly the whole column
    level = []
    for i in range(count):
        us = np.linspace(0.12, 0.88, 25)
        rows = np.arange(30, H)
        left, right = np.polyval(cols[i], rows), np.polyval(cols[i + 1], rows)
        xs = np.clip((left[:, None] + (right - left)[:, None] * us[None]).astype(int), 0, W - 1)
        fat = cv2.dilate(ink, np.ones((7, 1), np.uint8))
        hit = fat[rows[:, None], xs].mean(axis=1)
        level.append(hit)
    level = np.array(level)
    # neighbours vote together, following the slope: a digit cannot look like a line in every column
    best = []
    grid = np.arange(count) - (count - 1) / 2
    for tilt in TILTS:
        total = np.zeros(level.shape[1])
        for i in range(count):
            total += np.roll(level[i], -round(tilt * grid[i]))
        best.append(total / count)
    best = np.array(best)
    tilt_i, _ = np.unravel_index(np.argmax(best), best.shape)
    peak = best.max(axis=0)
    found, v = [], 0
    while v < len(peak):
        if peak[v] > 0.72:
            e = v
            while e < len(peak) and peak[e] > 0.72:
                e += 1
            m = v + int(np.argmax(peak[v : min(e, v + 10)]))  # a strip right below runs into the line: the line comes first
            found.append((30 + v + min(e - 1 - v, 9) / 2, float(TILTS[int(np.argmax(best[:, m]))])))
            v = e
        v += 1
    found = [f for f in found if f[0] > 50]
    if len(found) < 2:
        return None
    # the answer row is the first space between two lines tall enough to write in
    a = b = None
    for p, q in zip(found, found[1:]):
        if 55 < q[0] - p[0] < 230:
            a, b = p, q
            break
    if a is None:
        return None

    def y(line, i):  # refine in this column
        want = line[0] + line[1] * grid[i]
        lo = int(max(0, want - 30 - 14))
        part = level[i][lo : int(want - 30 + 15)]
        if len(part) and part.max() > 0.8:
            first = int(np.argmax(part > part.max() - 0.12))
            run = first
            while run + 1 < min(len(part), first + 10) and part[run + 1] > part.max() - 0.12:
                run += 1
            return 30 + lo + (first + run) / 2
        return want

    def edge(line):  # heights in the middle of the columns -> heights at the column lines, odd ones out smoothed
        v = np.array([y(line, i) for i in range(count)])
        v = np.array([np.median([v[max(0, i - 1)], v[i], v[min(count - 1, i + 1)]]) if abs(v[i] - np.median(v[max(0, i - 1) : i + 2])) > 7 else v[i] for i in range(count)])
        return np.concatenate([[v[0] - (v[1] - v[0]) / 2], (v[1:] + v[:-1]) / 2, [v[-1] + (v[-1] - v[-2]) / 2]])

    top_y, bot_y = edge(a), edge(b)
    sides = []
    for i, c in enumerate(cols):  # exactly where the printed line runs beside the answer row
        ya, yb = float(top_y[i]), float(bot_y[i])
        rows = np.arange(int(ya) + 4, max(int(ya) + 20, int(yb) - 3)).clip(0, H - 1)
        xa, xb = float(np.polyval(c, ya)), float(np.polyval(c, yb))
        score, da, db = -1.0, 0, 0
        for p in range(-20, 21, 2):
            for q in range(-20, 21, 2):
                if abs(p - q) > 14:
                    continue
                at = np.interp(rows, [ya, yb], [xa + p, xb + q]).round().astype(int).clip(1, W - 2)
                hit = float(np.maximum(ink[rows, at], np.maximum(ink[rows, at - 1], ink[rows, at + 1])).mean()) - 0.007 * (abs(p) + abs(q)) / 2 - 0.006 * abs(p - q)
                if hit > score:
                    score, da, db = hit, p, q
        sides.append((xa + da, xb + db) if score > 0.6 else (xa, xb))

    cells = []
    for i in range(count):
        (la, lb), (ra, rb) = sides[i], sides[i + 1]
        q = [(la, top_y[i]), (ra, top_y[i + 1]), (rb, bot_y[i + 1]), (lb, bot_y[i])]
        cells.append({"answer": np.array(q, np.float32), "sum": np.array([(np.polyval(cols[i], 2), 2), (np.polyval(cols[i + 1], 2), 2), q[1], q[0]], np.float32)})
    return {"cells": cells}


# ---------- handwriting in the answer row ----------

W0, H0, MX, MY = 200, 170, 70, 40  # one cell at reading size, and how far around it we look


def _strokes(flat: np.ndarray, quad: np.ndarray) -> tuple[np.ndarray, float]:
    """Pen strokes that belong to this cell, printed lines removed, and how strong the pen is."""
    dst = np.array([[MX, MY], [MX + W0, MY], [MX + W0, MY + H0], [MX, MY + H0]], np.float32)
    H, W = H0 + 2 * MY, W0 + 2 * MX
    cell = cv2.warpPerspective(flat, cv2.getPerspectiveTransform(quad, dst), (W, H), flags=cv2.INTER_CUBIC, borderValue=255)
    disc = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (31, 31))
    hat = cv2.morphologyEx(cv2.GaussianBlur(cell, (5, 5), 0), cv2.MORPH_BLACKHAT, disc)
    inner = hat[MY + 16 : MY + H0 - 16, MX + 16 : MX + W0 - 16]
    noise = float(np.median(inner)) + 1
    strong = float(np.percentile(inner, 98))
    high = max(12.0, noise * 2.2, min(0.4 * strong, 55))
    low = max(8.0, noise * 1.7, 0.55 * high)
    # printed lines: found near where they must be, taken out with their soft edge
    dark = (hat > max(low, 14)).astype(np.uint8)
    line = np.zeros_like(dark)
    for x in (MX, MX + W0):
        band = dark[:, x - 20 : x + 21]
        core = cv2.morphologyEx(cv2.dilate(band, np.ones((5, 3), np.uint8)), cv2.MORPH_OPEN, np.ones((95, 1), np.uint8))
        line[:, x - 20 : x + 21] |= core
    for y in (MY, MY + H0):
        band = dark[y - 20 : y + 21]
        core = cv2.morphologyEx(cv2.dilate(band, np.ones((3, 5), np.uint8)), cv2.MORPH_OPEN, np.ones((1, 110), np.uint8))
        line[y - 20 : y + 21] |= core
    line = cv2.dilate(line, np.ones((3, 3), np.uint8))
    n, lab = cv2.connectedComponents((hat > low).astype(np.uint8) & (1 - line), connectivity=8)
    seen = np.unique(lab[(hat > high) & (line == 0)])
    pen = np.isin(lab, seen[seen > 0]).astype(np.uint8)
    # heal strokes a line ran through: both sides touch the line at the same place
    pen |= cv2.morphologyEx(pen, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8)) & line
    n, lab, stats, mid = cv2.connectedComponentsWithStats(pen, connectivity=8)
    keep = np.zeros_like(pen)
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        cx, cy = mid[i]
        if area < 60 or max(w, h) < 16:
            continue
        if not (MX + 2 < cx < MX + W0 - 2 and MY + 6 < cy < MY + H0 - 4):
            continue
        if y + h < MY + 24 or y > MY + H0 - 18:  # the last printed number above, or the table below
            continue
        if w < 14 and h > 25 and (cx < MX + 16 or cx > MX + W0 - 16) and h < 0.45 * H0:
            continue  # crumbs of the side line
        if h < 14 and (y < MY + 18 or y + h > MY + H0 - 18):
            continue
        keep[lab == i] = 1
    return keep * 255, strong


def _even(g: np.ndarray) -> np.ndarray:
    """The digit reader learnt from strokes about a ninth of the digit's height: bring thin and thick pens to that."""
    x, y, w, h = _box(g)
    if h == 0:
        return g
    d = cv2.distanceTransform((g > 0).astype(np.uint8), cv2.DIST_L2, 3)
    ridge = d[(d > 0) & (d >= cv2.dilate(d, np.ones((3, 3), np.uint8)) - 1e-3)]
    width = 2 * float(np.median(ridge)) if len(ridge) else 1.0
    grow = int(round(max(h, w) * 0.115 - width))
    if grow >= 1:
        g = cv2.dilate(g, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (grow + 1, grow + 1)))
    return cv2.GaussianBlur(g, (5, 5), 0)


def _pieces(ink: np.ndarray) -> list[np.ndarray]:
    """Strokes grouped left to right: parts above one another belong to one digit."""
    n, lab, stats, _ = cv2.connectedComponentsWithStats((ink > 0).astype(np.uint8), connectivity=8)
    parts = sorted(([int(s[0]), int(s[0] + s[2]), [i]] for i, s in enumerate(stats) if i), key=lambda p: p[0])
    out: list[list] = []
    for a, b, ids in parts:
        if out and min(out[-1][1], b) - max(out[-1][0], a) > 0.45 * min(out[-1][1] - out[-1][0], b - a):
            out[-1] = [min(out[-1][0], a), max(out[-1][1], b), out[-1][2] + ids]
        else:
            out.append([a, b, ids])
    return [np.where(np.isin(lab, p[2]), ink, 0).astype(np.uint8) for p in out]


def _box(g: np.ndarray) -> tuple[int, int, int, int]:
    return cv2.boundingRect((g > 0).astype(np.uint8))


def _cuts(g: np.ndarray) -> list[tuple[np.ndarray, np.ndarray]]:
    """Ways to part two digits that touch: thin places near the middle."""
    x, _, w, h = _box(g)
    if w < 0.7 * h or w < 40:
        return []
    out = []
    for lean in (-0.25, 0.0, 0.25):
        yy, xx = np.indices(g.shape)
        u = xx + lean * (yy - g.shape[0] / 2)
        count = np.array([((g > 0) & (np.abs(u - c) < 0.5)).sum() for c in range(x, x + w)])
        lo, hi = int(0.25 * w), int(0.75 * w)
        c = x + lo + int(np.argmin(count[lo:hi]))
        out.append((np.where(u < c, g, 0).astype(np.uint8), np.where(u >= c, g, 0).astype(np.uint8)))
    return out


def read_row(flat: np.ndarray, quads: list[np.ndarray], provider) -> list[dict]:
    """Every answer of one table: text, how sure, and why a person should look when not sure."""
    return [_read(*_strokes(flat, q), provider) for q in quads]


def _read(ink: np.ndarray, strong: float, provider) -> dict:
    parts = _pieces(ink)
    tall = max((max(_box(p)[2:]) for p in parts), default=0)
    if strong < 19 or (strong < 26 and tall < 50):  # only the grain of the paper; even the faintest pencil is stronger
        return {"text": "", "confidence": 1.0 if strong < 18 else 0.6, "flags": [] if strong < 18 else ["faint"], "ink": round(strong)}
    if not parts:
        return {"text": "", "confidence": 0.5, "flags": ["faint"], "ink": round(strong)}
    tall = max(_box(p)[3] for p in parts)
    if tall < 32:
        return {"text": "", "confidence": 0.4, "flags": ["mark"], "ink": round(strong)}
    flags = ["faint"] if strong < 45 else []
    # small loose bits: join to the nearest digit when close, otherwise leave out and say so
    big = [p for p in parts if _box(p)[3] >= 0.42 * tall]
    for p in parts:
        if _box(p)[3] < 0.42 * tall:
            x, _, w, _ = _box(p)
            near = min(range(len(big)), key=lambda i: max(_box(big[i])[0] - (x + w), x - (_box(big[i])[0] + _box(big[i])[2])))
            bx, _, bw, _ = _box(big[near])
            if max(bx - (x + w), x - (bx + bw)) < 14:
                big[near] = np.maximum(big[near], p)
            else:
                flags.append("mark")
    text, sure = "", 1.0
    for p in big:
        probs = provider.classify([_even(p)])[0]
        best, second = np.sort(probs[:10])[::-1][:2]
        choice = [(str(int(np.argmax(probs[:10]))), float(best), float(best - second), float(probs[10]))]
        for a, b in _cuts(p):
            if min(_box(a)[3], _box(b)[3]) < 0.4 * _box(p)[3]:
                continue
            q = provider.classify([_even(a), _even(b)])
            t = "".join(str(int(np.argmax(r[:10]))) for r in q)
            s = float(min(r[:10].max() for r in q))
            m = float(min(np.diff(np.sort(r[:10])[-2:])[0] for r in q))
            choice.append((t, s, m, float(max(r[10] for r in q))))
        x, _, w, h = _box(p)
        pick = max(choice, key=lambda c: c[1] - c[3] + (0.35 if (len(c[0]) == 2) == (w > 1.0 * h) else 0))
        if len(choice) > 1 and len(pick[0]) == 2:
            flags.append("joined")
        text += pick[0]
        sure = min(sure, pick[1], pick[2])
        if pick[3] > 0.3:
            flags.append("unclear")
    if len(text) > 4:
        flags.append("long")
    return {"text": text, "confidence": round(sure, 3), "flags": sorted(set(flags)), "ink": round(strong)}


# ---------- the printed sums, for making the answer key once per paper ----------


def read_sums(flat: np.ndarray, quads: list[np.ndarray], provider) -> list[dict]:
    """The printed numbers of every question of a table, top to bottom."""
    cells = [_print(flat, q) for q in quads]
    glyphs = [g for _, _, gs, _ in cells for g in gs]
    if not glyphs:
        return [{"lines": [], "confidence": 0.0} for _ in quads]
    tall = float(np.median([g[4] for g in glyphs]))
    wide = float(np.median([g[3] for g in glyphs if g[4] > 0.7 * tall]))
    return [_numbers(lab, stats, [g for g in gs if g[4] > 0.7 * tall and g[4] < 1.5 * tall], tall, wide, provider) for _, lab, gs, stats in cells]


def _print(flat: np.ndarray, quad: np.ndarray):
    w = 260
    h = int(np.clip(w * (quad[3][1] - quad[0][1]) / max(1, quad[1][0] - quad[0][0]), 120, 900))
    dst = np.array([[0, 0], [w, 0], [w, h], [0, h]], np.float32)
    cell = cv2.warpPerspective(flat, cv2.getPerspectiveTransform(quad, dst), (w, h), flags=cv2.INTER_CUBIC, borderValue=255)
    hat = cv2.morphologyEx(cv2.GaussianBlur(cell, (3, 3), 0), cv2.MORPH_BLACKHAT, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (35, 35)))
    n, lab, stats, _ = cv2.connectedComponentsWithStats((hat > 75).astype(np.uint8), connectivity=8)
    glyphs = [(i, *(int(v) for v in stats[i][:4])) for i in range(1, n) if 24 <= stats[i][3] <= 75 and 6 <= stats[i][2] <= 110 and stats[i][0] > 6 and stats[i][0] + stats[i][2] < w - 6]
    return cell, lab, glyphs, stats


def _numbers(lab, stats, glyphs, tall: float, wide: float, provider) -> dict:
    if not glyphs:
        return {"lines": [], "confidence": 0.0}
    dashes = [d for d in stats[1:] if d[3] < 0.45 * tall and 0.25 * wide < d[2] < 1.1 * wide and d[2] > 1.4 * d[3]]
    rows: list[list] = []
    for g in sorted(glyphs, key=lambda g: g[2] + g[4] / 2):
        mid = g[2] + g[4] / 2
        if rows and abs(mid - np.mean([r[2] + r[4] / 2 for r in rows[-1]])) < 0.5 * tall:
            rows[-1].append(g)
        else:
            rows.append([g])
    narrow = 0.6 * tall / wide  # the picture may stretch the print; the digit reader wants natural proportions
    lines, sure = [], 1.0
    for row in rows:
        row.sort(key=lambda g: g[1])
        text = ""
        for i, x, y, gw, gh in row:
            g = np.where(lab[y : y + gh, x : x + gw] == i, 255, 0).astype(np.uint8)
            k = max(1, round(gw / (1.12 * wide))) if gw > 1.55 * wide else 1
            for part in np.array_split(g, k, axis=1):
                part = cv2.resize(part, (max(3, round(part.shape[1] * narrow * 2)), gh * 2), interpolation=cv2.INTER_LINEAR)
                ph, pw = part.shape
                # print leans to the right: set it upright, as handwriting mostly is
                part = cv2.warpAffine(cv2.copyMakeBorder(part, 8, 8, 24, 24, cv2.BORDER_CONSTANT), np.float32([[1, 0.17, -0.17 * ph / 2], [0, 1, 0]]), (pw + 48, ph + 16))
                q = provider.classify([_even(part)])[0]
                text += str(int(np.argmax(q[:10])))
                sure = min(sure, float(q[:10].max()))
        left, mid = row[0][1], np.mean([g[2] + g[4] / 2 for g in row])
        minus = any(d[0] + d[2] <= left + 8 and left - (d[0] + d[2]) < 0.8 * wide and abs(d[1] + d[3] / 2 - mid) < 0.35 * tall for d in dashes)
        lines.append(-int(text) if minus else int(text))
    return {"lines": lines, "confidence": round(sure, 3)}


# ---------- one picture in, everything on the page out ----------


def _place(t: dict, quad: np.ndarray, w: int, h: int) -> dict:
    """Where the answer cell is in the picture, as shares of its width and height."""
    p = np.array([t["at"](float(u), float(v)) for u, v in quad])
    x0, y0, x1, y1 = p[:, 0].min(), p[:, 1].min(), p[:, 0].max(), p[:, 1].max()
    return {"x": round(float(x0 / w), 5), "y": round(float(y0 / h), 5), "w": round(float((x1 - x0) / w), 5), "h": round(float((y1 - y0) / h), 5)}


def _sums(lit: np.ndarray, provider) -> list[tuple[dict, list[dict]]]:
    return [(t, read_sums(t["flat"], [c["sum"] for c in t["cells"]], provider)) for t in tables(lit)]


def _known(found) -> float:
    """How much of the print makes sense: an upside-down page has strips too, but no sums under them."""
    return sum(1 for _, sums in found for q in sums if len(q["lines"]) >= 2 and q["confidence"] > 0.8)


def read_paper(img: np.ndarray, provider) -> tuple[np.ndarray, list[dict]]:
    """The picture the right way up, and every table on it: printed sums with the handwritten answers."""
    img = _fit(img)
    best: tuple[float, np.ndarray, list] = (0, img, [])
    for turn in (None, cv2.ROTATE_180, cv2.ROTATE_90_CLOCKWISE, cv2.ROTATE_90_COUNTERCLOCKWISE):
        view = img if turn is None else cv2.rotate(img, turn)
        found = _sums(light(view), provider)
        score = _known(found)
        if score > best[0]:
            best = (score, view, found)
        if score >= 5 and score > 0.6 * sum(len(q) for _, q in found):
            break
    if best[0] < 3:
        raise PageError("no_tables", "No sums were found on this picture.")
    _, img, found = best
    h, w = img.shape[:2]
    out = []
    for t, sums in found:
        answers = read_row(t["flat"], [c["answer"] for c in t["cells"]], provider)
        out.append({"questions": [{"lines": q["lines"], "sure": q["confidence"], "text": r["text"], "confidence": r["confidence"], "flags": r["flags"], "place": _place(t, c["answer"], w, h)} for c, q, r in zip(t["cells"], sums, answers)]})
    return img, out

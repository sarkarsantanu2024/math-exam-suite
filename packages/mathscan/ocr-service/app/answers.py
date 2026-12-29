"""Read the answer boxes of a flattened page. One handwritten character per printed cell."""
from __future__ import annotations

import cv2
import numpy as np

from .digits import REJECT, DigitProvider
from .page import _HALF, CORNERS, HEIGHT, PAD, QR_BOX, WIDTH, _markers, _qr_corners


def ink_map(flat: np.ndarray) -> np.ndarray:
    """0 = paper, 255 = dark ink, with uneven lighting and shadows divided out."""
    gray = cv2.cvtColor(flat, cv2.COLOR_BGR2GRAY)
    paper = cv2.medianBlur(cv2.dilate(gray, np.ones((15, 15), np.uint8)), 41)
    norm = np.clip(gray.astype(np.float32) / np.maximum(paper, 1) * 255, 0, 255)
    ink = 255 - norm
    ink[ink < 38] = 0  # paper texture and light print
    return np.clip(ink * 1.6, 0, 255).astype(np.uint8)


def cell_ink(ink: np.ndarray, cell: dict) -> tuple[np.ndarray, float, float]:
    """Crop one cell without its printed frame. Returns the glyph, its share of inked
    pixels, and the share that was thrown away as frame or dirt."""
    x0, y0 = PAD + cell["x"] * WIDTH, PAD + cell["y"] * HEIGHT
    w, h = cell["w"] * WIDTH, cell["h"] * HEIGHT
    m = 0.09 * min(w, h)
    crop = ink[int(y0 + m) : int(y0 + h - m), int(x0 + m) : int(x0 + w - m)].copy()
    H, W = crop.shape
    n, labels, stats, _ = cv2.connectedComponentsWithStats((crop > 60).astype(np.uint8), connectivity=8)
    keep = np.zeros_like(crop)
    for i in range(1, n):
        x, y, cw, ch, area = stats[i]
        speck = area < 0.004 * H * W
        edge_line = (cw <= 0.09 * W and (x <= 1 or x + cw >= W - 1)) or (ch <= 0.09 * H and (y <= 1 or y + ch >= H - 1))
        if not speck and not edge_line:
            keep[labels == i] = 255
    keep = cv2.bitwise_and(crop, cv2.dilate(keep, np.ones((3, 3), np.uint8)))
    return keep, float((keep > 60).mean()), float((crop > 60).mean() - (keep > 60).mean())


BLANK, FAINT, DISCARDED = 0.006, 0.014, 0.02


def read_sign(ink: np.ndarray, cell: dict) -> tuple[str, float]:
    glyph, share, lost = cell_ink(ink, cell)
    if share < BLANK:
        return "", 0.999 if lost < DISCARDED else 0.5
    ys, xs = np.where(glyph > 60)
    wide, tall = xs.max() - xs.min() + 1, ys.max() - ys.min() + 1
    ratio = wide / tall
    if ratio >= 2.2 and wide > 0.25 * glyph.shape[1]:
        return "-", 0.995
    return "-", 0.4 if ratio > 1.4 else 0.2


REACH = 60  # pixels a box may be off before alignment. More than one box wide, so the true place is always among those compared
SEEN = 0.8  # share of the printed frame that must show. One box too far to the side shows at most 0.7 for three boxes


def _frames(ink: np.ndarray, region: dict, matrix: np.ndarray) -> tuple[float, np.ndarray, np.ndarray]:
    """Looks for the printed boxes of one question near the place where `matrix` expects them."""
    boxes = [(c["x"] * WIDTH + PAD, c["y"] * HEIGHT + PAD, c["w"] * WIDTH, c["h"] * HEIGHT) for c in region["cells"]]
    x0, y0 = min(b[0] for b in boxes), min(b[1] for b in boxes)
    x1, y1 = max(b[0] + b[2] for b in boxes), max(b[1] + b[3] for b in boxes)
    mid = np.array([(x0 + x1) / 2, (y0 + y1) / 2], np.float32)
    line = np.zeros((int(y1 - y0) + 17, int(x1 - x0) + 17), np.uint8)
    for x, y, w, h in boxes:
        cv2.rectangle(line, (round(x - x0) + 8, round(y - y0) + 8), (round(x - x0 + w) + 8, round(y - y0 + h) + 8), 1, 1)
    beside = cv2.dilate(line, np.ones((13, 13), np.uint8)) - cv2.dilate(line, np.ones((7, 7), np.uint8))
    shape = line / np.float32(line.sum()) - beside / np.float32(beside.sum())  # ink on the lines, none beside them: writing in the box hardly counts
    at = cv2.perspectiveTransform(mid[None, None], matrix)[0, 0]
    left, top = round(float(at[0]) - shape.shape[1] / 2) - REACH, round(float(at[1]) - shape.shape[0] / 2) - REACH
    H, W = ink.shape
    if left < 0 or top < 0 or left + shape.shape[1] + 2 * REACH > W or top + shape.shape[0] + 2 * REACH > H:
        return 0.0, mid, mid
    window = ink[top : top + shape.shape[0] + 2 * REACH, left : left + shape.shape[1] + 2 * REACH]
    _, score, _, (dx, dy) = cv2.minMaxLoc(cv2.matchTemplate(window, shape.astype(np.float32), cv2.TM_CCORR))
    return float(score), mid, np.array([left + dx + shape.shape[1] / 2, top + dy + shape.shape[0] / 2], np.float32)


def _lines(flat: np.ndarray) -> np.ndarray:
    """1 where there is any print or ink. Printed frames are light and thin, so one pixel of play is allowed."""
    gray = cv2.cvtColor(flat, cv2.COLOR_BGR2GRAY)
    return cv2.dilate((cv2.morphologyEx(gray, cv2.MORPH_BLACKHAT, np.ones((11, 11), np.uint8)) > 14).astype(np.float32), np.ones((3, 3), np.uint8))


def align(flat: np.ndarray, regions: list[dict]) -> tuple[np.ndarray, set[int]]:
    """For a page flattened from fewer than four marks: lines the page up with its own printed boxes.
    Returns the better page and the questions whose boxes cannot be seen (torn off, under a staple or in the binding)."""
    ink = _lines(flat)
    marks = _markers(cv2.cvtColor(flat, cv2.COLOR_BGR2GRAY))
    known = [(CORNERS[i] + _HALF, marks[i]) for i in marks]
    qr = _qr_corners(flat)
    if qr is not None:
        known.append((QR_BOX, qr))
    if not known:
        return flat, {r["no"] for r in regions}
    want, have = np.concatenate([k[0] for k in known]), np.concatenate([k[1] for k in known])
    mids = np.array([[np.mean([c["x"] + c["w"] / 2 for c in r["cells"]]) * WIDTH + PAD, np.mean([c["y"] + c["h"] / 2 for c in r["cells"]]) * HEIGHT + PAD] for r in regions])
    far = np.min(np.linalg.norm(mids[:, None] - want[None], axis=2), axis=1)
    matrix = np.eye(3)
    for share in (25, 40, 55, 70, 85, 100, 100):  # outward from the marks that can be seen: a row or box further on looks just the same
        near = [r for r, d in zip(regions, far) if d <= np.percentile(far, share)]
        good = [(a, b) for score, a, b in (_frames(ink, r, matrix) for r in near) if score >= SEEN]
        if len(good) < 3:
            continue
        a, b = np.concatenate([want, np.array([g[0] for g in good])]), np.concatenate([have, np.array([g[1] for g in good])])
        found, _ = cv2.findHomography(a.astype(np.float32), b.astype(np.float32), cv2.RANSAC, 5.0)
        if found is not None and np.median(np.linalg.norm(cv2.perspectiveTransform(want[None], found)[0] - have, axis=1)) < 5:
            matrix = found
    if not np.allclose(matrix, np.eye(3)):
        flat = cv2.warpPerspective(flat, np.linalg.inv(matrix), (flat.shape[1], flat.shape[0]), flags=cv2.INTER_LINEAR, borderValue=(0, 0, 0))
        ink = _lines(flat)
    still = [_frames(ink, r, np.eye(3)) for r in regions]
    return flat, {r["no"] for r, (score, a, b) in zip(regions, still) if score < SEEN or np.abs(a - b).max() > 6}


def read_answers(flat: np.ndarray, regions: list[dict], provider: DigitProvider, corners: int = 4) -> list[dict]:
    hidden: set[int] = set()
    if corners < 4:
        flat, hidden = align(flat, regions)
    ink = ink_map(flat)
    jobs, glyphs, lost_ink = [], [], set(hidden)
    for region in regions:
        for ci, cell in enumerate(region["cells"]):
            if cell["kind"] != "sign":
                glyph, share, lost = cell_ink(ink, cell)
                if share < BLANK and lost >= DISCARDED:
                    lost_ink.add(region["no"])  # looks empty, but something was there: let a person decide
                if share >= BLANK:
                    jobs.append((region["no"], ci, share))
                    glyphs.append(glyph)
    probs = provider.classify(glyphs)
    by_cell = {(no, ci): (p, share) for (no, ci, share), p in zip(jobs, probs)}
    return [_assemble(region, by_cell, ink, provider.version, region["no"] in lost_ink) for region in regions]


def _assemble(region: dict, by_cell: dict, ink: np.ndarray, version: str, lost: bool = False) -> dict:
    sign, flags = "", ["unclear_mark"] if lost else []
    ints, fracs = [], []  # (digit, probability, runner-up digit, runner-up probability) or None when blank
    conf = 1.0
    for ci, cell in enumerate(region["cells"]):
        if cell["kind"] == "sign":
            sign, c = read_sign(ink, cell)
            if c < 0.9:
                flags.append("sign_unclear")
            conf = min(conf, c)
            continue
        hit = by_cell.get((region["no"], ci))
        slot = None
        if hit is not None:
            p, share = hit
            order = np.argsort(p[:REJECT])[::-1]
            slot = (int(order[0]), float(p[order[0]]), int(order[1]), float(p[order[1]]))
            if p[REJECT] > 0.2:
                flags.append("overwritten")
            if share < FAINT:
                flags.append("faint")
        (ints if cell["kind"] == "int" else fracs).append(slot)

    written = [s for s in ints + fracs if s]
    base = {"no": region["no"], "model_version": version}
    if not written:
        if sign:
            return {**base, "recognized": False, "blank": False, "candidates": [], "confidence": 0.0, "flags": ["sign_without_number"]}
        return {**base, "recognized": True, "blank": True, "candidates": [], "confidence": 0.999, "flags": flags}

    def gap(slots, from_left):
        idx = [i for i, s in enumerate(slots) if s]
        return bool(idx) and (idx[-1] - idx[0] + 1 != len(idx) or (from_left and idx[0] != 0))

    if gap(ints, False) or gap(fracs, True) or (fracs and any(fracs) and ints and any(ints) and ints[-1] is None):
        flags.append("gap")

    conf = min([conf] + [s[1] for s in written])

    def text(swap=None):
        def run(slots, off):
            return "".join(str(s[2] if swap == i + off else s[0]) for i, s in enumerate(slots) if s)

        whole, part = run(ints, 0) or "0", run(fracs, len(ints))
        return sign + whole + ("." + part if part else "")

    slots = ints + fracs
    candidates = [{"value": text(), "confidence": round(conf, 4)}]
    weakest = sorted((i for i, s in enumerate(slots) if s), key=lambda i: slots[i][1])[:2]
    for i in weakest:
        if slots[i][3] > 0.01:
            candidates.append({"value": text(i), "confidence": round(slots[i][3], 4)})
    return {**base, "recognized": True, "blank": False, "candidates": candidates, "confidence": round(conf, 4), "flags": sorted(set(flags))}

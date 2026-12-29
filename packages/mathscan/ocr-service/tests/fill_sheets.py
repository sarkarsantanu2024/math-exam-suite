"""Test helper: turns a printed answer-sheet PDF into phone-like photos with handwritten answers.
Digits are real handwriting from the MNIST test split, which the model never trained on.
stdin: {"pdf": path, "out": dir, "regions": [...], "pages": [{"index": pdf page, "page": layout page, "answers": {"1": "35"}}], "mode": "photo|scan", "seed": 1}
"""
import json
import sys
from pathlib import Path

import cv2
import numpy as np
import pypdfium2 as pdfium

job = json.load(sys.stdin)
rng = np.random.default_rng(job.get("seed", 1))
bank = np.load(Path(__file__).parent / "digits.npz")
by = {d: np.where(bank["y"] == d)[0] for d in range(10)}
SCALE = 200 / 72
MARK = 24 + 13  # marker centre from the paper edge, in points (EDGE + MARK / 2 in layout.ts)


def write(img, cell, ch, shade):
    H, W = img.shape[:2]
    x = (MARK + cell["x"] * (595.28 - 2 * MARK)) * SCALE
    y = (MARK + cell["y"] * (841.89 - 2 * MARK)) * SCALE
    w, h = cell["w"] * (595.28 - 2 * MARK) * SCALE, cell["h"] * (841.89 - 2 * MARK) * SCALE
    if ch == "-":
        cy = int(y + h * rng.uniform(0.42, 0.58))
        cv2.line(img, (int(x + w * 0.24), cy), (int(x + w * 0.78), cy + int(rng.integers(-2, 3))), (shade,) * 3, 3, cv2.LINE_AA)
        return
    g = bank["x"][rng.choice(by[int(ch)])]
    ys, xs = np.where(g > 30)
    g = g[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1]
    k = min(h * rng.uniform(0.55, 0.74) / g.shape[0], w * 0.74 / g.shape[1])
    g = cv2.resize(g, None, fx=k, fy=k, interpolation=cv2.INTER_CUBIC).astype(np.float32) / 255
    gx = int(x + (w - g.shape[1]) / 2 + rng.uniform(-0.06, 0.06) * w)
    gy = int(y + (h - g.shape[0]) / 2 + rng.uniform(-0.07, 0.07) * h)
    a = np.clip(g, 0, 1)[..., None]
    roi = img[gy : gy + g.shape[0], gx : gx + g.shape[1]]
    roi[:] = (roi * (1 - a) + shade * a).astype(np.uint8)


def photo(img):
    H, W = img.shape[:2]
    canvas = np.full((int(H * 1.16), int(W * 1.2), 3), (96, 120, 140), np.uint8)
    oy, ox = int(H * 0.08), int(W * 0.1)
    canvas[oy : oy + H, ox : ox + W] = img
    h, w = canvas.shape[:2]
    src = np.array([[ox, oy], [ox + W, oy], [ox + W, oy + H], [ox, oy + H]], np.float32)
    dst = src + rng.uniform(-0.05, 0.05, (4, 2)).astype(np.float32) * W
    out = cv2.warpPerspective(canvas, cv2.getPerspectiveTransform(src, dst), (w, h), borderValue=(96, 120, 140))
    yy, xx = np.mgrid[0:h, 0:w]
    light = 1 - 0.38 * ((xx / w) * rng.uniform(0, 1) + (yy / h) * rng.uniform(0, 1)) / 1.2
    out = out * light[..., None] + rng.normal(0, 4, out.shape)
    out = cv2.GaussianBlur(np.clip(out, 0, 255).astype(np.uint8), (3, 3), 0)
    return cv2.rotate(out, cv2.ROTATE_180) if rng.random() < 0.2 else out


pdf = pdfium.PdfDocument(job["pdf"])
Path(job["out"]).mkdir(parents=True, exist_ok=True)
for p in job["pages"]:
    sheet = pdf[p["index"]]  # Legal and A3 carry the A4 sheet enlarged and centred: write on that part
    pw, ph = sheet.get_size()
    k = min(pw / 595.28, ph / 841.89)
    full = sheet.render(scale=SCALE / k).to_numpy()[:, :, :3].copy()
    ah, aw = round(841.89 * SCALE), round(595.28 * SCALE)
    oy, ox = max(0, (full.shape[0] - ah) // 2), max(0, (full.shape[1] - aw) // 2)
    img = full[oy : oy + ah, ox : ox + aw]
    shade = int(rng.integers(20, 95))  # dark pen to ordinary pencil
    for r in job["regions"]:
        a = p["answers"].get(str(r["no"]))
        if r["page"] != p["page"] or not a:
            continue
        cells = {k: [c for c in r["cells"] if c["kind"] == k] for k in ("sign", "int", "frac")}
        whole, _, part = a.lstrip("-").partition(".")
        if a.startswith("-"):
            write(img, cells["sign"][0], "-", shade)
        start = int(rng.integers(0, len(cells["int"]) - len(whole) + 1)) if not cells["frac"] else len(cells["int"]) - len(whole)
        for ch, c in zip(whole, cells["int"][start:]):
            write(img, c, ch, shade)
        for ch, c in zip(part, cells["frac"]):
            write(img, c, ch, shade)
    img = photo(full) if job["mode"] == "photo" else full
    cv2.imwrite(f"{job['out']}/{p['index']}.jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 82])

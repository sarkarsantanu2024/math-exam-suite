"""Test helper: draws a printed paper without codes, in the style centres use, and photographs it.
stdin: {"out": file.jpg, "title": "KIDS-9", "tables": [{"sums": [[4, 3, -2], ...], "written": ["5", "", ...]}], "seed": 1, "turn": 0, "bend": true}
Handwriting comes from the MNIST test split, never from real pupils."""
import json
import sys
from pathlib import Path

import cv2
import numpy as np

job = json.load(sys.stdin)
rng = np.random.default_rng(job.get("seed", 1))
bank = np.load(Path(__file__).parent / "digits.npz")
by = {d: np.where(bank["y"] == d)[0] for d in range(10)}
W, H, X0, X1 = 2600, 1840, 230, 2370
img = np.full((H, W, 3), 250, np.uint8)
FONT = cv2.FONT_HERSHEY_SIMPLEX
cv2.rectangle(img, (190, 60), (2410, H - 60), (60, 60, 60), 3)
cv2.putText(img, job["title"], (1150, 130), FONT, 1.7, (20, 20, 20), 5, cv2.LINE_AA)
cv2.putText(img, "Name :- ____________________    Centre name :- ____________________", (230, 210), FONT, 1.1, (20, 20, 20), 3, cv2.LINE_AA)


def number(text, right, base, size=1.05, color=(25, 25, 25)):
    (w, _), _ = cv2.getTextSize(text, FONT, size, 3)
    cv2.putText(img, text, (int(right - w), int(base)), FONT, size, color, 3, cv2.LINE_AA)


y = 290
for t in job["tables"]:
    n, rows = len(t["sums"]), max(len(s) for s in t["sums"])
    step = (X1 - X0) / n
    cv2.rectangle(img, (X0, y), (X1, y + 40), (45, 45, 45), -1)
    top, line = y + 40, y + 40 + rows * 40 + 14
    end = line + 96
    for i, s in enumerate(t["sums"]):
        number(str(i + 1), X0 + step * (i + 0.6), y + 32, 0.9, (240, 240, 240))
        for k, v in enumerate(s):
            number(str(v), X0 + step * (i + 0.72), top + 36 + k * 40)
        shade, text = int(rng.integers(30, 110)), t["written"][i]
        x = X0 + step * (i + 0.5) - len(text) * 25
        for ch in text:
            g = bank["x"][rng.choice(by[int(ch)])]
            ys, xs = np.where(g > 30)
            g = g[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1]
            k = min(66 / g.shape[0], 46 / g.shape[1])
            g = cv2.resize(g, None, fx=k, fy=k, interpolation=cv2.INTER_CUBIC).astype(np.float32) / 255
            gy, gx = int(line + 14 + (66 - g.shape[0]) / 2), int(x + (46 - g.shape[1]) / 2)
            a = np.clip(g, 0, 1)[..., None]
            roi = img[gy : gy + g.shape[0], gx : gx + g.shape[1]]
            roi[:] = (roi * (1 - a) + shade * a).astype(np.uint8)
            x += 52
    for i in range(n + 1):
        cv2.line(img, (int(X0 + i * step), top), (int(X0 + i * step), end), (50, 50, 50), 3)
    for v in (line, end):
        cv2.line(img, (X0, v), (X1, v), (50, 50, 50), 3)
    y = end + 70

canvas = np.full((H + 260, W + 260, 3), (50, 55, 60), np.uint8)
canvas[130 : 130 + H, 130 : 130 + W] = img
h, w = canvas.shape[:2]
if job.get("bend", True):  # the paper curls, and the phone is held at an angle
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    canvas = cv2.remap(canvas, xx, yy + 14 * np.sin(xx / w * 5 + rng.uniform(0, 3)), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    src = np.array([[0, 0], [w, 0], [w, h], [0, h]], np.float32)
    dst = src + rng.uniform(-0.03, 0.03, (4, 2)).astype(np.float32) * w
    canvas = cv2.warpPerspective(canvas, cv2.getPerspectiveTransform(src, dst), (w, h), borderValue=(50, 55, 60))
    light = 1 - 0.35 * (xx / w * rng.uniform(0, 1) + yy / h * rng.uniform(0, 1))
    canvas = np.clip(canvas * light[..., None] + rng.normal(0, 3, canvas.shape), 0, 255).astype(np.uint8)
canvas = np.rot90(canvas, -int(job.get("turn", 0)))
cv2.imwrite(job["out"], cv2.GaussianBlur(canvas, (3, 3), 0), [cv2.IMWRITE_JPEG_QUALITY, 85])

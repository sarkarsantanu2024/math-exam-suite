"""Train the network for printed digits on drawn fonts, blurred and squeezed the way phone photos do it. No pupil's paper is used.

Usage: python train_printed.py <fonts dir> <out.npz>      needs numpy, opencv, pillow
"""
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app.printed import SIDE, shape  # noqa: E402

rng = np.random.default_rng(5)
FONTS = ["arial", "arialbd", "ariali", "arialbi", "arial", "arialbd", "micross", "tahoma", "verdana", "calibri", "calibrib", "segoeui", "times", "timesbd"]
fonts = [ImageFont.truetype(f"{sys.argv[1]}/{f}.ttf", 120) for f in FONTS]


def sample(d: int):
    f = fonts[rng.integers(len(fonts))]
    im = Image.new("L", (200, 200), 255)
    ImageDraw.Draw(im).text((100, 100), str(d), fill=int(rng.integers(0, 90)), font=f, anchor="mm")
    a = np.array(im)
    turn, lean, sx, sy = rng.uniform(-0.12, 0.12), rng.uniform(-0.12, 0.12), rng.uniform(0.75, 1.35), rng.uniform(0.85, 1.15)
    m = np.array([[np.cos(turn) * sx, -np.sin(turn) + lean], [np.sin(turn), np.cos(turn) * sy]])
    c = np.array([100, 100])
    a = cv2.warpAffine(a, np.hstack([m, (c - m @ c)[:, None]]).astype(np.float32), (200, 200), flags=cv2.INTER_AREA, borderValue=255)
    px = rng.uniform(9, 40) / 88  # height of the digit in the photo, 88 here
    a = cv2.GaussianBlur(a, (0, 0), rng.uniform(0.25, 0.85) / px)
    small = cv2.resize(a, None, fx=px, fy=px, interpolation=cv2.INTER_AREA).astype(np.float32)
    small = (small + rng.normal(0, rng.uniform(0, 7), small.shape)).clip(0, 255).astype(np.uint8)
    small = cv2.imdecode(cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, int(rng.integers(45, 95))])[1], 0)
    k = rng.uniform(30, 58) / (88 * px)
    cell = cv2.resize(small, None, fx=k, fy=k, interpolation=cv2.INTER_CUBIC)
    hat = cv2.morphologyEx(cv2.GaussianBlur(cell, (3, 3), 0), cv2.MORPH_BLACKHAT, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (35, 35)))
    n, lab, st, _ = cv2.connectedComponentsWithStats((hat > rng.uniform(55, 95)).astype(np.uint8), connectivity=8)
    if n < 2:
        return None
    i = 1 + int(np.argmax(st[1:, 4]))
    x, y, w, h = st[i][:4]
    if h < 20:
        return None
    y0, y1, x0, x1 = max(0, y - 6), y + h + 6, max(0, x - 6), x + w + 6
    return shape(cell[y0:y1, x0:x1], (lab[y0:y1, x0:x1] == i).astype(np.uint8))


def batch(n):
    xs, ys = [], []
    while len(xs) < n:
        d = int(rng.integers(10))
        s = sample(d)
        if s is not None:
            xs.append(s.ravel())
            ys.append(d)
    return np.array(xs, np.float32), np.array(ys)


X, Y = batch(60000)
Xt, Yt = batch(6000)
sizes = [SIDE * SIDE, 96, 48, 10]
P = {}
for i in range(3):
    P[f"w{i+1}"] = (rng.normal(0, np.sqrt(2 / sizes[i]), (sizes[i], sizes[i + 1]))).astype(np.float32)
    P[f"b{i+1}"] = np.zeros(sizes[i + 1], np.float32)
M, V, t = {k: np.zeros_like(v) for k, v in P.items()}, {k: np.zeros_like(v) for k, v in P.items()}, 0


def forward(x):
    a1 = np.maximum(0, x @ P["w1"] + P["b1"])
    a2 = np.maximum(0, a1 @ P["w2"] + P["b2"])
    z = a2 @ P["w3"] + P["b3"]
    z = np.exp(z - z.max(1, keepdims=True))
    return a1, a2, z / z.sum(1, keepdims=True)


EPOCHS = 24
for e in range(EPOCHS):
    lr = 1.5e-3 * (1 - e / EPOCHS) + 5e-5
    order = rng.permutation(len(X))
    for s in range(0, len(X), 128):
        idx = order[s : s + 128]
        x, y = X[idx] * (rng.random((len(idx), X.shape[1])) > 0.05), Y[idx]
        a1, a2, p = forward(x)
        g = p.copy()
        g -= 0.05 / 10
        g[np.arange(len(y)), y] -= 0.95  # soft targets: honest confidence
        g /= len(y)
        G = {"w3": a2.T @ g, "b3": g.sum(0)}
        g2 = (g @ P["w3"].T) * (a2 > 0)
        G["w2"], G["b2"] = a1.T @ g2, g2.sum(0)
        g1 = (g2 @ P["w2"].T) * (a1 > 0)
        G["w1"], G["b1"] = x.T @ g1, g1.sum(0)
        t += 1
        for k in P:
            M[k] = 0.9 * M[k] + 0.1 * G[k]
            V[k] = 0.999 * V[k] + 0.001 * G[k] ** 2
            P[k] -= (lr * (M[k] / (1 - 0.9**t)) / (np.sqrt(V[k] / (1 - 0.999**t)) + 1e-8)).astype(np.float32)
    if e % 6 == 5:
        print(e + 1, "right on unseen drawings", round(float((forward(Xt)[2].argmax(1) == Yt).mean()), 4), flush=True)
np.savez_compressed(sys.argv[2], **{k: v.astype(np.float16) for k, v in P.items()})

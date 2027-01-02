"""Words on a page, printed and handwritten, and the student's details among them: name, centre, roll number.
Models: PP-OCRv6 small by PaddlePaddle, Apache License 2.0 (see models/NOTICE.md). They run here, no picture leaves this service."""
from __future__ import annotations

import re
import threading
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort

_DIR = Path(__file__).resolve().parent.parent / "models"
_lock = threading.Lock()
_made: dict = {}


def _model(name: str) -> ort.InferenceSession:
    """Loaded at the first details page, so a service that only reads answers stays small."""
    with _lock:
        if name not in _made:
            o = ort.SessionOptions()
            o.intra_op_num_threads = 4
            _made[name] = ort.InferenceSession(str(_DIR / name), o, providers=["CPUExecutionProvider"])
        return _made[name]


def _letters() -> tuple[list[str], np.ndarray]:
    """Latin letters, digits and signs only: where they are in the model's list of 18,000 characters."""
    if "letters" not in _made:
        chars = ["", *_model("text-read.onnx").get_modelmeta().custom_metadata_map["character"].split("\n")]
        keep = [0] + [i for i, c in enumerate(chars) if len(c) == 1 and 33 <= ord(c) < 127]
        space = _model("text-read.onnx").get_outputs()[0].shape[2] - 1
        _made["letters"] = ([chars[i] for i in keep] + [" "], np.array(keep + [space]))
    return _made["letters"]


def find(img: np.ndarray, longest: int = 1280) -> list[np.ndarray]:
    """The lines of writing as four corners each: top left, top right, bottom right, bottom left."""
    H, W = img.shape[:2]
    k = longest / max(H, W)
    w, h = max(32, round(W * k / 32) * 32), max(32, round(H * k / 32) * 32)
    x = cv2.resize(img, (w, h), interpolation=cv2.INTER_AREA if k < 1 else cv2.INTER_LINEAR).astype(np.float32) / 127.5 - 1
    heat = _model("text-find.onnx").run(None, {"x": x.transpose(2, 0, 1)[None]})[0][0, 0]
    mask = cv2.dilate((heat > 0.3).astype(np.uint8), np.ones((2, 2), np.uint8))
    out = []
    for c in cv2.findContours(mask, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)[0]:
        (cx, cy), (bw, bh), turn = cv2.minAreaRect(c)
        if min(bw, bh) < 3:
            continue
        inside = np.zeros_like(mask)
        cv2.drawContours(inside, [c], -1, 1, -1)
        if cv2.mean(heat, inside)[0] < 0.5:
            continue
        grow = 1.6 * bw * bh / (bw + bh)  # the model marks the middle of a line, not its full height
        p = cv2.boxPoints(((cx, cy), (bw + grow, bh + grow), turn)) * [W / w, H / h]
        p = p[np.argsort(p[:, 0])]
        left, right = p[:2][np.argsort(p[:2, 1])], p[2:][np.argsort(p[2:, 1])]
        out.append(np.array([left[0], right[0], right[1], left[1]], np.float32))
    return out


def read(img: np.ndarray, quad: np.ndarray) -> tuple[str, float]:
    """What one line says, and how sure the weakest character is."""
    w, h = np.linalg.norm(quad[1] - quad[0]), np.linalg.norm(quad[3] - quad[0])
    n = int(np.clip(round(48 * w / max(h, 1)), 24, 1600))
    dst = np.array([[0, 0], [n, 0], [n, 48], [0, 48]], np.float32)
    x = cv2.warpPerspective(img, cv2.getPerspectiveTransform(quad, dst), (n, 48), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE).astype(np.float32) / 127.5 - 1
    chars, at = _letters()
    p = _model("text-read.onnx").run(None, {"x": x.transpose(2, 0, 1)[None]})[0][0][:, at]
    best, sure = p.argmax(axis=1), p.max(axis=1)
    text, low, before = "", 1.0, 0
    for i, s in zip(best, sure):
        if i and i != before:
            text += chars[i]
            low = min(low, float(s)) if chars[i] != " " else low
        before = i
    return text.strip(), round(low if text else 0.0, 3)


LABELS = {  # the first that fits counts
    "centre": r"(?:name\s*of\s*(?:the\s*)?)?(?:cent(?:re|er)|school|branch|academy)\s*(?:name|code)?",
    "roll": r"(?:roll|reg(?:istration|n)?|admit)\.?\s*(?:no|number|num)?",
    "name": r"(?:name\s*of\s*(?:the\s*)?(?:candidate|student|participant|child)|(?:candidate|student|participant|child)(?:'?s)?\s*name|name)",
    "level": r"(?:level|group|category|class)",
    "shift": r"(?:shift|batch|slot)",
}


def _label(text: str) -> tuple[str, str] | None:
    """Which field a line starts with, and what follows on the same line."""
    for key, rx in LABELS.items():
        m = re.match(rf"^\W*{rx}\s*(?:[.:;\-_=]+|$)\s*(.*)$", text, re.I)
        if m:
            return key, m.group(1).strip(" .:_-")
    return None


def _details(img: np.ndarray) -> dict:
    lines = []
    for q in find(img):
        h = float(np.linalg.norm(q[3] - q[0]))
        if np.linalg.norm(q[1] - q[0]) < 0.7 * h:
            continue
        lines.append({"q": q, "h": h, "x": float(q[0][0]), "x1": float(q[1][0]), "c": q.mean(axis=0), "k": float((q[1][1] - q[0][1]) / max(1, q[1][0] - q[0][0]))})
    lines = sorted(lines, key=lambda l: -l["h"])[:70]
    for l in lines:
        l["text"], l["sure"] = read(img, l["q"])
    labels = []
    for l in lines:
        hit = _label(l["text"])
        if hit and hit[0] not in {k for k, _, _ in labels}:
            labels.append((hit[0], hit[1], l))
    marked = {id(l) for _, _, l in labels}
    got: dict[str, list] = {k: [] for k, _, _ in labels}
    for v in lines:  # handwriting stands a little above or below its label: it belongs to the nearest one on its left
        if id(v) in marked or not v["text"]:
            continue
        near = [(abs(v["c"][1] - (l["c"][1] + l["k"] * (v["c"][0] - l["c"][0]))), k) for k, _, l in labels if v["x"] > l["x1"] - 2 * l["h"]]
        for off, k in sorted(near)[:1]:
            tall = next(l["h"] for key, _, l in labels if key == k)
            if off < 1.9 * tall:
                got[k].append(v)
    out: dict = {"fields": {}, "labels": len(labels), "texts": [{"text": l["text"], "sure": l["sure"], "size": round(l["h"] / img.shape[0], 4)} for l in lines if l["text"]]}
    H, W = img.shape[:2]
    for k, same, l in labels:
        vs = sorted(got[k], key=lambda v: v["x"])
        value, sure = (same, l["sure"]) if same else ("", 0.0)
        if vs:
            value = " ".join([value, *(v["text"] for v in vs)]).strip()
            sure = min(v["sure"] for v in vs)
        value = re.sub(r"_{2,}|\.{3,}", "", value).strip()
        box = np.concatenate([v["q"] for v in vs] or [l["q"]])
        x0, y0, x1, y1 = box[:, 0].min(), box[:, 1].min(), box[:, 0].max(), box[:, 1].max()
        out["fields"][k] = {"text": value, "sure": sure, "place": {"x": round(float(x0 / W), 4), "y": round(float(y0 / H), 4), "w": round(float((x1 - x0) / W), 4), "h": round(float((y1 - y0) / H), 4)}}
    return out


def read_details(img: np.ndarray) -> tuple[np.ndarray, dict]:
    """The picture upright and the student's details on it. A page without such a form has no labels."""
    k = 2000 / max(img.shape[:2])
    if k < 1:
        img = cv2.resize(img, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
    quads = find(img, 960)
    tall = sum(1 for q in quads if abs(q[1][1] - q[0][1]) + abs(q[3][1] - q[0][1]) > 0 and np.ptp(q[:, 1]) > 1.3 * np.ptp(q[:, 0]))
    turns = [cv2.ROTATE_90_CLOCKWISE, cv2.ROTATE_90_COUNTERCLOCKWISE] if tall > 0.5 * max(1, len(quads)) else [None, cv2.ROTATE_180]
    best = None
    for turn in turns:
        view = img if turn is None else cv2.rotate(img, turn)
        d = _details(view)
        if best is None or d["labels"] > best[1]["labels"]:
            best = (view, d)
        if d["labels"] >= 2:
            break
    return best

"""Printed digits 0-9, for the sums on a paper. Its own small network: a model for handwriting takes a crisp 6 for an 8.
Plain numpy, the weights come from training/train_printed.py."""
from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np

_W = {k: v.astype(np.float32) for k, v in np.load(Path(__file__).resolve().parent.parent / "models" / "printed.npz").items()}
SIDE = 24


def shape(cell: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """One digit cut from the grey cell -> SIDE x SIDE, 20 high in natural proportions, ink bright. `mask` is its own ink."""
    near = cv2.dilate(mask, np.ones((5, 5), np.uint8))
    ink = np.where(near > 0, 255.0 - cell, 0).astype(np.float32)
    rest = 255.0 - cell[near == 0]
    ink = np.clip(ink - (np.median(rest) if rest.size else 0), 0, None)
    ink = np.where(near > 0, ink, 0)
    ys, xs = np.where(mask > 0)
    ink = ink[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1]
    ink /= max(1.0, float(np.percentile(ink, 92)))
    w = int(np.clip(round(ink.shape[1] * 20 / ink.shape[0]), 3, SIDE - 2))
    small = cv2.resize(ink.clip(0, 1), (w, 20), interpolation=cv2.INTER_AREA)
    out = np.zeros((SIDE, SIDE), np.float32)
    x = (SIDE - w) // 2
    out[2:22, x : x + w] = small
    return out


def classify(shapes: list[np.ndarray]) -> np.ndarray:  # (n, 10) probabilities
    x = np.stack(shapes).reshape(len(shapes), -1)
    for i in (1, 2):
        x = np.maximum(0, x @ _W[f"w{i}"] + _W[f"b{i}"])
    x = x @ _W["w3"] + _W["b3"]
    x = np.exp(x - x.max(axis=1, keepdims=True))
    return x / x.sum(axis=1, keepdims=True)

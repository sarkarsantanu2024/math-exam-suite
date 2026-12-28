"""Digit recognition. Only this module knows about the model, so it can be swapped."""
from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort

MODEL_PATH = Path(__file__).resolve().parent.parent / "models" / "digits.onnx"
REJECT = 10  # class index for "not a clean digit" (scribble, crossed out, overwritten)


def normalize_ink(ink: np.ndarray) -> np.ndarray:
    """Ink mask/greyscale (white ink on black) -> 28x28 float, MNIST convention:
    longest side 20px, centred by centre of mass."""
    ys, xs = np.where(ink > 40)
    if len(xs) == 0:
        return np.zeros((28, 28), np.float32)
    crop = ink[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1]
    h, w = crop.shape
    scale = 20.0 / max(h, w)
    nw, nh = max(1, round(w * scale)), max(1, round(h * scale))
    small = cv2.resize(crop, (nw, nh), interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_LINEAR)
    m = cv2.moments(small.astype(np.float32))
    cx = m["m10"] / m["m00"] if m["m00"] else nw / 2
    cy = m["m01"] / m["m00"] if m["m00"] else nh / 2
    out = np.zeros((28, 28), np.float32)
    x0 = int(np.clip(round(14 - cx), 0, 28 - nw))
    y0 = int(np.clip(round(14 - cy), 0, 28 - nh))
    out[y0 : y0 + nh, x0 : x0 + nw] = small
    peak = out.max()
    return out / peak if peak > 0 else out


class DigitProvider:
    """Interface every recognition provider implements."""

    version = "none"

    def classify(self, glyphs: list[np.ndarray]) -> np.ndarray:  # (n, 11) probabilities
        raise NotImplementedError


class CnnDigitProvider(DigitProvider):
    """Runs on ONNX Runtime, not cv2.dnn: OpenCV 5's network engine corrupts state between calls."""

    version = "digits-cnn-v1"

    def __init__(self, path: Path = MODEL_PATH):
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 2
        self.session = ort.InferenceSession(str(path), opts, providers=["CPUExecutionProvider"])  # run() is thread-safe

    def classify(self, glyphs: list[np.ndarray]) -> np.ndarray:
        if not glyphs:
            return np.zeros((0, 11), np.float32)
        return np.concatenate([self.session.run(None, {"x": normalize_ink(g)[None, None].astype(np.float32)})[0] for g in glyphs])

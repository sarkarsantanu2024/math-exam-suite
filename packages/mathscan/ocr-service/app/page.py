"""Find the sheet in a photo or scan: four ArUco corner markers -> flat page, then the QR code."""
from __future__ import annotations

import cv2
import numpy as np
import zxingcpp

# Rectangle between marker centres, in pixels. Regions from the layout are fractions of this rectangle.
WIDTH, HEIGHT, PAD = 1500, 2180, 70
CORNERS = np.array([[0, 0], [WIDTH, 0], [WIDTH, HEIGHT], [0, HEIGHT]], np.float32) + PAD

_params = cv2.aruco.DetectorParameters()
_params.cornerRefinementMethod = cv2.aruco.CORNER_REFINE_SUBPIX
_detector = cv2.aruco.ArucoDetector(cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50), _params)


class PageError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code, self.message = code, message


def decode_image(data: bytes) -> np.ndarray:
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)  # honours EXIF rotation
    if img is None:
        raise PageError("bad_image", "The file is not a readable image.")
    longest = max(img.shape[:2])
    if longest > 4200:
        img = cv2.resize(img, None, fx=4200 / longest, fy=4200 / longest, interpolation=cv2.INTER_AREA)
    return img


def _markers(gray: np.ndarray) -> dict[int, np.ndarray]:
    found: dict[int, np.ndarray] = {}
    clahe = cv2.createCLAHE(2.0, (8, 8))
    for candidate in (gray, clahe.apply(gray), cv2.GaussianBlur(gray, (5, 5), 0)):
        corners, ids, _ = _detector.detectMarkers(candidate)
        if ids is not None:
            for c, i in zip(corners, ids.flatten()):
                if 0 <= int(i) <= 3:
                    found.setdefault(int(i), c[0])
        if len(found) == 4:
            break
    return found


def flatten(img: np.ndarray) -> np.ndarray:
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    found = _markers(gray)
    if len(found) < 4:
        raise PageError("corners_missing", f"Only {len(found)} of 4 corner markers are visible. Capture the whole sheet, flat and in focus.")

    def centre(q):  # intersection of diagonals: exact under perspective, unlike the mean
        (x1, y1), (x3, y3), (x2, y2), (x4, y4) = q[0], q[2], q[1], q[3]
        d = (x1 - x3) * (y2 - y4) - (y1 - y3) * (x2 - x4)
        a, b = x1 * y3 - y1 * x3, x2 * y4 - y2 * x4
        return [(a * (x2 - x4) - (x1 - x3) * b) / d, (a * (y2 - y4) - (y1 - y3) * b) / d]

    src = np.array([centre(found[i].astype(np.float64)) for i in range(4)], np.float32)
    if not cv2.isContourConvex(src.astype(np.int32)):
        raise PageError("corners_invalid", "Corner markers are not in a valid position. Scan one sheet at a time.")
    if min(np.linalg.norm(src[1] - src[0]), np.linalg.norm(src[2] - src[3])) < 500:
        raise PageError("too_small", "The sheet is too small in the picture. Move closer.")
    matrix = cv2.getPerspectiveTransform(src, CORNERS)
    return cv2.warpPerspective(img, matrix, (WIDTH + 2 * PAD, HEIGHT + 2 * PAD), flags=cv2.INTER_AREA, borderValue=(255, 255, 255))


def read_qr(flat: np.ndarray, original: np.ndarray) -> str | None:
    for img in (flat, original):
        for scale in (1.0, 1.6):
            view = cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC) if scale != 1 else img
            for r in zxingcpp.read_barcodes(cv2.cvtColor(view, cv2.COLOR_BGR2GRAY), formats=zxingcpp.BarcodeFormat.QRCode):
                if r.text.startswith("MS1:"):
                    return r.text
    return None


def sharpness(flat: np.ndarray) -> float:
    return float(cv2.Laplacian(cv2.cvtColor(flat, cv2.COLOR_BGR2GRAY), cv2.CV_64F).var())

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


# Where the marks and the QR code are printed, in flat pixels (points in layout.ts and pdf.ts: MARK 26, QR 74 at y 26, 14 left of the mark).
_KX, _KY = WIDTH / (595.28 - 74), HEIGHT / (841.89 - 74)
_HALF = np.array([[-13 * _KX, -13 * _KY], [13 * _KX, -13 * _KY], [13 * _KX, 13 * _KY], [-13 * _KX, 13 * _KY]], np.float32)
_QX, _QY = 595.28 - 24 - 26 - 14 - 74 - 37, 26 - 37
QR_BOX = np.array([[_QX * _KX, _QY * _KY], [(_QX + 74) * _KX, _QY * _KY], [(_QX + 74) * _KX, (_QY + 74) * _KY], [_QX * _KX, (_QY + 74) * _KY]], np.float32) + PAD


def _qr_corners(img: np.ndarray) -> np.ndarray | None:
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    for r in zxingcpp.read_barcodes(gray, formats=zxingcpp.BarcodeFormat.QRCode):
        if r.text.startswith("MS1:"):
            p = r.position
            return np.array([[c.x, c.y] for c in (p.top_left, p.top_right, p.bottom_right, p.bottom_left)], np.float32)
    return None


def flatten(img: np.ndarray) -> tuple[np.ndarray, int]:
    """The flat page and how many corner marks were seen. Two or three are enough (staple, torn or stitched edge):
    every mark gives four points. What lies outside the picture is black, so it can never pass for an empty box."""
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    found = _markers(gray)
    if not found:
        raise PageError("corners_missing", "No corner marks found. Only answer sheets printed from this portal can be scanned. If this is one, keep the whole sheet in the picture, flat and in focus.")
    if len(found) < 2:
        raise PageError("corners_missing", f"Only {len(found)} of 4 corner marks can be seen. At least two are needed. Capture the whole sheet, flat and in focus.")

    def centre(q):  # intersection of diagonals: exact under perspective, unlike the mean
        (x1, y1), (x3, y3), (x2, y2), (x4, y4) = q[0], q[2], q[1], q[3]
        d = (x1 - x3) * (y2 - y4) - (y1 - y3) * (x2 - x4)
        a, b = x1 * y3 - y1 * x3, x2 * y4 - y2 * x4
        return [(a * (x2 - x4) - (x1 - x3) * b) / d, (a * (y2 - y4) - (y1 - y3) * b) / d]

    if len(found) == 4:
        matrix = cv2.getPerspectiveTransform(np.array([centre(found[i].astype(np.float64)) for i in range(4)], np.float32), CORNERS)
    else:
        src = [found[i] for i in found]
        dst = [CORNERS[i] + _HALF for i in found]
        qr = _qr_corners(img)
        if qr is not None:
            src.append(qr)
            dst.append(QR_BOX)
        elif len(found) == 2:
            raise PageError("corners_missing", "Only 2 of 4 corner marks can be seen and the QR code is not clear. Capture the whole sheet, flat and in focus.")
        matrix, _ = cv2.findHomography(np.concatenate(src), np.concatenate(dst), 0)
        if matrix is None:
            raise PageError("corners_invalid", "Corner marks are not in a valid position. Scan one sheet at a time.")
    try:
        page = cv2.perspectiveTransform(CORNERS[None], np.linalg.inv(matrix))[0]
    except np.linalg.LinAlgError:
        raise PageError("corners_invalid", "Corner marks are not in a valid position. Scan one sheet at a time.")
    if not np.isfinite(page).all() or np.abs(page).max() > 20000 or not cv2.isContourConvex(page.astype(np.int32)):
        raise PageError("corners_invalid", "Corner marks are not in a valid position. Scan one sheet at a time.")
    if min(np.linalg.norm(page[1] - page[0]), np.linalg.norm(page[2] - page[3])) < 500:
        raise PageError("too_small", "The sheet is too small in the picture. Move closer.")
    fill = (255, 255, 255) if len(found) == 4 else (0, 0, 0)
    return cv2.warpPerspective(img, matrix, (WIDTH + 2 * PAD, HEIGHT + 2 * PAD), flags=cv2.INTER_AREA, borderValue=fill), len(found)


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

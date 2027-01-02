"""MathScan OCR service. Stateless: images in, readings out. It stores nothing and knows no tenant."""
from __future__ import annotations

import base64
import hmac
import json
import logging
import os
import time

import cv2
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import JSONResponse

from .answers import read_answers
from .digits import CnnDigitProvider
from .page import PageError, decode_image, flatten, read_qr, sharpness
from .paper import read_paper
from .text import read_details

TOKEN = os.environ.get("OCR_TOKEN", "")
MAX_BYTES = 25 * 1024 * 1024
log = logging.getLogger("mathscan.ocr")
app = FastAPI(title="MathScan OCR", docs_url=None, redoc_url=None)
provider = CnnDigitProvider()


def auth(authorization: str = Header("")):
    if not TOKEN or not hmac.compare_digest(authorization, f"Bearer {TOKEN}"):
        raise HTTPException(401, "bad token")


@app.exception_handler(PageError)
def page_error(_, e: PageError):
    return JSONResponse({"error": {"code": e.code, "message": e.message}}, 422)


def b64jpeg(img, quality=85) -> str:
    return base64.b64encode(cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, quality])[1]).decode()


def small(img) -> str:
    """A little picture of the page for lists."""
    k = 260 / max(img.shape[:2])
    return b64jpeg(cv2.resize(img, None, fx=k, fy=k, interpolation=cv2.INTER_AREA), 78)


@app.get("/health")
def health():
    return {"ok": True, "model_version": provider.version, "token_set": bool(TOKEN)}


@app.post("/v1/locate", dependencies=[Depends(auth)])
def locate(file: UploadFile = File(...)):
    """Photo -> flat page image + QR text (null when the QR cannot be read)."""
    t = time.perf_counter()
    img = decode_image(file.file.read(MAX_BYTES))
    flat, corners = flatten(img)
    qr = read_qr(flat, img)
    log.info("locate qr=%s ms=%.0f", bool(qr), (time.perf_counter() - t) * 1000)
    return {"qr": qr, "corners": corners, "sharpness": round(sharpness(flat), 1), "image": b64jpeg(flat, 90), "small": small(flat)}


@app.post("/v1/read", dependencies=[Depends(auth)])
def read(file: UploadFile = File(...), regions: str = Form(...), corners: int = Form(4)):
    """Flat page + answer regions -> one reading per region."""
    flat = decode_image(file.file.read(MAX_BYTES))
    return {"model_version": provider.version, "answers": read_answers(flat, json.loads(regions), provider, corners)}


@app.post("/v1/paper", dependencies=[Depends(auth)])
def paper(file: UploadFile = File(...)):
    """A printed paper without codes or marks -> the picture upright, and its tables with sums and answers."""
    t = time.perf_counter()
    img, tables = read_paper(decode_image(file.file.read(MAX_BYTES)), provider)
    log.info("paper tables=%d ms=%.0f", len(tables), (time.perf_counter() - t) * 1000)
    return {"model_version": provider.version, "width": img.shape[1], "height": img.shape[0], "tables": tables, "image": b64jpeg(img, 85), "small": small(img)}


@app.post("/v1/details", dependencies=[Depends(auth)])
def details(file: UploadFile = File(...)):
    """The page with the student's name, centre and roll number -> what is written there. labels: how many of those fields were found."""
    t = time.perf_counter()
    img, out = read_details(decode_image(file.file.read(MAX_BYTES)))
    log.info("details labels=%d ms=%.0f", out["labels"], (time.perf_counter() - t) * 1000)
    return {**out, "image": b64jpeg(img, 85), "small": small(img)}

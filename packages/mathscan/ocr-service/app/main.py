"""MathScan OCR service. Stateless: images in, readings out. It stores nothing and knows no tenant."""
from __future__ import annotations

import base64
import hmac
import json
import logging
import os
import time

import cv2
import pypdfium2 as pdfium
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import JSONResponse

from .answers import read_answers
from .digits import CnnDigitProvider
from .page import PageError, decode_image, flatten, read_qr, sharpness
from .paper import read_paper

TOKEN = os.environ.get("OCR_TOKEN", "")
MAX_BYTES, MAX_PDF_PAGES = 25 * 1024 * 1024, 200
log = logging.getLogger("mathscan.ocr")
app = FastAPI(title="MathScan OCR", docs_url=None, redoc_url=None)
provider = CnnDigitProvider()


def auth(authorization: str = Header("")):
    if not TOKEN or not hmac.compare_digest(authorization, f"Bearer {TOKEN}"):
        raise HTTPException(401, "bad token")


@app.exception_handler(PageError)
def page_error(_, e: PageError):
    return JSONResponse({"error": {"code": e.code, "message": e.message}}, 422)


async def body(file: UploadFile) -> bytes:
    data = await file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise PageError("too_large", "The file is larger than 25 MB.")
    return data


def b64jpeg(img, quality=85) -> str:
    return base64.b64encode(cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, quality])[1]).decode()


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
    return {"qr": qr, "corners": corners, "sharpness": round(sharpness(flat), 1), "image": b64jpeg(flat, 90)}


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
    return {"model_version": provider.version, "width": img.shape[1], "height": img.shape[0], "tables": tables, "image": b64jpeg(img, 85)}


@app.post("/v1/split", dependencies=[Depends(auth)])
async def split(file: UploadFile = File(...), page: int = Form(0)):
    """One page of a PDF from an office scanner as JPEG. The caller loops over pages."""
    try:
        pdf = pdfium.PdfDocument(await body(file))
    except pdfium.PdfiumError:
        raise PageError("bad_pdf", "The PDF cannot be opened.")
    if len(pdf) > MAX_PDF_PAGES:
        raise PageError("too_many_pages", f"Upload at most {MAX_PDF_PAGES} pages in one PDF.")
    if not 0 <= page < len(pdf):
        raise PageError("bad_page", "No such page.")
    img = pdf[page].render(scale=200 / 72).to_numpy()[:, :, :3]
    return {"pages": len(pdf), "image": b64jpeg(img, 90)}

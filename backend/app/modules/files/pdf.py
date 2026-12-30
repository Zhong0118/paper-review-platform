"""Bounded PDF checks; uncertain text extraction always requires manual review."""
from hashlib import sha256
from io import BytesIO
from itertools import chain
from math import isfinite
from pathlib import Path
import re
import unicodedata
from typing import TypedDict
from xml.etree import ElementTree

from pypdf import PdfReader
from pypdf.generic import TextStringObject

from app.core.config import get_settings
from app.core.exceptions import AppError


def check_size(size: int) -> None:
    if size > get_settings().max_upload_bytes:
        raise AppError("FILE_TOO_LARGE", 413, "文件超过上传大小限制")


class PdfPage(TypedDict):
    page_number: int
    text: str
    uncertain: bool
    paper_mm: tuple[float, float] | None


class PdfInspection(TypedDict):
    pages: list[PdfPage]
    metadata: str
    uncertain: bool


def _paper_mm(page) -> tuple[float, float] | None:
    # The crop box is a viewing window. Paper uses the physical media box in user units.
    try:
        scale = float(page.user_unit) * 25.4 / 72
        width = float(page.mediabox.width) * scale
        height = float(page.mediabox.height) * scale
        if scale > 0 and all(isfinite(d) and d > 0 for d in (width, height)):
            return width, height
    except Exception:
        # Unreadable geometry alone must not suppress the existing identity checks.
        pass
    return None


def _checked_text(value: str) -> tuple[str, bool]:
    # Both excerpts and term checks pass through PostgreSQL JSONB.
    text = re.sub(r"[\x00\ud800-\udfff]", "\ufffd", value)
    uncertain = "\ufffd" in text or any(
        unicodedata.category(c) in ("Co", "Cn") or (unicodedata.category(c) == "Cc" and c not in "\n\r\t")
        for c in text
    )
    return text, uncertain


def _metadata(reader: PdfReader) -> tuple[str, bool]:
    """Inspect visible bookmark titles and XMP without recursively resolving destinations."""
    fields = [str(value) for value in (reader.metadata or {}).values()]
    uncertain = False
    remaining = 2 * 1024 * 1024
    outlines = reader.root_object.get("/Outlines")
    if outlines is not None:
        seen = set()
        try:
            tree = outlines.get_object()
            pending = [tree["/First"]] if "/First" in tree else []
            if not pending and tree.get("/Count"):
                uncertain = True
            while pending:
                node = pending.pop()
                if id(node) in seen or len(seen) >= 4096:
                    uncertain = True
                    break
                seen.add(id(node))
                title = node["/Title"]
                if not isinstance(title, TextStringObject) or "\ufffd" in title:
                    uncertain = True
                else:
                    remaining -= len(title.encode("utf-8"))
                    if remaining < 0:
                        uncertain = True
                        break
                    fields.append(title)
                pending.extend(node[key] for key in ("/Next", "/First") if key in node)
        except Exception:
            uncertain = True

    # The budget covers the whole file, not each page independently.
    for owner in chain((reader.root_object,), reader.pages):
        xmp = owner.get("/Metadata")
        if xmp is None:
            continue
        try:
            raw = xmp.get_object().get_data()
            remaining -= len(raw)
            if remaining < 0:
                uncertain = True
                break
            if b"<!DOCTYPE" in raw.replace(b"\x00", b"").upper():
                raise ValueError("unsupported metadata")
            root = ElementTree.fromstring(raw)
            fields.extend(root.itertext())
            fields.extend(value for element in root.iter() for value in element.attrib.values())
        except Exception:
            uncertain = True
    # Normalization strips whitespace. Keep unrelated titles and XMP fields separate.
    metadata, damaged = _checked_text(" | ".join(fields))
    return metadata, uncertain or damaged


def extract_pdf_pages(data: bytes) -> PdfInspection:
    check_size(len(data))
    try:
        reader = PdfReader(BytesIO(data), strict=True)
        if reader.is_encrypted or not 0 < len(reader.pages) <= 1000:
            raise ValueError("encrypted or invalid page count")
        metadata, uncertain = _metadata(reader)
        uncertain = uncertain or bool(reader.root_object.get("/AcroForm"))
        pages = []
        count = 0
        for number, page in enumerate(reader.pages, 1):
            page_uncertain = False
            content = page.get_contents()
            if content is not None and len(content.get_data()) > 2 * 1024 * 1024:
                raise ValueError("page content too large")
            if content is not None and any(op == b"INLINE IMAGE" for _, op in content.operations):
                page_uncertain = True
            try:
                text = page.extract_text() or ""
            except Exception:
                text = ""
                page_uncertain = True
            resources = page.get("/Resources", {})
            if resources:
                resources = resources.get_object()
            text, unknown_glyphs = _checked_text(text)
            if (not text.strip() or unknown_glyphs
                    or resources.get("/XObject") or page.get("/Annots")):
                page_uncertain = True
            uncertain = uncertain or page_uncertain
            count += len(text)
            if count > 2_000_000:
                raise ValueError("extracted text too large")
            pages.append({"page_number": number, "text": text, "uncertain": page_uncertain, "paper_mm": _paper_mm(page)})
        return {"pages": pages, "metadata": metadata, "uncertain": uncertain}
    except AppError:
        raise
    except Exception as exc:
        raise AppError("VALIDATION_FAILED", 422, "PDF 损坏、加密或超出解析限制，请重新上传") from exc


def inspect_pdf(data: bytes) -> tuple[str, str, bool]:
    result = extract_pdf_pages(data)
    return "\n".join(page["text"] for page in result["pages"]), result["metadata"], result["uncertain"]


def validated_bytes(obj, *, parse_pdf=True) -> bytes:
    path = Path(obj.storage_key)
    try:
        check_size(path.stat().st_size)
        with path.open("rb") as stream:
            data = stream.read(get_settings().max_upload_bytes + 1)
    except OSError as exc:
        raise AppError("FILE_NOT_READY", 409, "文件尚未上传完成") from exc
    check_size(len(data))
    if not data or len(data) != obj.size_bytes or sha256(data).hexdigest() != obj.sha256:
        raise AppError("FILE_NOT_READY", 409, "文件内容不一致，请重新上传")
    if obj.purpose in ("original", "anonymous") or obj.content_type == "application/pdf":
        if obj.content_type != "application/pdf":
            raise AppError("VALIDATION_FAILED", 422, "论文必须为 PDF")
        if parse_pdf:
            inspect_pdf(data)
    return data

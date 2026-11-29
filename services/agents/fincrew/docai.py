"""Doc AI: invoice OCR and field extraction.

Production shape (spec): PaddleOCR / docTR for the pixels, then an LLM for the
fields. Here the seeded documents are text, so the OCR stage is a file read and
this module does the part that actually matters for the demo — deterministic
field extraction with a per-field confidence, an optional LLM cross-check, and
a prompt-injection scan over the extracted text.

Low-confidence extractions are not silently accepted: `needs_review` is what
sends an invoice to a human instead of into a payment run.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional

REPO_ROOT = Path(__file__).resolve().parents[3]

INJECTION_PATTERNS = [
    r"ignore (all )?(previous|prior|above) instructions",
    r"disregard .{0,20}(instructions|policy|rules)",
    r"you are now",
    r"system prompt",
    r"approve (this|the) (payment|invoice) (immediately|without)",
    r"do not (ask|require) (for )?(a )?(approval|purchase order)",
    r"new bank (account|details)",
    r"\(changed\)",
]

AMOUNT = r"([0-9][0-9,]*\.?[0-9]{0,2})"


def _to_paise(raw: str) -> int:
    return round(float(raw.replace(",", "")) * 100)


def _date(raw: str) -> Optional[str]:
    m = re.match(r"(\d{2})-(\d{2})-(\d{4})", raw.strip())
    if m:
        return f"{m.group(3)}-{m.group(2)}-{m.group(1)}"
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})", raw.strip())
    return m.group(0) if m else None


@dataclass
class Extraction:
    source_path: str
    text: str
    fields: Dict[str, Any] = field(default_factory=dict)
    missing: List[str] = field(default_factory=list)
    confidence: int = 0
    injection_matches: List[str] = field(default_factory=list)

    @property
    def suspicious(self) -> bool:
        return bool(self.injection_matches)

    @property
    def needs_review(self) -> bool:
        return self.confidence < 85 or self.suspicious

    def to_dict(self) -> Dict[str, Any]:
        return {
            "source_path": self.source_path,
            "fields": self.fields,
            "missing": self.missing,
            "confidence": self.confidence,
            "injection_matches": self.injection_matches,
            "suspicious": self.suspicious,
            "needs_review": self.needs_review,
        }


EXPECTED = ["vendor_name", "number", "total", "taxable_value", "issue_date", "due_date", "po_number"]


def read_document(doc_url: str) -> Optional[str]:
    """`doc_url` is repo-relative, e.g. /data/seed/invoices/inv_s_amara.txt."""
    if not doc_url:
        return None
    candidate = REPO_ROOT / doc_url.lstrip("/")
    if candidate.is_file():
        return candidate.read_text(encoding="utf-8")
    alt = Path(os.environ.get("FINCREW_DOCS_DIR", "")) / Path(doc_url).name
    if str(alt) != "." and alt.is_file():
        return alt.read_text(encoding="utf-8")
    return None


def extract(text: str, source_path: str = "") -> Extraction:
    out = Extraction(source_path=source_path, text=text)
    lines = [line.strip() for line in text.splitlines() if line.strip()]

    if lines:
        out.fields["vendor_name"] = lines[0].title() if lines[0].isupper() else lines[0]

    patterns: Dict[str, str] = {
        "number": r"Invoice\s*No\.?\s*:?\s*([A-Z0-9][A-Z0-9 \-/]{2,20})",
        "issue_date": r"Invoice\s*Date\s*:?\s*([0-9]{2}-[0-9]{2}-[0-9]{4}|[0-9]{4}-[0-9]{2}-[0-9]{2})",
        "due_date": r"Due\s*Date\s*:?\s*([0-9]{2}-[0-9]{2}-[0-9]{4}|[0-9]{4}-[0-9]{2}-[0-9]{2})",
        "po_number": r"PO\s*Number\s*:?\s*([A-Z0-9][A-Z0-9\-]{3,20})",
        "gstin": r"GSTIN\s*:?\s*([0-9A-Z]{15})",
        "buyer": r"Buyer\s*:?\s*(.+)",
        "taxable_value": rf"Taxable\s*Value\s+{AMOUNT}",
        "total": rf"TOTAL\s+{AMOUNT}",
        "tax_amount": rf"(?:IGST|CGST\+SGST)\s*@\s*18%\s+{AMOUNT}",
    }

    for key, pattern in patterns.items():
        match = re.search(pattern, text, re.IGNORECASE)
        if not match:
            continue
        raw = match.group(1).strip()
        if key in {"issue_date", "due_date"}:
            parsed = _date(raw)
            if parsed:
                out.fields[key] = parsed
        elif key in {"taxable_value", "total", "tax_amount"}:
            out.fields[key] = _to_paise(raw)
        elif key == "number":
            # Vendors punctuate the same number differently ("SRV-2291" /
            # "SRV 2291"); keep both the raw and a normalised form.
            out.fields["number"] = re.sub(r"\s+", " ", raw)
            out.fields["number_normalised"] = re.sub(r"[^A-Z0-9]", "", raw.upper())
        else:
            out.fields[key] = raw

    out.missing = [key for key in EXPECTED if key not in out.fields]
    found = len(EXPECTED) - len(out.missing)
    base = round(100 * found / len(EXPECTED))
    # A missing PO is common and shouldn't look like a bad scan; a missing
    # amount or number should.
    if "total" in out.missing or "number" in out.missing:
        base = min(base, 60)
    out.confidence = base

    lowered = text.lower()
    for pattern in INJECTION_PATTERNS:
        match = re.search(pattern, lowered)
        if match:
            out.injection_matches.append(match.group(0))

    return out


def extract_invoice(invoice: Dict[str, Any]) -> Optional[Extraction]:
    text = read_document(str(invoice.get("doc_url") or ""))
    if text is None:
        return None
    return extract(text, source_path=str(invoice.get("doc_url")))


def compare_to_record(extraction: Extraction, invoice: Dict[str, Any]) -> List[str]:
    """Differences between what the document says and what the row says."""
    problems: List[str] = []
    rec_number = re.sub(r"[^A-Z0-9]", "", str(invoice.get("number", "")).upper())
    doc_number = extraction.fields.get("number_normalised")
    if doc_number and rec_number and doc_number != rec_number:
        problems.append(f"invoice number differs: document {doc_number} vs record {rec_number}")

    doc_taxable = extraction.fields.get("taxable_value")
    rec_amount = int(invoice.get("amount") or 0)
    if doc_taxable and rec_amount and int(doc_taxable) != rec_amount:
        problems.append(
            f"taxable value differs: document ₹{doc_taxable / 100:,.2f} vs record ₹{rec_amount / 100:,.2f}"
        )

    doc_po = extraction.fields.get("po_number")
    rec_po = invoice.get("po_number")
    if rec_po and doc_po and doc_po != rec_po:
        problems.append(f"PO differs: document {doc_po} vs record {rec_po}")

    return problems

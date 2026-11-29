"""Generate a professional test PDF for the knowledge-base upload.

    python scripts/make_test_pdf.py

Produces data/seed/documents/steelcraft-supply-agreement.pdf — a realistic
vendor supply agreement for Steelcraft Laminations, one of Rishi Motors'
existing suppliers.

Why this document: every commercial term in it is deliberately *not* already in
the seeded data, and each is distinctive (45-day terms, 1.75% early settlement
within 12 days, a July price review). So after uploading it you can ask Ask
Finance about those terms, and an answer that quotes them can only have come
from retrieval over this file.
"""

from __future__ import annotations

import os

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_JUSTIFY
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (
    HRFlowable,
    KeepTogether,
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "data", "seed", "documents")
OUT_PATH = os.path.join(OUT_DIR, "steelcraft-supply-agreement.pdf")

AGREEMENT_NO = "SCL-MTR-2027-014"
INK = colors.HexColor("#101828")
MUTED = colors.HexColor("#475467")
LINE = colors.HexColor("#d0d5dd")
BRAND = colors.HexColor("#1d4ed8")
SUBTLE = colors.HexColor("#f2f4f7")


def styles():
    sheet = getSampleStyleSheet()
    return {
        "company": ParagraphStyle(
            "company", parent=sheet["Normal"], fontName="Helvetica-Bold",
            fontSize=15, leading=18, textColor=INK, spaceAfter=1,
        ),
        "companyMeta": ParagraphStyle(
            "companyMeta", parent=sheet["Normal"], fontName="Helvetica",
            fontSize=8, leading=11, textColor=MUTED,
        ),
        "docTitle": ParagraphStyle(
            "docTitle", parent=sheet["Normal"], fontName="Helvetica-Bold",
            fontSize=13, leading=16, textColor=BRAND, alignment=TA_CENTER,
            spaceBefore=4, spaceAfter=2,
        ),
        "docSub": ParagraphStyle(
            "docSub", parent=sheet["Normal"], fontName="Helvetica",
            fontSize=8.5, leading=11, textColor=MUTED, alignment=TA_CENTER,
        ),
        "h2": ParagraphStyle(
            "h2", parent=sheet["Normal"], fontName="Helvetica-Bold",
            fontSize=10, leading=13, textColor=INK, spaceBefore=11, spaceAfter=4,
        ),
        "body": ParagraphStyle(
            "body", parent=sheet["Normal"], fontName="Helvetica", fontSize=9,
            leading=13.5, textColor=INK, alignment=TA_JUSTIFY, spaceAfter=5,
        ),
        "cell": ParagraphStyle(
            "cell", parent=sheet["Normal"], fontName="Helvetica", fontSize=8.5,
            leading=11.5, textColor=INK,
        ),
        "cellHead": ParagraphStyle(
            "cellHead", parent=sheet["Normal"], fontName="Helvetica-Bold",
            fontSize=7.5, leading=10, textColor=MUTED,
        ),
        "sign": ParagraphStyle(
            "sign", parent=sheet["Normal"], fontName="Helvetica", fontSize=8.5,
            leading=14, textColor=INK,
        ),
    }


def letterhead(st) -> list:
    header = Table(
        [[
            Paragraph("STEELCRAFT LAMINATIONS", st["company"]),
            Paragraph(
                "Plot 18, Peenya Industrial Estate<br/>Bengaluru 560058, Karnataka<br/>"
                "GSTIN 29AADFS9988K1ZB &nbsp;·&nbsp; PAN AADFS9988K",
                st["companyMeta"],
            ),
        ]],
        colWidths=[95 * mm, 75 * mm],
    )
    header.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("ALIGN", (1, 0), (1, 0), "RIGHT"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
    ]))
    return [
        header,
        Spacer(1, 5),
        HRFlowable(width="100%", thickness=1.1, color=BRAND, spaceAfter=10),
        Paragraph("SUPPLY AGREEMENT — STATOR AND ROTOR LAMINATIONS", st["docTitle"]),
        Paragraph(
            f"Agreement {AGREEMENT_NO} &nbsp;·&nbsp; Financial year 2027 "
            "&nbsp;·&nbsp; Supersedes SCL-MTR-2026-009",
            st["docSub"],
        ),
        Spacer(1, 10),
    ]


def info_table(st) -> Table:
    rows = [
        [Paragraph("SUPPLIER", st["cellHead"]), Paragraph("BUYER", st["cellHead"])],
        [
            Paragraph(
                "Steelcraft Laminations<br/>Bengaluru 560058<br/>"
                "Contact: R. Narayanan, Commercial Head",
                st["cell"],
            ),
            Paragraph(
                "Rishi Motors Pvt Ltd<br/>Bengaluru 560099<br/>"
                "GSTIN 29AABCR1234M1Z5<br/>Contact: Accounts Payable",
                st["cell"],
            ),
        ],
        [Paragraph("EFFECTIVE FROM", st["cellHead"]), Paragraph("EXPIRES", st["cellHead"])],
        [
            Paragraph("1 April 2026", st["cell"]),
            Paragraph("31 March 2027, renewable by written notice", st["cell"]),
        ],
    ]
    table = Table(rows, colWidths=[85 * mm, 85 * mm])
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), SUBTLE),
        ("BACKGROUND", (0, 2), (-1, 2), SUBTLE),
        ("GRID", (0, 0), (-1, -1), 0.5, LINE),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("LEFTPADDING", (0, 0), (-1, -1), 7),
    ]))
    return table


def clause(st, number: str, heading: str, text: str) -> KeepTogether:
    return KeepTogether([
        Paragraph(f"{number}&nbsp;&nbsp;{heading}", st["h2"]),
        Paragraph(text, st["body"]),
    ])


def pricing_table(st) -> Table:
    header = ["Item", "Specification", "Unit", "Rate (INR)", "Volume tier"]
    rows = [
        ["Stator laminations", "0.35 mm CRNGO, laser cut", "per piece", "62.00", "up to 10,000 / month"],
        ["Stator laminations", "0.35 mm CRNGO, laser cut", "per piece", "58.00", "above 10,000 / month"],
        ["Rotor stack machining", "Balanced, 48-slot", "per stack", "200.00", "all volumes"],
        ["Bonded rotor assembly", "Adhesive bonded, tested", "per unit", "415.00", "above 2,500 / month"],
        ["Tooling amortisation", "One-time, per die set", "per die", "48,500.00", "not applicable"],
    ]
    data = [[Paragraph(cell, st["cellHead"]) for cell in header]]
    for row in rows:
        data.append([Paragraph(cell, st["cell"]) for cell in row])

    table = Table(data, colWidths=[38 * mm, 48 * mm, 22 * mm, 26 * mm, 36 * mm], repeatRows=1)
    style = [
        ("BACKGROUND", (0, 0), (-1, 0), SUBTLE),
        ("LINEBELOW", (0, 0), (-1, 0), 0.8, LINE),
        ("GRID", (0, 0), (-1, -1), 0.4, LINE),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("ALIGN", (3, 1), (3, -1), "RIGHT"),
        ("TOPPADDING", (0, 0), (-1, -1), 4.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4.5),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
    ]
    for index in range(1, len(data)):
        if index % 2 == 0:
            style.append(("BACKGROUND", (0, index), (-1, index), colors.HexColor("#fafbfc")))
    table.setStyle(TableStyle(style))
    return table


def sla_table(st) -> Table:
    header = ["Service level", "Commitment", "Remedy if missed"]
    rows = [
        ["On-time delivery", "96% of lines per quarter", "0.5% of line value per week late, capped at 5%"],
        ["Dimensional rejects", "Below 0.8% per lot", "Replacement within 10 working days, freight on supplier"],
        ["Order acknowledgement", "Within 2 working days", "Buyer may cancel without penalty"],
        ["Capacity reservation", "12,000 pieces / month", "Buyer may dual-source the shortfall"],
    ]
    data = [[Paragraph(cell, st["cellHead"]) for cell in header]]
    for row in rows:
        data.append([Paragraph(cell, st["cell"]) for cell in row])
    table = Table(data, colWidths=[42 * mm, 48 * mm, 80 * mm], repeatRows=1)
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), SUBTLE),
        ("GRID", (0, 0), (-1, -1), 0.4, LINE),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 4.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4.5),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
    ]))
    return table


def signatures(st) -> Table:
    block = [[
        Paragraph(
            "<b>For Steelcraft Laminations</b><br/><br/><br/>"
            "_______________________________<br/>"
            "R. Narayanan, Commercial Head<br/>Date: ____________",
            st["sign"],
        ),
        Paragraph(
            "<b>For Rishi Motors Pvt Ltd</b><br/><br/><br/>"
            "_______________________________<br/>"
            "Authorised signatory<br/>Date: ____________",
            st["sign"],
        ),
    ]]
    table = Table(block, colWidths=[85 * mm, 85 * mm])
    table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 10),
    ]))
    return table


def footer(canvas, doc):
    canvas.saveState()
    canvas.setStrokeColor(LINE)
    canvas.setLineWidth(0.5)
    canvas.line(20 * mm, 16 * mm, 190 * mm, 16 * mm)
    canvas.setFont("Helvetica", 7.5)
    canvas.setFillColor(MUTED)
    canvas.drawString(20 * mm, 11 * mm, f"Agreement {AGREEMENT_NO} · Steelcraft Laminations and Rishi Motors Pvt Ltd")
    canvas.drawRightString(190 * mm, 11 * mm, f"Page {canvas.getPageNumber()}")
    canvas.restoreState()


def build() -> str:
    os.makedirs(OUT_DIR, exist_ok=True)
    st = styles()

    doc = SimpleDocTemplate(
        OUT_PATH,
        pagesize=A4,
        leftMargin=20 * mm,
        rightMargin=20 * mm,
        topMargin=18 * mm,
        bottomMargin=22 * mm,
        title=f"Supply Agreement {AGREEMENT_NO} — Steelcraft Laminations",
        author="Steelcraft Laminations",
        subject="Stator and rotor lamination supply terms for FY27",
        creator="FinCrew test fixture generator",
    )

    story: list = []
    story += letterhead(st)
    story.append(info_table(st))
    story.append(Spacer(1, 12))

    story.append(clause(
        st, "1.", "Scope of supply",
        "The Supplier shall manufacture and deliver stator laminations, rotor stacks and bonded "
        "rotor assemblies to the Buyer's drawing revision D-4411 Rev 7 or later. Any change to the "
        "drawing takes effect only after both parties countersign a revised annexure. Deliveries "
        "are made to the Buyer's Bengaluru plant on a DDP basis.",
    ))

    story.append(clause(
        st, "2.", "Payment terms",
        "Invoices are payable <b>45 days</b> from the invoice date. The Buyer may settle any invoice "
        "early and deduct an early-settlement discount of <b>1.75%</b> of the invoice value, "
        "including tax, where payment is made within <b>12 days</b> of the invoice date. No other "
        "deduction may be made without a credit note issued by the Supplier. Interest of 1% per "
        "month applies to amounts outstanding beyond 60 days.",
    ))

    story.append(clause(
        st, "3.", "Prices and volume tiers",
        "Prices for FY27 are set out below and are exclusive of GST. Tiered rates apply to the "
        "cumulative quantity despatched in a calendar month, and the lower rate applies to the "
        "entire month's volume once the tier is reached.",
    ))
    story.append(pricing_table(st))
    story.append(Spacer(1, 8))

    story.append(clause(
        st, "4.", "Price review",
        "Prices are reviewed once each year, with any revision effective <b>1 July</b>. The Supplier "
        "shall give 60 days' written notice of a proposed revision, supported by a published steel "
        "index. A revision that exceeds 7% entitles the Buyer to terminate clause 1 on 30 days' "
        "notice without penalty.",
    ))

    story.append(clause(
        st, "5.", "Minimum order and forecasting",
        "The minimum order value per purchase order is <b>INR 2,50,000</b>. The Buyer shall provide "
        "a rolling 90-day non-binding forecast, and a binding commitment for the nearest 30 days.",
    ))

    story.append(PageBreak())
    story.append(Paragraph("6.&nbsp;&nbsp;Service levels", st["h2"]))
    story.append(Paragraph(
        "The following service levels are measured quarterly and reviewed at a joint meeting within "
        "15 days of each quarter end.", st["body"],
    ))
    story.append(sla_table(st))
    story.append(Spacer(1, 10))

    story.append(clause(
        st, "7.", "Quality and inspection",
        "The Supplier shall provide a certificate of conformity with each lot, retaining test records "
        "for 36 months. The Buyer may inspect at the Supplier's works with 5 working days' notice. "
        "Lots rejected on incoming inspection are replaced within <b>10 working days</b> at no cost, "
        "with freight borne by the Supplier.",
    ))

    story.append(clause(
        st, "8.", "Tooling",
        "Tooling funded by the Buyer remains the Buyer's property and is returned on request within "
        "15 working days. Tooling amortisation is invoiced once per die set as shown in clause 3 and "
        "is not subject to the early-settlement discount.",
    ))

    story.append(clause(
        st, "9.", "Related-party and anti-bribery",
        "Each party confirms it is not a related party of the other within the meaning of the "
        "Companies Act, 2013. Neither party shall offer any inducement to the other's employees. "
        "A breach of this clause entitles the other party to terminate immediately.",
    ))

    story.append(clause(
        st, "10.", "Confidentiality",
        "Drawings, prices and forecasts exchanged under this agreement are confidential for three "
        "years from disclosure, excluding information that becomes public through no fault of the "
        "receiving party.",
    ))

    story.append(clause(
        st, "11.", "Governing law",
        "This agreement is governed by the laws of India. The courts at Bengaluru have exclusive "
        "jurisdiction. Disputes are first referred to the parties' commercial heads for 30 days "
        "before any proceedings are commenced.",
    ))

    story.append(Spacer(1, 6))
    story.append(HRFlowable(width="100%", thickness=0.5, color=LINE, spaceAfter=4))
    story.append(signatures(st))

    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    return OUT_PATH


if __name__ == "__main__":
    path = build()
    size = os.path.getsize(path)
    print(f"wrote {path} ({size / 1024:.1f} KB)")

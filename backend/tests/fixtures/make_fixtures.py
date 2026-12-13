"""Builds the fixture corpus used by tests and the eval golden set. Deterministic.

    uv run python tests/fixtures/make_fixtures.py
"""

from __future__ import annotations

import random
from pathlib import Path

import docx
import pymupdf as fitz
from pptx import Presentation
from pptx.util import Inches, Pt

HERE = Path(__file__).parent
rng = random.Random(7)

FILLER = [
    "The Provider shall perform the Services with reasonable skill and care, in line with good industry practice.",
    "Each party shall comply with all laws and regulations that apply to its performance under this Agreement.",
    "The Customer shall give the Provider timely access to information and personnel reasonably needed for the Services.",
    "Any change to the scope of the Services must be agreed in a written change order signed by both parties.",
    "The Provider may use subcontractors, but remains responsible for their acts and omissions as if they were its own.",
    "Records relating to the Services shall be kept for at least three years after the end of the relevant order.",
    "Neither party is liable for delay caused by events beyond its reasonable control, provided it gives prompt notice.",
    "All notices under this Agreement must be in writing and sent to the addresses set out in the Order Form.",
    "The Customer is responsible for the accuracy of data it uploads and for keeping its credentials confidential.",
    "Documentation supplied with the Services may be updated from time to time to reflect improvements.",
    "Each party shall appoint a contact person to coordinate the relationship and resolve operational questions.",
    "Service reviews take place quarterly, covering incidents, open requests and planned changes.",
]

NORTHWIND_SECTIONS: list[tuple[int, str, list[tuple[str, str]]]] = [
    # (page, heading, [(clause number, text)])
    (1, "1. Definitions", [("1.1", "In this Agreement, \"Services\" means the cloud hosting services described in the Order Form."),
                           ("1.2", "\"Business Day\" means a day other than a Saturday, Sunday or public holiday in England.")]),
    (3, "2. Services", [("2.1", "The Provider shall provide the Services from data centres located in the European Union."),
                        ("2.2", "The Provider may update the Services provided that the update does not materially reduce functionality.")]),
    (5, "3. Customer obligations", [("3.1", "The Customer shall use the Services only for its internal business purposes.")]),
    (6, "4. Data protection", [("4.1", "The Provider processes personal data only on the Customer's documented instructions."),
                               ("4.2", "The Provider shall notify the Customer of a personal data breach without undue delay and in any case within 48 hours.")]),
    (8, "5. Security", [("5.1", "The Provider maintains ISO 27001 certification for the duration of this Agreement.")]),
    (9, "6. Support", [("6.1", "Support is available 24 hours a day, 7 days a week for Severity 1 incidents.")]),
    (10, "7. Service levels", [("7.1", "The Provider guarantees 99.9% monthly uptime for the production environment."),
                               ("7.2", "If uptime falls below 99.9% in a month, the Customer receives a service credit of 10% of the monthly fee, rising to 25% below 99.0%.")]),
    (11, "8. Intellectual property", [("8.1", "Each party retains all intellectual property rights it owned before the Effective Date.")]),
    (12, "9. Confidentiality", [("9.1", "Each party shall keep the other party's confidential information secret for five years after termination.")]),
    (12, "10. Liability", [("10.1", "Each party's total liability under this Agreement is capped at the fees paid in the 12 months before the claim.")]),
    (13, "11. Fees and payment", [("11.1", "The Customer shall pay each invoice within thirty (30) days of the invoice date."),
                                  ("11.2", "Late payments bear interest at 1.5% per month from the due date until paid.")]),
    (14, "12. Term and termination", [("12.1", "This Agreement starts on the Effective Date and continues for an initial term of twelve (12) months."),
                                      ("12.2", "This Agreement renews automatically for successive twelve-month terms unless either party gives at least ninety (90) days' written notice of non-renewal before the end of the then-current term."),
                                      ("12.3", "Either party may terminate this Agreement for material breach if the breach remains uncured thirty (30) days after written notice."),
                                      ("12.4", "On termination, the Customer may export its data for sixty (60) days, after which the Provider will delete it.")]),
    (16, "13. Insurance", [("13.1", "The Provider shall maintain professional indemnity insurance of at least £5,000,000.")]),
    (18, "14. Audit", [("14.1", "The Customer may audit the Provider's compliance once per year on thirty days' notice.")]),
    (20, "15. Assignment", [("15.1", "Neither party may assign this Agreement without the other party's prior written consent.")]),
    (24, "16. Governing law", [("16.1", "This Agreement is governed by the laws of England and Wales.")]),
]


def northwind_pdf() -> None:
    doc = fitz.open()
    by_page: dict[int, list] = {}
    for page, heading, clauses in NORTHWIND_SECTIONS:
        by_page.setdefault(page, []).append((heading, clauses))
    for pno in range(1, 39):
        page = doc.new_page(width=595, height=842)
        y = 60
        if pno == 1:
            page.insert_text((60, y), "Master Services Agreement", fontname="hebo", fontsize=20)
            y += 30
            intro = ("This Master Services Agreement is dated 1 February 2025 between Northwind Cloud Inc. "
                     "(the \"Provider\") and Acme Retail Ltd (the \"Customer\").")
            rect = fitz.Rect(60, y, 535, y + 60)
            page.insert_textbox(rect, intro, fontname="helv", fontsize=10.5)
            y += 60
        for heading, clauses in by_page.get(pno, []):
            page.insert_text((60, y + 12), heading, fontname="hebo", fontsize=13)
            y += 30
            for num, text in clauses:
                rect = fitz.Rect(60, y, 535, y + 70)
                page.insert_textbox(rect, f"{num} {text}", fontname="helv", fontsize=10.5)
                y += 58
        while y < 700:
            rect = fitz.Rect(60, y, 535, y + 60)
            page.insert_textbox(rect, rng.choice(FILLER) + " " + rng.choice(FILLER), fontname="helv", fontsize=10.5)
            y += 52
        page.insert_text((280, 810), f"Page {pno}", fontname="helv", fontsize=8)
    doc.save(HERE / "Northwind Cloud MSA.pdf")


def halcyon_docx() -> None:
    d = docx.Document()
    d.add_heading("Halcyon Analytics Order Form", level=0)
    d.add_paragraph("This Order Form is dated 4 January 2025 between Halcyon Analytics Ltd and Acme Retail Ltd.")
    d.add_heading("1. Subscription", level=1)
    d.add_paragraph("1.1 The Customer subscribes to Halcyon Insights Professional for 25 named users.")
    d.add_heading("2. Renewal", level=1)
    d.add_paragraph("2.1 This order renews automatically for successive 12-month terms unless either party gives at least "
                    "ninety (90) days' written notice before the renewal date.")
    d.add_heading("3. Fees", level=1)
    d.add_paragraph("3.1 The annual fee is $48,000, invoiced annually in advance and payable within forty-five (45) days.")
    t = d.add_table(rows=3, cols=3)
    for r, row in enumerate([("Item", "Quantity", "Price"), ("Named users", "25", "$40,000"), ("Onboarding", "1", "$8,000")]):
        for c, v in enumerate(row):
            t.cell(r, c).text = v
    d.add_heading("4. Termination", level=1)
    d.add_paragraph("4.1 The Customer may terminate early only if Halcyon materially breaches the order and fails to cure it within 30 days.")
    d.save(HERE / "Halcyon Analytics order form.docx")


def halcyon_amendment_docx() -> None:
    d = docx.Document()
    d.add_heading("Halcyon amendment 1", level=0)
    d.add_paragraph("Amendment 1 to the Halcyon Analytics Order Form, dated 3 March 2026, between Halcyon Analytics Ltd "
                    "and Acme Retail Ltd.")
    d.add_heading("1. Background", level=1)
    d.add_paragraph("1.1 The parties wish to amend the Halcyon Analytics Order Form dated 4 January 2025.")
    d.add_heading("2. Changes to the Renewal clause", level=1)
    d.add_paragraph("2.1 The notice period for non-renewal is changed from ninety (90) days to sixty (60) days' written "
                    "notice before the renewal date.")
    d.add_heading("3. Everything else", level=1)
    d.add_paragraph("3.1 All other terms of the Order Form remain unchanged and in full force.")
    d.save(HERE / "Halcyon amendment 1.docx")


def brightline_html() -> None:
    html = """<!doctype html><html><head><title>Brightline Facilities agreement</title><style>p{}</style></head><body>
<nav>Home | Contracts</nav>
<h1>Brightline Facilities agreement</h1>
<p>This facilities services agreement is effective 14 June 2025 between Brightline Facilities Ltd and Acme Retail Ltd.</p>
<h2>1. Services</h2>
<p>1.1 Brightline provides office cleaning five days a week and a monthly deep clean of kitchens and washrooms.</p>
<h2>2. Term</h2>
<p>2.1 This agreement runs for 24 months and does not renew automatically.</p>
<h2>3. Termination</h2>
<p>3.1 Either party may terminate this agreement for convenience by giving thirty (30) days' written notice.</p>
<h2>4. Charges</h2>
<table><tr><th>Service</th><th>Monthly charge</th></tr><tr><td>Daily cleaning</td><td>£2,400</td></tr><tr><td>Deep clean</td><td>£600</td></tr></table>
<p>4.1 Invoices are payable within fourteen (14) days.</p>
<footer>Copyright Brightline</footer>
<script>var x = 1;</script>
</body></html>"""
    (HERE / "Brightline Facilities agreement.html").write_text(html, encoding="utf-8")


def board_pptx() -> None:
    prs = Presentation()
    slides = [
        ("Q3 board pack", "Acme Retail, quarter ending 30 September 2025"),
        ("Revenue", "Revenue grew 12% quarter on quarter to £4.2m, led by online orders."),
        ("Hiring plan", "We plan to hire 14 people in Q4: 6 engineers, 4 in stores, 2 in finance and 2 in support."),
        ("Costs", "Cloud hosting costs fell 8% after moving to Northwind Cloud's committed-use pricing."),
        ("Risks", "Main risks: supplier renewals in Q1 and the warehouse lease expiring in March."),
        ("Decisions needed", "Approve the Q4 hiring plan and the budget for the new loyalty app."),
    ]
    for title, body in slides:
        s = prs.slides.add_slide(prs.slide_layouts[1])
        s.shapes.title.text = title
        tf = s.placeholders[1].text_frame
        tf.text = body
        for p in tf.paragraphs:
            for r in p.runs:
                r.font.size = Pt(20)
    _ = Inches
    prs.save(HERE / "Q3 board pack.pptx")


def scanned_pdf() -> None:
    src = fitz.open()
    p = src.new_page()
    p.insert_text((72, 100), "Scanned letter: this text is only an image.", fontsize=14)
    pix = p.get_pixmap(dpi=100)
    out = fitz.open()
    page = out.new_page()
    page.insert_image(page.rect, pixmap=pix)
    out.save(HERE / "Scanned letter.pdf")


def northwind_whitepaper_pdf() -> None:
    """Similar title to the MSA but unrelated: must NOT be linked as a version."""
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((60, 70), "Northwind Cloud security whitepaper", fontname="hebo", fontsize=18)
    text = ("Published 10 May 2025. This whitepaper describes how Northwind Cloud encrypts data at rest with AES-256 "
            "and in transit with TLS 1.3. Keys are rotated every 90 days. Penetration tests run twice a year.")
    page.insert_textbox(fitz.Rect(60, 100, 535, 400), text, fontname="helv", fontsize=11)
    doc.save(HERE / "Northwind Cloud security whitepaper.pdf")


if __name__ == "__main__":
    northwind_pdf()
    halcyon_docx()
    halcyon_amendment_docx()
    brightline_html()
    board_pptx()
    scanned_pdf()
    northwind_whitepaper_pdf()
    print("fixtures written to", HERE)

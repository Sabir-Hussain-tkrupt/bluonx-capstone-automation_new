"""
Contract PDF generation.

Generates the firm standard-terms subcontract PDF from award data using
reportlab (pure-Python, no system deps). The legal terms body lives in an
ISOLATED, SWAPPABLE Jinja template (`templates/contracts/firm_terms.txt.j2`)
so the client's own boilerplate is a one-file swap; this module only lays that
text into a PDF and appends the signature block.

The signature block embeds the literal anchor strings `/vendor_sig/` and
`/owner_sig/` (rendered in white so they're invisible on the page) — DocuSign's
`SignHere` anchor tabs (built in docusign_client.build_envelope_definition) snap
onto these strings, so the PDF and the envelope stay in lock-step.
"""

from __future__ import annotations

import io
import re
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

from jinja2 import Environment, FileSystemLoader

from reportlab.lib.colors import white
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer


def _uncompressed_canvas(*args, **kwargs):
    """Canvas factory with page compression OFF, so the invisible anchor strings
    (`/vendor_sig/`, `/owner_sig/`) live as literal text in the PDF stream — which
    keeps DocuSign's anchor-tab matching robust and the output greppable/testable."""
    kwargs["pageCompression"] = 0
    return Canvas(*args, **kwargs)

# Anchor strings shared with the envelope builder. The contract PDF embeds these
# (invisibly); the SignHere tabs anchor onto them. Keep both sides in sync.
VENDOR_SIGN_ANCHOR = "/vendor_sig/"
OWNER_SIGN_ANCHOR = "/owner_sig/"

_TERMS_DIR = Path(__file__).resolve().parent.parent / "templates" / "contracts"
_TERMS_TEMPLATE = "firm_terms.txt.j2"

# Placeholder until the client supplies subcontract boilerplate (decision #2 /
# flagged in CURRENT_PHASE_TASKS.md). The plumbing is template-agnostic.
DEFAULT_PAYMENT_TERMS = (
    "Net 30 days from receipt of approved invoice. Progress payments billed "
    "monthly against completed work, subject to retainage as specified by the "
    "Contractor. Contractor shall pay Sub-Contractor for the Work and "
    "materials supplied under each Project Order and Variance Purchase Order, "
    "as applicable, as follows:\n\n"
    '<para leftIndent="36" firstLineIndent="-18">1.&nbsp;&nbsp;<u>Conditions to Payment.</u> For each Project Order, Sub-Contractor shall '
    "furnish mechanic’s and materialmen’s lien waivers from Sub-Contractor and "
    "its approved subcontractors in a form satisfactory to Contractor. "
    "Contractor may require evidence, in a form satisfactory to Contractor, "
    "that all indebtedness incurred by Sub-Contractor for the Work and all "
    "related payroll taxes and withholdings have been paid. Contractor may "
    "withhold retainage of ten percent (10%) of each payment until the Work "
    "under that Project Order is complete, and shall release the retainage to "
    "Sub-Contractor upon completion.</para>\n\n"
    '<para leftIndent="36" firstLineIndent="-18">2.&nbsp;&nbsp;<u>Payment Terms.</u> (a) Work under a Project Order. Contractor shall pay '
    "Sub-Contractor within thirty (30) days after Approval. Sub-Contractor "
    "shall not submit an invoice for Work performed under a Project Order "
    "unless Contractor requests one. (b) Work under a Variance Purchase "
    "Order, and other invoiced Work. Where Contractor directs Sub-Contractor "
    "to invoice, Sub-Contractor shall submit its invoice within thirty (30) "
    "days after the Work is complete, and Contractor shall pay within thirty "
    "(30) days after Approval of that invoice. (c) Contractor shall have no "
    "obligation to pay for Work reported or invoiced more than one hundred "
    "twenty (120) days after that Work was complete.</para>\n\n"
    '<para leftIndent="36" firstLineIndent="-18">3.&nbsp;&nbsp;<u>Approval.</u> Contractor shall approve or reject Work reported complete '
    "within ten (10) business days and shall notify Sub-Contractor of any "
    "deficiency.</para>\n\n"
    '<para leftIndent="36" firstLineIndent="-18">4.&nbsp;&nbsp;<u>Lien Waivers as a Condition of Payment.</u> As an express condition '
    "precedent to receiving any payment hereunder, Sub-Contractor shall "
    "furnish a properly executed lien waiver, in a form satisfactory to "
    "Contractor, for all Work performed and materials supplied for the period "
    "covered by the payment. Sub-Contractor’s failure to provide a complete "
    "and accurate lien waiver shall be grounds for Contractor to withhold "
    "payment until such waiver is received. Contractor may further require, "
    "prior to final payment, a general release of liens in a form "
    "satisfactory to Contractor covering all labor, equipment, materials and "
    "services furnished.</para>\n\n"
    '<para leftIndent="36" firstLineIndent="-18">5.&nbsp;&nbsp;<u>Direct Payment.</u> Contractor may pay laborers, materialmen, '
    "subcontractors, sub-subcontractors and suppliers directly for Work "
    "furnished under this Agreement. Payments made in good faith upon "
    "reasonable evidence of their validity carry no liability for Contractor "
    "and shall be deducted from any balance owed to Sub-Contractor.</para>\n\n"
    '<para leftIndent="36" firstLineIndent="-18">6.&nbsp;&nbsp;<u>Partial Payments.</u> No progress or partial payment made under this '
    "Agreement shall be conclusive evidence of the performance of this "
    "Agreement either wholly or in part, and no payment shall be construed to "
    "be acceptance of defective Work or improper materials.</para>\n\n"
    '<para leftIndent="36" firstLineIndent="-18">7.&nbsp;&nbsp;<u>Withholding of Payment.</u> Contractor may withhold payment, upon notice '
    "to Sub-Contractor, for: (i) defective Work not remedied; (ii) a third "
    "party claim filed or reasonably anticipated; (iii) failure of "
    "Sub-Contractor to furnish the certificates of insurance or the "
    "endorsements required by this Agreement; (iv) damage to Contractor or to "
    "another subcontractor; (v) reasonable evidence that the Work cannot be "
    "completed; or (vi) any other breach of this Agreement, including "
    "unsatisfactory prosecution of the Work or of warranty Work and failure to "
    "pay properly for labor, materials or equipment.</para>"
)

_terms_env = Environment(
    loader=FileSystemLoader(str(_TERMS_DIR)),
    autoescape=False,
    trim_blocks=True,
    lstrip_blocks=True,
)


def _fmt_money(value: Any) -> str:
    if value in (None, ""):
        return "$0.00"
    try:
        return f"${Decimal(str(value)):,.2f}"
    except Exception:
        return str(value)


def _fmt_date(value: Any) -> str:
    if value in (None, ""):
        return "[to be determined]"
    if isinstance(value, (date, datetime)):
        return value.strftime("%B %d, %Y")
    s = str(value)
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00")).strftime("%B %d, %Y")
    except ValueError:
        return s


def build_schedule_sentence(
    start_date: Any, end_date: Any, work_duration_days: Any
) -> str:
    """The SCHEDULE clause, in three shapes:
      - concrete window  → both a start and a duration resolve ("{start} to {end},
        a duration of {N} days")
      - relative         → a duration but no start ("{N} days of the effective date")
      - schedule-only    → no duration → omit the day count entirely

    Kept pure and separate so each case is directly unit-testable."""
    if work_duration_days and start_date and end_date:
        return (
            f"The Subcontractor shall commence work on or about {_fmt_date(start_date)} "
            f"and complete the work by {_fmt_date(end_date)}, a duration of "
            f"{work_duration_days} days, time being of the essence."
        )
    if work_duration_days:
        return (
            f"The Subcontractor shall complete the work within {work_duration_days} "
            "days of the effective date, time being of the essence."
        )
    if start_date:
        return (
            f"The Subcontractor shall commence work on or about {_fmt_date(start_date)} "
            "and complete the work in accordance with the agreed schedule, time being "
            "of the essence."
        )
    return (
        "The Subcontractor shall complete the work in accordance with the agreed "
        "schedule, time being of the essence."
    )


def billing_terms_text(context: dict) -> str:
    """Phase B: the contract's billing terms, placed before the general payment terms."""
    method = context.get("billing_method")
    if not method:
        return ""
    retainage = context.get("retainage_percent")
    days = context.get("payment_terms_days")
    if method == "on_completion":
        billing = ("Sub-Contractor shall submit one invoice when the Work is 100% complete, "
                   "as agreed by Contractor's field manager.")
    else:
        billing = ("Sub-Contractor may invoice progress payments for the percentage of the Work complete, "
                   "as reported through Contractor's progress page and agreed by Contractor's field manager. "
                   "Each invoice bills the agreed percentage less what has already been billed, and total "
                   "billing shall never exceed 100% of the contract amount.")
    if retainage not in (None, "") and float(retainage) > 0:
        billing += (f" Contractor shall withhold retainage of {float(retainage):g}% of each payment, released "
                    "once the Work is complete and fully billed.")
    else:
        billing += " No retainage is withheld."
    if days not in (None, ""):
        billing += f" Contractor shall pay within {int(days)} days after Approval."
    return ('<para leftIndent="36" firstLineIndent="-18"><u>Billing Terms for this Project Order.</u> '
            f"{billing} Where these billing terms differ from the general terms below, these billing terms "
            "govern.</para>\n\n")


def render_terms_text(context: dict) -> str:
    """Render the swappable legal-terms body. Pure (no PDF) — easy to unit-test."""
    template = _terms_env.get_template(_TERMS_TEMPLATE)
    return template.render(
        vendor_company=context.get("vendor_company") or "Subcontractor",
        task_name=context.get("task_name") or "the contracted scope",
        project_name=context.get("project_name") or "the project",
        award_amount_formatted=_fmt_money(context.get("award_amount")),
        schedule_sentence=build_schedule_sentence(
            context.get("start_date"),
            context.get("end_date"),
            context.get("work_duration_days"),
        ),
        # Validity is rendered relatively at send-time; the concrete valid_until is
        # not known until signing. Defaults to the 1-year term.
        contract_valid_days=context.get("contract_valid_days") or 365,
        # Dormant seam — absent until the signed-SOW date task supplies it.
        sow_signed_date=context.get("sow_signed_date"),
        payment_terms=billing_terms_text(context) + (context.get("payment_terms") or DEFAULT_PAYMENT_TERMS),
    )


def _split_para_blocks(text: str) -> list[str]:
    """Split a block so every `<para ...>` starts its own Paragraph.

    reportlab wraps each Paragraph in its own <para>, so a <para> tag after other
    text (e.g. "5. PAYMENT TERMS <para ...>billing terms</para>") nests and
    crashes the parser. Text before such a tag becomes a paragraph of its own.
    """
    parts = [p.strip() for p in re.split(r"(?=<para\b)", text)]
    return [p for p in parts if p]


def build_contract_pdf(context: dict) -> bytes:
    """Render the contract PDF and return its bytes (starts with b"%PDF").

    `context` keys (all optional, defensively defaulted):
      contract_number, vendor_company, vendor_contact_name, owner_signer_name,
      award_amount, start_date, end_date, project_name, task_name, payment_terms,
      contract_valid_days, work_duration_days, sow_signed_date, and the firm
      contact block (firm_name, firm_contact_email, firm_contact_phone,
      firm_contact_address).
    """
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=letter,
        title=f"Subcontract {context.get('contract_number', '')}".strip(),
        leftMargin=0.9 * inch,
        rightMargin=0.9 * inch,
        topMargin=0.9 * inch,
        bottomMargin=0.9 * inch,
    )

    styles = getSampleStyleSheet()
    body = styles["BodyText"]
    h1 = styles["Heading1"]
    meta = ParagraphStyle("meta", parent=body, fontSize=9, leading=12)
    sig_label = ParagraphStyle("siglabel", parent=body, fontSize=11, leading=14)
    # Truly-invisible anchor text: white, 1pt, 1pt leading — present in the PDF
    # stream for DocuSign's SignHere tab to find, but adds ~no height and is not
    # visible to a human reader. It sits ALONE in a whitespace band (below) so the
    # stamped signature lands in clean space, not on the printed name.
    anchor_style = ParagraphStyle(
        "anchor", parent=body, textColor=white, fontSize=1, leading=1
    )

    flow: list = []
    flow.append(Paragraph("SUBCONTRACT AGREEMENT", h1))
    flow.append(
        Paragraph(
            f"Contract No. {context.get('contract_number', '[pending]')}", meta
        )
    )
    flow.append(Spacer(1, 6))
    flow.append(
        Paragraph(
            f"Between {context.get('firm_name') or 'BluOnX Development LLC'} "
            f"(Contractor) and "
            f"{context.get('vendor_company', 'Subcontractor')} (Subcontractor).",
            meta,
        )
    )

    # Firm contact-information block. One Paragraph per set value so the
    # lines are not flattened; blanks are omitted so a partially-configured block
    # still renders cleanly.
    firm_lines = [
        context.get("firm_name"),
        context.get("firm_contact_address"),
        context.get("firm_contact_phone"),
        context.get("firm_contact_email"),
    ]
    firm_lines = [str(v) for v in firm_lines if v]
    if firm_lines:
        flow.append(Spacer(1, 8))
        flow.append(Paragraph("Contractor contact:", meta))
        for line in firm_lines:
            flow.append(Paragraph(line, meta))

    flow.append(Spacer(1, 14))

    # Legal terms body — rendered from the swappable template, one paragraph per
    # blank-line-separated block so reportlab wraps it cleanly.
    terms = render_terms_text(context)
    for block in terms.split("\n\n"):
        for text in _split_para_blocks(block.strip().replace("\n", " ")):
            flow.append(Paragraph(text, body))
            flow.append(Spacer(1, 8))

    flow.append(Spacer(1, 24))
    flow.append(Paragraph("SIGNATURES", styles["Heading2"]))
    flow.append(Spacer(1, 10))

    vendor_name = context.get("vendor_contact_name") or context.get(
        "vendor_company"
    ) or "Subcontractor"
    owner_name = context.get("owner_signer_name") or "BluOnX Authorized Signer"

    # Each signature block: printed role+name label, then a tall WHITESPACE BAND,
    # then the invisible anchor alone at the bottom of that band, then the sign/date
    # line. The DocuSign signature stamps upward from the anchor into the empty band
    # — clear of the name above and the line below (the offsets in
    # docusign_client.build_envelope_definition keep it inside the band).
    def _signature_block(role: str, name: str, anchor: str) -> None:
        flow.append(Paragraph(f"{role}: {name}", sig_label))
        flow.append(Spacer(1, 56))  # whitespace band the signature lands in
        flow.append(Paragraph(anchor, anchor_style))  # invisible anchor, alone
        flow.append(Spacer(1, 8))
        flow.append(
            Paragraph("X _______________________________   Date: ____________", body)
        )
        flow.append(Spacer(1, 30))

    # Visual block order is independent of signing order; the DocuSign routing
    # (owner routingOrder 1, vendor 2) is set in contract_envelope_service.
    _signature_block("Contractor", owner_name, OWNER_SIGN_ANCHOR)  # signs first (routingOrder 1)
    _signature_block("Subcontractor", vendor_name, VENDOR_SIGN_ANCHOR)  # signs second (routingOrder 2)

    doc.build(flow, canvasmaker=_uncompressed_canvas)
    return buffer.getvalue()

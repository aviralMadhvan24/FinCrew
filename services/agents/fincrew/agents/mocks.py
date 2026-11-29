"""The MVP's mocked roles: AR, FP&A, Tax, Compliance, Accountant, CFO, and the
three that are off (Payroll, Procurement, IR).

"Mock" here means read-only: these agents compute real summaries from the
seeded ledger and say what they *would* propose, but they do not write. The
response is labelled so a demo never implies more than is there — and because
they share the same result shape, promoting one to a real agent later is a
matter of adding its tool calls.
"""

from __future__ import annotations

import datetime as dt
from typing import Any, Dict, List

from ..gateway import Gateway
from .base import AgentResult, Step, inr

READ_ONLY_ROLES = {
    "ar": "Accounts Receivable / Credit Control",
    "fpa": "FP&A",
    "tax": "Tax",
    "compliance": "Compliance / Company Secretary",
    "accountant": "Accountant / Bookkeeper",
    "cfo": "CFO / Head of Finance",
    "payroll": "Payroll",
    "procurement": "Procurement & Spend",
    "ir": "Investor Relations",
}

DISABLED_ROLES = {"payroll", "procurement", "ir"}


def run(gw: Gateway, role: str, entity_id: str, group_id: str) -> AgentResult:
    title = READ_ONLY_ROLES.get(role, role)
    result = AgentResult(role=role, entity_id=entity_id, group_id=group_id, narrative="")
    result.warnings.append(
        f"{title} is read-only in this build: it reports but proposes nothing. "
        "Enabling it means adding its typed tool calls; the guardrails are already in place."
    )

    if role in DISABLED_ROLES:
        result.narrative = (
            f"{title} is switched off for this group (agent row disabled). "
            "Nothing was read or written."
        )
        return result

    if role == "ar":
        receivables = [i for i in gw.invoices(entity_id, "receivable") if i["status"] != "paid"]
        today = str(gw.health().get("today") or dt.date.today().isoformat())
        overdue = [i for i in receivables if i["due_date"] < today]
        total = sum(int(i["amount"]) + int(i["tax_amount"]) for i in receivables)
        overdue_total = sum(int(i["amount"]) + int(i["tax_amount"]) for i in overdue)
        worst: List[str] = []
        for invoice in sorted(overdue, key=lambda i: i["due_date"]):
            days = (dt.date.fromisoformat(today) - dt.date.fromisoformat(invoice["due_date"])).days
            worst.append(
                f"{invoice['counterparty_name']} {invoice['number']} "
                f"{inr(int(invoice['amount']) + int(invoice['tax_amount']))} — {days} days late"
            )
        result.steps.append(
            Step("age_receivables", f"{len(receivables)} open, {len(overdue)} overdue", {"overdue": worst})
        )
        result.narrative = (
            f"Outstanding {inr(total)}, of which {inr(overdue_total)} is overdue. "
            + (f"Worst: {worst[0]}. " if worst else "")
            + "Would send a WhatsApp and email reminder, and hold further credit above "
            "₹5,00,000 until the oldest invoice clears."
        )
        return result

    if role == "fpa":
        budgets = gw.budgets(entity_id)
        lines = []
        over = 0
        for b in budgets:
            budget = int(b["budget_amount"])
            actual = int(b["actual_amount"])
            variance = actual - budget
            if variance > 0:
                over += variance
            lines.append(
                f"{b['department_name']}: budget {inr(budget)}, actual {inr(actual)} "
                f"({'+' if variance >= 0 else ''}{round(100 * variance / max(budget, 1))}%)"
            )
        result.steps.append(Step("budget_vs_actual", f"{len(budgets)} department(s)", {"lines": lines}))
        result.narrative = (
            f"November budget vs actual: {'; '.join(lines)}. Total overspend {inr(over)}. "
            "Would re-forecast the quarter and flag the two worst departments to their owners."
        )
        return result

    if role == "tax":
        obligations = [o for o in gw.obligations(entity_id) if o["status"] in {"upcoming", "due"}]
        payables = gw.invoices(entity_id, "payable")
        november = [i for i in payables if i["issue_date"] >= "2026-11-01"]
        input_credit = sum(int(i["tax_amount"]) for i in november)
        unregistered = [i for i in november if not i.get("po_number") and int(i["tax_amount"]) > 0]
        result.steps.append(
            Step(
                "purchase_register",
                f"{len(november)} November purchase invoice(s), input credit {inr(input_credit)}",
                {"obligations": [o["label"] for o in obligations]},
            )
        )
        result.narrative = (
            f"Input credit available on November purchases: {inr(input_credit)} across "
            f"{len(november)} invoice(s). Next deadlines: "
            + "; ".join(f"{o['label']} due {o['due_date']}" for o in obligations[:3])
            + ". Would reconcile the purchase register against GSTR-2B and draft GSTR-3B for the CA. "
            + (
                f"{len(unregistered)} invoice(s) have no PO and need a second look before credit is claimed."
                if unregistered
                else ""
            )
        )
        return result

    if role == "compliance":
        obligations = gw.obligations(entity_id)
        pending = [o for o in obligations if o["status"] in {"upcoming", "due"}]
        result.steps.append(Step("roc_calendar", f"{len(pending)} obligation(s) pending", {}))
        result.narrative = (
            "Calendar: "
            + "; ".join(f"{o['label']} ({o['type']}) due {o['due_date']}" for o in pending)
            + ". Would draft board minutes from the October chat thread and track the two RBI "
            "circulars on mule-account monitoring against our payment controls."
        )
        return result

    if role == "accountant":
        rec = gw.reconciliation(entity_id)
        bank = gw.bank(entity_id)
        unmatched = [t for t in bank["transactions"] if not t["matched_entry_id"]]
        result.steps.append(
            Step(
                "reconcile",
                f"{rec['unmatched']} unmatched of {rec['bank_lines']} bank line(s)",
                {"unmatched": [f"{t['date']} {t['ref']} {inr(int(t['amount']))}" for t in unmatched]},
            )
        )
        result.narrative = (
            f"Book cash {inr(rec['book_cash'])} against bank {inr(rec['bank_balance'])}; "
            f"difference {inr(rec['difference'])}. {rec['unmatched']} line(s) unmatched: "
            + "; ".join(f"{t['ref']} {inr(int(t['amount']))}" for t in unmatched[:4])
            + ". Would categorise these and propose the entries for review."
        )
        return result

    if role == "cfo":
        group = gw.group_map(group_id)
        cons = group["consolidated"]
        per_entity = "; ".join(
            f"{n['entity']['name']} {inr(n['cash'])} cash, "
            + ("profitable" if n["runway_months"] is None else f"{n['runway_months']}-month runway")
            for n in group["entities"]
        )
        result.steps.append(Step("weekly_brief", "Group brief assembled", {}))
        result.narrative = (
            f"Group cash {inr(cons['cash'])}, revenue after eliminations {inr(cons['revenue'])}, "
            f"profit {inr(cons['profit'])}. {per_entity}. "
            f"{cons['open_approvals']} approval(s) waiting and {cons['open_alerts']} open risk "
            "alert(s). The one decision this week: fund the scooter shortfall internally rather "
            "than outside, and keep the flagged vendor frozen until the report is filed."
        )
        return result

    result.narrative = f"{title} has no read-only summary implemented."
    return result

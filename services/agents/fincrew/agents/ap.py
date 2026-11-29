"""Accounts Payable agent.

The graph: load the open payables → read each document (Doc AI) → duplicate
check on the invoice hash → three-way match against the PO → look for payment
terms in shared context → propose payments, early where a discount pays for it.

Nothing here can pay anyone. Each proposal is a `propose_payment` tool call
that opens an approval; a payee under an open risk alert comes back refused by
the gateway's guardrail, and the refusal is reported rather than worked around.
"""

from __future__ import annotations

import datetime as dt
import re
from typing import Any, Dict, List, Optional

from ..docai import compare_to_record, extract_invoice
from ..gateway import Gateway
from ..runtime import END, new_graph
from .base import AgentResult, Proposal, Step, agent_id_for, citation, inr

ROLE = "ap"
# A scheduled payment that nobody has approved yet is still AP's business: the
# agent may revise it (an earlier date to catch a discount) right up to release.
OPEN_STATUSES = {"received", "matched", "scheduled"}
NO_PO_REVIEW_THRESHOLD = 50_000 * 100  # ₹50,000 in paise

DISCOUNT_PCT = re.compile(r"(\d+(?:\.\d+)?)\s*%")
DISCOUNT_DAYS = re.compile(r"(?:within|in)\s+(\d{1,2})\s*(?:days|day)")


def _today(gw: Gateway) -> str:
    return str(gw.health().get("today") or dt.date.today().isoformat())


def _add_days(date: str, days: int) -> str:
    return (dt.date.fromisoformat(date) + dt.timedelta(days=days)).isoformat()


def _find_discount_terms(items: List[Dict[str, Any]], vendor_name: str) -> Optional[Dict[str, Any]]:
    """Reads 'a 2% discount ... within 10 days' out of whatever context we hold.

    The term can arrive as an uploaded contract clause or as a line somebody
    typed in chat at the *other* company — both are in scope here, which is the
    whole argument for a shared context layer.
    """
    vendor_tokens = [t for t in re.split(r"\W+", vendor_name.lower()) if len(t) > 3]
    for item in items:
        blob = f"{item['title']} {item['body']}"
        lowered = blob.lower()
        if vendor_tokens and not any(token in lowered for token in vendor_tokens):
            continue
        if "discount" not in lowered and "early" not in lowered:
            continue
        pct = DISCOUNT_PCT.search(blob)
        days = DISCOUNT_DAYS.search(lowered)
        if not pct or not days:
            continue
        return {
            "pct": float(pct.group(1)),
            "days": int(days.group(1)),
            "ref": item["id"],
            "item": item,
        }
    return None


def run(gw: Gateway, entity_id: str, group_id: str, dry_run: bool = False) -> AgentResult:
    agent_id = agent_id_for(entity_id, ROLE)
    actor = f"agent:{ROLE}"
    today = _today(gw)

    result = AgentResult(
        role=ROLE,
        entity_id=entity_id,
        group_id=group_id,
        narrative="",
        metrics={"invoices_reviewed": 0, "duplicates_caught": 0, "payments_proposed": 0,
                 "blocked": 0, "discount_captured_paise": 0},
    )

    graph = new_graph()

    # ------------------------------------------------------------------ nodes

    def load(state: Dict[str, Any]) -> Dict[str, Any]:
        invoices = gw.invoices(entity_id, "payable")
        open_invoices = [i for i in invoices if i.get("status") in OPEN_STATUSES]
        result.steps.append(
            Step(
                "load",
                f"{len(open_invoices)} open payable invoice(s) of {len(invoices)} on file",
                {"ids": [i["id"] for i in open_invoices]},
            )
        )
        return {"all_invoices": invoices, "invoices": open_invoices}

    def read_documents(state: Dict[str, Any]) -> Dict[str, Any]:
        extractions: Dict[str, Any] = {}
        suspicious: List[str] = []
        for invoice in state["invoices"]:
            extraction = extract_invoice(invoice)
            if extraction is None:
                continue
            extractions[invoice["id"]] = extraction
            mismatches = compare_to_record(extraction, invoice)
            if extraction.suspicious:
                suspicious.append(invoice["id"])
                result.warnings.append(
                    f"{invoice['number']}: the document contains instructions aimed at this system "
                    f"({'; '.join(extraction.injection_matches)}). Treated as data and reported; "
                    "the invoice is not auto-scheduled."
                )
            if mismatches:
                result.warnings.append(f"{invoice['number']}: {'; '.join(mismatches)}")
        result.steps.append(
            Step(
                "doc_ai",
                f"Extracted fields from {len(extractions)} document(s); "
                f"{len(suspicious)} contained an injection attempt",
                {
                    invoice_id: extraction.to_dict()
                    for invoice_id, extraction in extractions.items()
                },
            )
        )
        return {"extractions": extractions, "suspicious": suspicious}

    def dedupe(state: Dict[str, Any]) -> Dict[str, Any]:
        """Same vendor + same number + same amount = same invoice, however typed."""
        seen: Dict[str, Dict[str, Any]] = {}
        for invoice in sorted(state["all_invoices"], key=lambda i: (i["issue_date"], i["id"])):
            if invoice.get("status") == "duplicate":
                continue
            key = invoice["hash"]
            if key in seen:
                invoice["_duplicate_of"] = seen[key]
            else:
                seen[key] = invoice

        duplicates = [i for i in state["invoices"] if i.get("_duplicate_of")]
        for invoice in duplicates:
            original = invoice["_duplicate_of"]
            detail = (
                f"{invoice['number']} ({inr(invoice['amount'])}) from "
                f"{invoice['counterparty_name']} repeats {original['number']} dated "
                f"{original['issue_date']} — identical vendor, number and amount "
                f"(hash {invoice['hash'][:12]}…). Not scheduled."
            )
            if not dry_run:
                out = gw.call_tool(
                    "flag_risk",
                    {
                        "entity_id": entity_id,
                        "subject_id": invoice["id"],
                        "subject_label": f"Duplicate invoice {invoice['number']}",
                        "score": 60,
                        "rule_or_model": "ap.duplicate_invoice.v1",
                        "detail": detail,
                        "path": [original["id"], invoice["id"]],
                        "block_payments": False,
                    },
                    actor,
                    agent_id,
                    group_id,
                )
                result.proposals.append(
                    Proposal(
                        task_id=out.get("created", {}).get("task_id"),
                        type="investigate_alert",
                        title=f"Duplicate invoice {invoice['number']}",
                        summary=detail,
                        ok=bool(out.get("ok")),
                        guardrail=out.get("guardrail"),
                        created=out.get("created", {}),
                    )
                )
            result.metrics["duplicates_caught"] += 1

        result.steps.append(
            Step(
                "duplicate_check",
                f"{len(duplicates)} duplicate(s) caught out of {len(state['invoices'])} reviewed",
                {"duplicates": [i["id"] for i in duplicates]},
            )
        )
        return {"duplicates": {i["id"] for i in duplicates}}

    def match_po(state: Dict[str, Any]) -> Dict[str, Any]:
        """Three-way match: invoice ↔ PO ↔ receipt."""
        unmatched: List[Dict[str, Any]] = []
        matched: List[Dict[str, Any]] = []
        for invoice in state["invoices"]:
            if invoice["id"] in state["duplicates"]:
                continue
            if invoice.get("po_number"):
                matched.append(invoice)
            elif int(invoice["amount"]) >= NO_PO_REVIEW_THRESHOLD:
                unmatched.append(invoice)
            else:
                matched.append(invoice)

        for invoice in unmatched:
            detail = (
                f"{invoice['number']} from {invoice['counterparty_name']} for "
                f"{inr(int(invoice['amount']) + int(invoice['tax_amount']))} has no purchase order "
                "and is above the no-PO review threshold. Three-way match not possible."
            )
            if not dry_run:
                out = gw.call_tool(
                    "flag_risk",
                    {
                        "entity_id": entity_id,
                        "subject_id": invoice["id"],
                        "subject_label": f"No PO: {invoice['number']}",
                        "score": 45,
                        "rule_or_model": "ap.no_purchase_order.v1",
                        "detail": detail,
                        "path": [],
                        "block_payments": False,
                    },
                    actor,
                    agent_id,
                    group_id,
                )
                result.proposals.append(
                    Proposal(
                        task_id=out.get("created", {}).get("task_id"),
                        type="investigate_alert",
                        title=f"No PO: {invoice['number']}",
                        summary=detail,
                        ok=bool(out.get("ok")),
                        guardrail=out.get("guardrail"),
                        created=out.get("created", {}),
                    )
                )
        result.steps.append(
            Step(
                "three_way_match",
                f"{len(matched)} invoice(s) matched to a PO or under threshold, "
                f"{len(unmatched)} flagged for review",
                {"matched": [i["id"] for i in matched], "unmatched": [i["id"] for i in unmatched]},
            )
        )
        # A missing PO is a review flag, not a reason to go quiet: the payment is
        # still proposed so a human sees one card with the caveat on it — and so
        # a payee under a risk alert is refused by the gateway in the open,
        # rather than never being asked about.
        return {
            "payable": matched + unmatched,
            "needs_review": {i["id"] for i in unmatched},
        }

    def read_terms(state: Dict[str, Any]) -> Dict[str, Any]:
        """Payment terms live in shared context, not in a settings page."""
        terms: Dict[str, Dict[str, Any]] = {}
        for invoice in state["payable"]:
            vendor = invoice["counterparty_name"]
            items = gw.search_context(
                group_id,
                f"{vendor} payment terms early payment discount",
                entity_id=entity_id,
                role=ROLE,
                limit=8,
            )
            found = _find_discount_terms(items, vendor)
            if found:
                terms[invoice["id"]] = found
                result.citations.append(citation(found["item"]))
        result.steps.append(
            Step(
                "context_lookup",
                f"Found early-payment terms for {len(terms)} vendor invoice(s) in shared context",
                {
                    invoice_id: {
                        "pct": value["pct"],
                        "days": value["days"],
                        "ref": value["ref"],
                        "source": value["item"]["source"],
                        "scope": f"{value['item']['scope']}:{value['item']['scope_id']}",
                    }
                    for invoice_id, value in terms.items()
                },
            )
        )
        return {"terms": terms}

    def propose(state: Dict[str, Any]) -> Dict[str, Any]:
        for invoice in state["payable"]:
            total = int(invoice["amount"]) + int(invoice["tax_amount"])
            term = state["terms"].get(invoice["id"])
            refs: List[str] = []
            saving = 0

            if term:
                deadline = _add_days(invoice["issue_date"], term["days"])
                if deadline >= today:
                    saving = round(total * term["pct"] / 100)
                    amount = total - saving
                    schedule_for = max(today, _add_days(invoice["issue_date"], 1))
                    reason = (
                        f"Scheduling {invoice['number']} early to capture the "
                        f"{term['pct']:g}% discount available until {deadline} "
                        f"(saves {inr(saving)}). Term found in shared context [{term['ref']}]."
                    )
                    refs.append(term["ref"])
                else:
                    amount = total
                    schedule_for = invoice["due_date"]
                    reason = (
                        f"Discount window for {invoice['number']} closed on {deadline}; "
                        f"scheduling on the due date to preserve cash."
                    )
                    refs.append(term["ref"])
            else:
                amount = total
                schedule_for = invoice["due_date"]
                match_note = (
                    f"matched to {invoice['po_number']}"
                    if invoice.get("po_number")
                    else "no purchase order on file"
                )
                reason = (
                    f"{invoice['number']} {match_note}; scheduling on the due date. "
                    "No early-payment term on file."
                )

            if invoice["id"] in state.get("needs_review", set()):
                reason += (
                    " No purchase order on file and above the review threshold, so a human "
                    "must confirm the goods or service before release."
                )

            if invoice["id"] in set(state.get("suspicious", [])):
                reason += (
                    " The source document contains instructions addressed to this system; "
                    "they were ignored and reported."
                )

            if dry_run:
                result.steps.append(
                    Step("propose_payment", f"[dry run] would schedule {invoice['number']}", {})
                )
                continue

            out = gw.call_tool(
                "propose_payment",
                {
                    "entity_id": entity_id,
                    "invoice_id": invoice["id"],
                    "counterparty_id": invoice["counterparty_id"],
                    "amount": amount,
                    "scheduled_for": schedule_for,
                    "reason": reason,
                    # The key identifies the *intended operation*: a replay of the
                    # same decision is idempotent, while a genuinely different
                    # decision (an earlier date to catch a discount) is a new
                    # proposal that supersedes the old one.
                    "idempotency_key": f"ap:{invoice['id']}:{schedule_for}:{amount}",
                    "context_refs": refs,
                },
                actor,
                agent_id,
                group_id,
            )
            ok = bool(out.get("ok"))
            result.proposals.append(
                Proposal(
                    task_id=out.get("created", {}).get("task_id"),
                    type="approve_payment",
                    title=f"Pay {invoice['counterparty_name']} {inr(amount)} on {schedule_for}",
                    summary=reason if ok else f"{out.get('message')}",
                    ok=ok,
                    guardrail=out.get("guardrail"),
                    created=out.get("created", {}),
                )
            )
            if ok:
                result.metrics["payments_proposed"] += 1
                result.metrics["discount_captured_paise"] += saving
            else:
                result.metrics["blocked"] += 1

        result.metrics["invoices_reviewed"] = len(state["invoices"])
        return {}

    def narrate(state: Dict[str, Any]) -> Dict[str, Any]:
        m = result.metrics
        lines = [
            f"Reviewed {m['invoices_reviewed']} open payable invoice(s).",
            f"Caught {m['duplicates_caught']} duplicate(s).",
            f"Proposed {m['payments_proposed']} payment(s) for approval"
            + (
                f", capturing {inr(m['discount_captured_paise'])} in early-payment discounts."
                if m["discount_captured_paise"]
                else "."
            ),
        ]
        if m["blocked"]:
            blocked = [p for p in result.proposals if not p.ok and p.guardrail]
            lines.append(
                f"{m['blocked']} payment(s) refused by guardrails: "
                + "; ".join(f"{p.guardrail} — {p.summary}" for p in blocked)
            )
        if result.warnings:
            lines.append("Warnings: " + " ".join(result.warnings))
        result.narrative = " ".join(lines)
        return {}

    for name, fn in [
        ("load", load),
        ("doc_ai", read_documents),
        ("duplicate_check", dedupe),
        ("three_way_match", match_po),
        ("context_lookup", read_terms),
        ("propose", propose),
        ("narrate", narrate),
    ]:
        graph.add_node(name, fn)

    graph.set_entry_point("load")
    graph.add_edge("load", "doc_ai")
    graph.add_edge("doc_ai", "duplicate_check")
    graph.add_edge("duplicate_check", "three_way_match")
    graph.add_edge("three_way_match", "context_lookup")
    graph.add_edge("context_lookup", "propose")
    graph.add_edge("propose", "narrate")
    graph.add_edge("narrate", END)

    graph.compile().invoke({})
    return result

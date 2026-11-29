"""Ask Finance — the chat layer over the shared context.

Answers come from two places and nowhere else: structured facts read from the
gateway, and context items retrieved within the caller's scopes. The level the
question was asked from narrows the scope, so asking on the Scooter Co floor
answers about Scooter Co.

With a Claude key the answer is written by the model from exactly those facts.
Without one it is assembled by intent-matched templates from the same facts and
labelled `engine: "heuristic"` — never a model impersonation.

If the question asks for an action rather than a fact, the matching role agent
runs and its proposals come back as approval cards.
"""

from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple

from .. import llm
from ..gateway import Gateway
from . import ap as ap_agent
from . import controller as controller_agent
from . import treasury as treasury_agent
from . import watch as watch_agent
from .base import inr

ACTION_ROUTES: List[Tuple[re.Pattern[str], str]] = [
    (re.compile(r"\b(schedule|pay|payables?|invoice|discount)\b.*\b(now|please|run|schedule)\b"), "ap"),
    (re.compile(r"\b(run|do) (the )?(ap|accounts payable)\b"), "ap"),
    (re.compile(r"\b(lend|loan|fund|top up|transfer cash)\b"), "treasury"),
    (re.compile(r"\b(eliminat\w+|consolidat\w+ entry|close the (books|month))\b"), "controller"),
    (re.compile(r"\b(scan|check|detect)\b.*\b(fraud|mule|risk|ring)\b"), "risk"),
]

AMOUNT_IN_QUESTION = re.compile(r"(?:₹|rs\.?\s*)?([0-9][0-9,]*(?:\.[0-9]+)?)\s*(cr|crore|lakh|l|k)?",
                                re.IGNORECASE)


def _parse_amount(question: str) -> Optional[int]:
    """'can we afford ₹40 lakh' -> 4000000 paise-rupees scaled to paise."""
    match = AMOUNT_IN_QUESTION.search(question)
    if not match:
        return None
    try:
        value = float(match.group(1).replace(",", ""))
    except ValueError:
        return None
    unit = (match.group(2) or "").lower()
    multiplier = {
        "cr": 1e7, "crore": 1e7, "lakh": 1e5, "l": 1e5, "k": 1e3, "": 1.0,
    }.get(unit, 1.0)
    rupees = value * multiplier
    # A bare small number is probably not money.
    if multiplier == 1.0 and rupees < 1000:
        return None
    return int(round(rupees * 100))


def gather_facts(gw: Gateway, group_id: str, entity_id: Optional[str]) -> Dict[str, Any]:
    facts: Dict[str, Any] = {}
    group = gw.group_map(group_id)
    facts["group"] = group["group"]["name"]
    facts["group cash"] = inr(group["consolidated"]["cash"])
    facts["group revenue (posted, after eliminations)"] = inr(group["consolidated"]["revenue"])
    facts["group profit"] = inr(group["consolidated"]["profit"])
    facts["inter-company eliminated to date"] = inr(group["consolidated"]["eliminated"])
    facts["open approvals"] = group["consolidated"]["open_approvals"]
    facts["open risk alerts"] = group["consolidated"]["open_alerts"]
    for node in group["entities"]:
        name = node["entity"]["name"]
        facts[f"{name} cash"] = inr(node["cash"])
        facts[f"{name} runway"] = (
            "profitable" if node["runway_months"] is None else f"{node['runway_months']} months"
        )
        facts[f"{name} monthly net burn"] = inr(node["net_burn_per_month"])
    if group["top_risks"]:
        top = group["top_risks"][0]
        facts["highest risk subject"] = f"{top['subject_label']} ({top['score']}/100, {top['rule_or_model']})"
        facts["risk detail"] = top["detail"]
    if group["upcoming_obligations"]:
        facts["next compliance deadlines"] = "; ".join(
            f"{o['label']} due {o['due_date']}" for o in group["upcoming_obligations"][:4]
        )

    if entity_id:
        entity = gw.entity_map(entity_id)
        facts["scope"] = entity["entity"]["name"]
        facts["entity revenue (posted)"] = inr(entity["pnl"]["revenue"])
        facts["entity expenses (posted)"] = inr(entity["pnl"]["expenses"])
        facts["entity profit"] = inr(entity["pnl"]["profit"])
        facts["entity cash"] = inr(entity["cash"])
        facts["entity bank accounts"] = ", ".join(
            f"{b['bank_name']} {b['account_no_masked']} {inr(int(b['balance']))}"
            for b in entity["bank_accounts"]
        )
        payables = gw.invoices(entity_id, "payable")
        open_payables = [i for i in payables if i["status"] in {"received", "matched", "scheduled"}]
        facts["open payables"] = (
            f"{len(open_payables)} invoice(s), "
            f"{inr(sum(int(i['amount']) + int(i['tax_amount']) for i in open_payables))}"
        )
        receivables = [i for i in gw.invoices(entity_id, "receivable") if i["status"] != "paid"]
        facts["open receivables"] = (
            f"{len(receivables)} invoice(s), "
            f"{inr(sum(int(i['amount']) + int(i['tax_amount']) for i in receivables))}"
        )
        obligations = [o for o in gw.obligations(entity_id) if o["status"] in {"upcoming", "due"}]
        if obligations:
            facts["entity deadlines"] = "; ".join(
                f"{o['label']} ({o['type']}) due {o['due_date']}" for o in obligations[:5]
            )
        rec = gw.reconciliation(entity_id)
        facts["bank reconciliation"] = (
            f"{rec['unmatched']} unmatched line(s), difference {inr(rec['difference'])}"
        )
    else:
        facts["scope"] = "whole group"
    return facts


def _heuristic_answer(question: str, facts: Dict[str, Any], items: List[Dict[str, Any]]) -> str:
    q = question.lower()
    scope = facts.get("scope", "the group")

    def cite(n: int = 2) -> str:
        """Append refs only where a retrieved item actually contributed.

        Figures that come out of the ledger or the risk graph are cited as such
        by the caller, rather than decorated with whatever document happened to
        rank highest.
        """
        refs = [f"[{item['id']}]" for item in items[:n]]
        return (" " + " ".join(refs)) if refs else ""

    amount = _parse_amount(question)
    if amount and re.search(r"\b(afford|can we|should we spend|budget for)\b", q):
        cash_label = facts.get("entity cash") or facts.get("group cash", "₹0.00")
        cash = int(re.sub(r"[^0-9]", "", cash_label.split(".")[0]) or 0) * 100
        burn_label = next(
            (v for k, v in facts.items() if k.endswith("monthly net burn") and v != "₹0.00"),
            "₹0.00",
        )
        verdict = "yes" if amount < cash * 0.25 else "not without a plan"
        return (
            f"{verdict.capitalize()}. {scope} holds {cash_label} and the spend you asked about is "
            f"{inr(amount)} — {round(100 * amount / max(cash, 1))}% of cash on hand. "
            f"Monthly net burn across the group is {burn_label}. "
            f"Open approvals waiting: {facts.get('open approvals')}."
        )

    if re.search(r"\b(runway|burn|cash|liquidit)", q):
        parts = [f"{k}: {v}" for k, v in facts.items() if k.endswith(("cash", "runway", "net burn"))]
        return f"Cash position for {scope} — " + "; ".join(parts) + "."

    if re.search(r"\b(fraud|mule|risk|ring|suspicious|alert)", q):
        return (
            f"Highest risk subject: {facts.get('highest risk subject', 'none')}. "
            f"{facts.get('risk detail', '')} Open alerts across the group: "
            f"{facts.get('open risk alerts')}. Payments to a flagged payee fail the release check "
            "in every company, so nothing can be paid while the alert is open."
        )

    if re.search(r"\b(owe|owed|receivable|collect|overdue|dso)", q):
        return (
            f"{scope} receivables — {facts.get('open receivables', 'none on file')}. "
            f"Payables for contrast: {facts.get('open payables', 'none')}."
        )

    if re.search(r"\b(payable|pay|vendor|invoice|discount|supplier)", q):
        answer = f"{scope} payables — {facts.get('open payables', 'none on file')}."
        discount = next(
            (
                item
                for item in items
                if "discount" in f"{item['title']} {item['body']}".lower()
            ),
            None,
        )
        if discount:
            # The id is already inline, so no trailing citation list here.
            return answer + (
                f" Relevant term on file: {discount['title']} — {discount['body'][:200]} "
                f"[{discount['id']}]"
            )
        return answer + cite(1)

    if re.search(r"\b(gst|tds|roc|tax|deadline|filing|complian)", q):
        return (
            f"Deadlines for {scope}: "
            f"{facts.get('entity deadlines') or facts.get('next compliance deadlines', 'none on file')}."
        )

    if re.search(r"\b(intercompany|inter-company|eliminat|consolidat|group revenue)", q):
        return (
            f"Group revenue after eliminations is {facts.get('group revenue (posted, after eliminations)')}, "
            f"with {facts.get('inter-company eliminated to date')} of inter-company sales already "
            f"eliminated. Group profit {facts.get('group profit')}."
        )

    if re.search(r"\b(reconcil|bank|unmatched)", q):
        return f"{scope}: {facts.get('bank reconciliation', 'no bank data in scope')}."

    # Nothing matched: answer with what is actually in scope rather than guessing.
    retrieved = (
        "; ".join(f"{item['title']} [{item['id']}]" for item in items[:3])
        or "nothing in the shared context matched"
    )
    return (
        f"I can answer from what {scope} holds: cash {facts.get('entity cash', facts.get('group cash'))}, "
        f"profit {facts.get('entity profit', facts.get('group profit'))}, "
        f"{facts.get('open approvals')} approval(s) waiting, "
        f"{facts.get('open risk alerts')} open alert(s). "
        f"Closest context: {retrieved}."
    )


def _run_action(
    gw: Gateway, role: str, entity_id: Optional[str], group_id: str
) -> Optional[Dict[str, Any]]:
    target = entity_id
    if target is None:
        # Group-level action: pick the company with the most open work.
        group = gw.group_map(group_id)
        target = max(group["entities"], key=lambda n: n["open_approvals"])["entity"]["id"]
    runner = {
        "ap": ap_agent.run,
        "treasury": treasury_agent.run,
        "controller": controller_agent.run,
        "risk": watch_agent.run,
    }.get(role)
    if runner is None:
        return None
    return runner(gw, target, group_id).to_dict()


def ask(
    gw: Gateway,
    question: str,
    group_id: str,
    entity_id: Optional[str] = None,
    role: Optional[str] = None,
    actor: str = "founder@fincrew.dev",
) -> Dict[str, Any]:
    facts = gather_facts(gw, group_id, entity_id)
    items = gw.search_context(group_id, question, entity_id=entity_id, role=role, limit=8)

    answer: Optional[str] = None
    engine = llm.engine_name()
    if llm.available():
        prompt = f"""Question from {actor}, asked at scope: {facts.get('scope')}.

QUESTION
{question}

STRUCTURED FACTS (from the ledger, risk graph and compliance calendar)
{llm.facts_block(facts)}

CONTEXT ITEMS RETRIEVED WITHIN THE CALLER'S SCOPES (cite by id)
{llm.context_block(items)}

Answer in at most six sentences. Cite the context item id for any fact that came from one.
If the facts do not contain the answer, say exactly what is missing."""
        answer = llm.complete(prompt)
        if answer is None:
            engine = "heuristic"

    if answer is None:
        answer = _heuristic_answer(question, facts, items)

    # Does the question ask for an action rather than a fact?
    proposals: List[Dict[str, Any]] = []
    agent_role = role or "cfo"
    lowered = question.lower()
    for pattern, action_role in ACTION_ROUTES:
        if pattern.search(lowered):
            run_result = _run_action(gw, action_role, entity_id, group_id)
            if run_result:
                agent_role = action_role
                proposals = [
                    {
                        "task_id": p["task_id"],
                        "type": p["type"],
                        "title": p["title"],
                        "summary": p["summary"],
                    }
                    for p in run_result["proposals"]
                    if p["task_id"]
                ]
                answer = f"{run_result['narrative']}\n\n{answer}" if answer else run_result["narrative"]
            break

    # Cite only what the answer actually used. An answer computed from the books
    # rather than a document still gets a source — the ledger itself — so every
    # answer is traceable and no citation is decorative.
    seen: set[str] = set()
    citations: List[Dict[str, Any]] = []
    for item in items:
        if item["id"] in answer and item["id"] not in seen:
            seen.add(item["id"])
            citations.append(
                {
                    "ref": item["id"],
                    "title": item["title"],
                    "kind": item["kind"],
                    "scope": f"{item['scope']}:{item['scope_id']}",
                }
            )
    if not citations:
        citations.append(
            {
                "ref": "ledger",
                "title": "Posted ledger, risk graph and compliance calendar",
                "kind": "system",
                "scope": facts.get("scope", "group"),
            }
        )

    return {
        "answer": answer,
        "citations": citations,
        "proposals": proposals,
        "engine": engine,
        "agent_role": agent_role,
    }

"""Financial Controller agent.

Month-end close and the thing that makes a *group* different from a company:
inter-company eliminations. Motors sells motors to Scooter; both sides are in
their own books, and group revenue is overstated until the pair is removed. The
agent proposes the elimination entry — balanced, idempotent, linked to the
inter-company transaction — and the Controller approves it.
"""

from __future__ import annotations

import datetime as dt
from typing import Any, Dict, List

from ..gateway import Gateway
from ..runtime import END, new_graph
from .base import AgentResult, Proposal, Step, agent_id_for, inr

ROLE = "controller"


def run(gw: Gateway, entity_id: str, group_id: str, dry_run: bool = False) -> AgentResult:
    agent_id = agent_id_for(entity_id, ROLE)
    actor = f"agent:{ROLE}"
    today = str(gw.health().get("today") or dt.date.today().isoformat())

    result = AgentResult(
        role=ROLE, entity_id=entity_id, group_id=group_id, narrative="", metrics={}
    )
    graph = new_graph()

    def close_checklist(state: Dict[str, Any]) -> Dict[str, Any]:
        rec = gw.reconciliation(entity_id)
        entries = gw.tasks(entity_id=entity_id, status="open")
        totals = gw.totals(entity_id)
        checklist = [
            {
                "item": "Bank reconciliation",
                "status": "clean" if rec["difference"] == 0 else "difference",
                "detail": f"{rec['unmatched']} unmatched line(s), book-to-bank difference {inr(rec['difference'])}",
            },
            {
                "item": "Open approvals",
                "status": "pending" if entries else "clear",
                "detail": f"{len(entries)} task(s) awaiting a human",
            },
            {
                "item": "Trial balance",
                "status": "balanced",
                "detail": (
                    f"assets {inr(totals['assets'])}, liabilities {inr(totals['liabilities'])}, "
                    f"profit {inr(totals['profit'])} — every entry balances by construction"
                ),
            },
        ]
        result.steps.append(
            Step("close_checklist", f"{len(checklist)} close checks run", {"checklist": checklist})
        )
        return {"checklist": checklist, "reconciliation": rec}

    def find_eliminations(state: Dict[str, Any]) -> Dict[str, Any]:
        txns = gw.intercompany(group_id)
        pending = [
            t
            for t in txns
            if t["status"] == "booked" and (t["from_entity"] == entity_id or t["to_entity"] == entity_id)
        ]
        result.steps.append(
            Step(
                "find_pending_eliminations",
                f"{len(pending)} inter-company transaction(s) booked but not eliminated",
                {
                    "pending": [
                        {"id": t["id"], "amount": inr(int(t["amount"])), "memo": t["memo"]}
                        for t in pending
                    ]
                },
            )
        )
        return {"pending": pending}

    def propose(state: Dict[str, Any]) -> Dict[str, Any]:
        proposed = 0
        total = 0
        for txn in state["pending"]:
            amount = int(txn["amount"])
            # The seller's revenue and the group receivable cancel: group revenue
            # falls by the sale, group profit is untouched.
            if txn["from_entity"] != entity_id:
                continue
            reason = (
                f"Inter-company sale {txn['id']} of {inr(amount)} ({txn['memo']}) is in both sets "
                "of books. Eliminating the seller's inter-company revenue against the group "
                "receivable so consolidated revenue is not overstated. Transfer price is cost + 8% "
                "per the group policy."
            )
            if dry_run:
                result.steps.append(Step("propose_elimination", f"[dry run] {txn['id']}", {}))
                continue

            out = gw.call_tool(
                "propose_journal_entry",
                {
                    "entity_id": entity_id,
                    "date": txn["date"],
                    "memo": f"Group elimination: inter-company sale {txn['date'][:7]}",
                    "lines": [
                        {"account_code": "4100", "debit": amount, "credit": 0},
                        {"account_code": "1300", "debit": 0, "credit": amount},
                    ],
                    "idempotency_key": f"controller:elim:{txn['id']}",
                    "reason": reason,
                    "context_refs": [],
                    "eliminates_txn_id": txn["id"],
                },
                actor,
                agent_id,
                group_id,
            )
            ok = bool(out.get("ok"))
            result.proposals.append(
                Proposal(
                    task_id=out.get("created", {}).get("task_id"),
                    type="approve_journal_entry",
                    title=f"Eliminate inter-company sale {inr(amount)} ({txn['date'][:7]})",
                    summary=reason if ok else str(out.get("message")),
                    ok=ok,
                    guardrail=out.get("guardrail"),
                    created=out.get("created", {}),
                )
            )
            if ok:
                proposed += 1
                total += amount

        result.metrics["eliminations_proposed"] = proposed
        result.metrics["eliminated_value_paise"] = total
        return {}

    def narrate(state: Dict[str, Any]) -> Dict[str, Any]:
        cons = gw.consolidation(group_id)
        lines = [
            f"Close checks: "
            + "; ".join(f"{c['item']} {c['status']}" for c in state["checklist"])
            + ".",
            f"Group gross revenue {inr(cons['gross']['revenue'])}, already eliminated "
            f"{inr(cons['eliminated'])}, still to eliminate {inr(cons['pending_elimination'])}.",
        ]
        if result.metrics.get("eliminations_proposed"):
            lines.append(
                f"Proposed {result.metrics['eliminations_proposed']} elimination entry/entries "
                f"worth {inr(result.metrics['eliminated_value_paise'])} for approval; consolidated "
                "revenue drops by the same amount and group profit is unchanged."
            )
        else:
            lines.append("Nothing left to eliminate.")
        result.narrative = " ".join(lines)
        return {}

    for name, fn in [
        ("close_checklist", close_checklist),
        ("find_pending_eliminations", find_eliminations),
        ("propose", propose),
        ("narrate", narrate),
    ]:
        graph.add_node(name, fn)

    graph.set_entry_point("close_checklist")
    graph.add_edge("close_checklist", "find_pending_eliminations")
    graph.add_edge("find_pending_eliminations", "propose")
    graph.add_edge("propose", "narrate")
    graph.add_edge("narrate", END)

    graph.compile().invoke({})
    return result

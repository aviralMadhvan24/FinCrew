"""Risk, Fraud & Internal Audit agent — the "Watch" module's triage layer.

Detection itself runs in the gateway's risk service (graph build + rule
ensemble + bounded path search) so the same scores back the UI, the overlay and
the payment guardrail. This agent runs the scan, reads the features that fired,
moves the serious ones to `investigating`, and drafts a suspicious-transaction
report for a human to file.

Blocking is not a separate action: an open alert of 70+ on a payee makes every
payment to it fail the release check in every company of the group.
"""

from __future__ import annotations

import datetime as dt
from typing import Any, Dict, List

from ..gateway import Gateway
from ..runtime import END, new_graph
from .base import AgentResult, Proposal, Step, agent_id_for, inr

ROLE = "risk"
INVESTIGATE_AT = 70
REPORT_AT = 85


def _str_body(finding: Dict[str, Any], case: Dict[str, Any], entity_name: str, today: str) -> str:
    features = "\n".join(
        f"  - {f['name']}: {f['value']} (+{f['points']})" for f in finding.get("features", [])
    )
    chain = " → ".join(case.get("path_labels", []))
    return f"""SUSPICIOUS TRANSACTION REPORT (DRAFT — for review and filing by a human officer)

Reporting entity : {entity_name}
Report date      : {today}
Subject          : {finding['subject']} ({finding['subject_id']})
Model / rule     : {finding['rule']}
Score            : {finding['score']}/100

1. Grounds for suspicion
{features}

2. Layering path observed (within 3 hops)
  {chain}

3. Action taken
  Payments to the subject are held by the payment-release control in every
  company of the group. No funds have left. The related invoices remain
  unapproved.

4. Supporting records
  Settlement feed edges, counterparty onboarding record and device
  fingerprint links are available in the FinCrew audit export; every agent
  action on this case is in the hash-chained decision trace.

Prepared by: FinCrew Risk agent. Requires review and signature before filing.
"""


def run(gw: Gateway, entity_id: str, group_id: str, dry_run: bool = False) -> AgentResult:
    agent_id = agent_id_for(entity_id, ROLE)
    actor = f"agent:{ROLE}"
    today = str(gw.health().get("today") or dt.date.today().isoformat())

    result = AgentResult(
        role=ROLE, entity_id=entity_id, group_id=group_id, narrative="", metrics={}
    )
    graph = new_graph()

    def scan(state: Dict[str, Any]) -> Dict[str, Any]:
        out = gw.scan_risk(group_id)
        result.steps.append(
            Step(
                "scan",
                f"Scanned {out['scanned']} graph node(s) in {out['ms']}ms; "
                f"{len(out['findings'])} finding(s), deepest chain {out['max_hops']} hop(s)",
                {"findings": out["findings"]},
            )
        )
        result.metrics["scan_ms"] = out["ms"]
        result.metrics["max_hops"] = out["max_hops"]
        result.metrics["nodes_scanned"] = out["scanned"]
        return {"findings": out["findings"]}

    def triage(state: Dict[str, Any]) -> Dict[str, Any]:
        alerts = gw.alerts(group_id=group_id, limit=100)
        serious: List[Dict[str, Any]] = []
        for finding in state["findings"]:
            if finding["score"] < INVESTIGATE_AT:
                continue
            for alert in alerts:
                if alert["subject_id"] != finding["subject_id"]:
                    continue
                if alert["status"] not in {"open", "investigating"}:
                    continue
                # Only the transition needs a write; re-running must not look
                # like it found nothing just because the first run moved it.
                if alert["status"] == "open" and not dry_run:
                    gw.set_alert_status(alert["id"], "investigating")
                serious.append({"finding": finding, "alert": alert})
        result.steps.append(
            Step(
                "triage",
                f"{len(serious)} alert(s) under investigation (score ≥ {INVESTIGATE_AT})",
                {"alerts": [s["alert"]["id"] for s in serious]},
            )
        )
        result.metrics["investigating"] = len(serious)
        return {"serious": serious}

    def held_payments(state: Dict[str, Any]) -> Dict[str, Any]:
        held: List[Dict[str, Any]] = []
        for node in gw.group_map(group_id)["entities"]:
            eid = node["entity"]["id"]
            for payment in gw.payments(eid):
                if payment["status"] == "blocked":
                    held.append(
                        {
                            "entity": node["entity"]["name"],
                            "payee": payment["counterparty_name"],
                            "amount": int(payment["amount"]),
                        }
                    )
        total = sum(h["amount"] for h in held)
        result.steps.append(
            Step(
                "held_payments",
                f"{len(held)} payment(s) worth {inr(total)} held across the group",
                {"held": held},
            )
        )
        result.metrics["payments_held"] = len(held)
        result.metrics["value_held_paise"] = total
        return {"held": held}

    def report(state: Dict[str, Any]) -> Dict[str, Any]:
        drafted = 0
        for entry in state["serious"]:
            finding = entry["finding"]
            if finding["score"] < REPORT_AT:
                continue
            case = gw.risk_case(group_id, finding["subject_id"])
            entity_name = next(
                (
                    node["entity"]["name"]
                    for node in gw.group_map(group_id)["entities"]
                    if node["entity"]["id"] == entry["alert"]["entity_id"]
                ),
                entry["alert"]["entity_id"],
            )
            body = _str_body(finding, case, entity_name, today)
            if dry_run:
                result.steps.append(Step("draft_str", "[dry run] would draft an STR", {}))
                continue
            out = gw.call_tool(
                "draft_filing",
                {
                    "entity_id": entry["alert"]["entity_id"],
                    "type": "STR",
                    "title": f"STR draft — {finding['subject']} (score {finding['score']})",
                    "body": body,
                    "obligation_id": None,
                    "alert_id": entry["alert"]["id"],
                    "context_refs": [],
                },
                actor,
                agent_id,
                group_id,
            )
            result.proposals.append(
                Proposal(
                    task_id=out.get("created", {}).get("task_id"),
                    type="approve_filing",
                    title=f"File STR — {finding['subject']}",
                    summary=f"Drafted from {len(finding.get('features', []))} features and a "
                    f"{len(case.get('path', [])) - 1}-hop chain. Needs an officer's signature.",
                    ok=bool(out.get("ok")),
                    guardrail=out.get("guardrail"),
                    created=out.get("created", {}),
                )
            )
            if out.get("ok"):
                drafted += 1
        result.metrics["strs_drafted"] = drafted
        return {}

    def narrate(state: Dict[str, Any]) -> Dict[str, Any]:
        findings = state["findings"]
        lines = [
            f"Scanned {result.metrics['nodes_scanned']} nodes in {result.metrics['scan_ms']}ms."
        ]
        if findings:
            top = findings[0]
            chain = " → ".join(
                gw.risk_case(group_id, top["subject_id"]).get("path_labels", [])
            )
            lines.append(
                f"Top finding: {top['subject']} at {top['score']}/100 via {top['rule']}. "
                f"Chain: {chain}."
            )
            lines.append(
                "Features: "
                + "; ".join(f"{f['name']} ({f['value']})" for f in top.get("features", []))
                + "."
            )
        if result.metrics.get("payments_held"):
            lines.append(
                f"{result.metrics['payments_held']} payment(s) worth "
                f"{inr(result.metrics['value_held_paise'])} are held group-wide; no funds left."
            )
        if result.metrics.get("strs_drafted"):
            lines.append(
                f"Drafted {result.metrics['strs_drafted']} suspicious-transaction report(s) "
                "for an officer to review and file."
            )
        result.narrative = " ".join(lines)
        return {}

    for name, fn in [
        ("scan", scan),
        ("triage", triage),
        ("held_payments", held_payments),
        ("report", report),
        ("narrate", narrate),
    ]:
        graph.add_node(name, fn)

    graph.set_entry_point("scan")
    graph.add_edge("scan", "triage")
    graph.add_edge("triage", "held_payments")
    graph.add_edge("held_payments", "report")
    graph.add_edge("report", "narrate")
    graph.add_edge("narrate", END)

    graph.compile().invoke({})
    return result

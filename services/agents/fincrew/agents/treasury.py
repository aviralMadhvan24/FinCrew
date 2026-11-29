"""Treasury agent.

Daily cash across banks and companies, a 13-week forecast per entity, and the
one judgement that matters for a group: if one company is short while its
sibling is sitting on idle cash, propose an inter-company loan with a draft
agreement for the CA — instead of letting the short company raise expensive
outside money.
"""

from __future__ import annotations

import datetime as dt
from typing import Any, Dict, List

from ..gateway import Gateway
from ..runtime import END, new_graph
from .base import AgentResult, Proposal, Step, agent_id_for, citation, inr

ROLE = "treasury"
WEEKS = 13
# Keep one month of burn as a floor; dipping below that is a shortfall.
BUFFER_MONTHS = 1.0
# Cash above this many months of spend in a profitable entity is idle.
IDLE_MONTHS = 6.0


def _weekly_net(monthly_profit: float) -> float:
    return monthly_profit / (52 / 12)


def run(gw: Gateway, entity_id: str, group_id: str, dry_run: bool = False) -> AgentResult:
    agent_id = agent_id_for(entity_id, ROLE)
    actor = f"agent:{ROLE}"
    today = str(gw.health().get("today") or dt.date.today().isoformat())

    result = AgentResult(
        role=ROLE, entity_id=entity_id, group_id=group_id, narrative="", metrics={}
    )
    graph = new_graph()

    def load(state: Dict[str, Any]) -> Dict[str, Any]:
        group = gw.group_map(group_id)
        positions: List[Dict[str, Any]] = []
        for node in group["entities"]:
            eid = node["entity"]["id"]
            series = gw.series(eid)
            recent = series[-3:] if series else []
            avg_profit = sum(p["profit"] for p in recent) / len(recent) if recent else 0
            monthly_spend = (
                sum(p["expenses"] for p in recent) / len(recent) if recent else 0
            )
            bank = gw.bank(eid)
            scheduled = [
                p
                for p in gw.payments(eid)
                if p["status"] in {"scheduled", "approved"} and p["scheduled_for"] >= today
            ]
            positions.append(
                {
                    "entity_id": eid,
                    "name": node["entity"]["name"],
                    "cash": node["cash"],
                    "runway_months": node["runway_months"],
                    "avg_monthly_profit": avg_profit,
                    "avg_monthly_spend": monthly_spend,
                    "banks": bank["accounts"],
                    "scheduled_outflow": sum(int(p["amount"]) for p in scheduled),
                }
            )
        result.steps.append(
            Step(
                "load_positions",
                f"Cash across {len(positions)} companies and "
                f"{sum(len(p['banks']) for p in positions)} bank accounts",
                {
                    p["name"]: {
                        "cash": inr(p["cash"]),
                        "runway_months": p["runway_months"],
                        "scheduled_outflow": inr(p["scheduled_outflow"]),
                    }
                    for p in positions
                },
            )
        )
        return {"positions": positions, "group": group}

    def forecast(state: Dict[str, Any]) -> Dict[str, Any]:
        forecasts: Dict[str, Any] = {}
        for position in state["positions"]:
            weekly = _weekly_net(position["avg_monthly_profit"])
            # Scheduled payables land in the first two weeks.
            curve = []
            cash = float(position["cash"])
            for week in range(1, WEEKS + 1):
                cash += weekly
                if week == 1:
                    cash -= position["scheduled_outflow"] * 0.6
                elif week == 2:
                    cash -= position["scheduled_outflow"] * 0.4
                curve.append({"week": week, "cash": round(cash)})
            floor = position["avg_monthly_spend"] * BUFFER_MONTHS
            breach = next((p for p in curve if p["cash"] < floor), None)
            forecasts[position["entity_id"]] = {
                "curve": curve,
                "floor": round(floor),
                "trough": min(p["cash"] for p in curve),
                "breach_week": breach["week"] if breach else None,
            }
        result.steps.append(
            Step(
                "forecast_13w",
                "13-week cash forecast built from the last three closed months",
                {
                    eid: {
                        "trough": inr(f["trough"]),
                        "floor": inr(f["floor"]),
                        "breach_week": f["breach_week"],
                    }
                    for eid, f in forecasts.items()
                },
            )
        )
        return {"forecasts": forecasts}

    def plan(state: Dict[str, Any]) -> Dict[str, Any]:
        positions = {p["entity_id"]: p for p in state["positions"]}
        borrowers = []
        lenders = []
        for eid, f in state["forecasts"].items():
            position = positions[eid]
            short = f["breach_week"] is not None or (
                position["runway_months"] is not None and position["runway_months"] < 9
            )
            if short:
                need = max(f["floor"] - f["trough"], position["avg_monthly_spend"] * 2)
                borrowers.append({"position": position, "need": round(need), "forecast": f})
            elif position["avg_monthly_profit"] > 0:
                idle = position["cash"] - position["avg_monthly_spend"] * IDLE_MONTHS
                if idle > 0:
                    lenders.append({"position": position, "idle": round(idle)})

        borrowers.sort(key=lambda b: -b["need"])
        lenders.sort(key=lambda candidate: -candidate["idle"])
        result.steps.append(
            Step(
                "assess",
                f"{len(borrowers)} company needing cash, {len(lenders)} with idle cash",
                {
                    "borrowers": [
                        {"name": b["position"]["name"], "need": inr(b["need"])} for b in borrowers
                    ],
                    "lenders": [
                        {"name": c["position"]["name"], "idle": inr(c["idle"])} for c in lenders
                    ],
                },
            )
        )
        return {"borrowers": borrowers, "lenders": lenders}

    def propose(state: Dict[str, Any]) -> Dict[str, Any]:
        if not state["borrowers"] or not state["lenders"]:
            result.metrics["loans_proposed"] = 0
            return {}

        borrower = state["borrowers"][0]
        lender = state["lenders"][0]
        # Round to the nearest lakh; nobody lends ₹37,41,208.
        amount = min(borrower["need"], lender["idle"])
        amount = int(round(amount / 10_000_000) * 10_000_000) or 10_000_000

        context = gw.search_context(
            group_id,
            "inter-company loan facility board approval interest rate",
            entity_id=borrower["position"]["entity_id"],
            role=ROLE,
            limit=5,
        )
        refs = [item["id"] for item in context]
        for item in context:
            result.citations.append(citation(item))

        breach = borrower["forecast"]["breach_week"]
        reason = (
            f"{borrower['position']['name']} has {inr(borrower['position']['cash'])} on hand and "
            + (
                f"its 13-week forecast dips below the one-month floor in week {breach}. "
                if breach
                else f"a runway of {borrower['position']['runway_months']} months. "
            )
            + f"{lender['position']['name']} is profitable with {inr(lender['idle'])} above a "
            "six-month spend buffer. An inter-company facility is cheaper than outside money and "
            "keeps the cash inside the group."
        )

        if dry_run:
            result.metrics["loans_proposed"] = 0
            result.steps.append(Step("propose_loan", "[dry run] would propose a facility", {}))
            return {}

        out = gw.call_tool(
            "propose_intercompany_loan",
            {
                "from_entity": lender["position"]["entity_id"],
                "to_entity": borrower["position"]["entity_id"],
                "amount": amount,
                "date": today,
                "memo": f"Working capital facility, 6 months at 9% p.a.",
                "reason": reason,
                "idempotency_key": f"treasury:{lender['position']['entity_id']}:{borrower['position']['entity_id']}:{today}",
                "context_refs": refs,
            },
            actor,
            agent_id,
            group_id,
        )
        result.proposals.append(
            Proposal(
                task_id=out.get("created", {}).get("task_id"),
                type="approve_intercompany_loan",
                title=f"Inter-company loan {inr(amount)} from {lender['position']['name']} to {borrower['position']['name']}",
                summary=reason,
                ok=bool(out.get("ok")),
                guardrail=out.get("guardrail"),
                created=out.get("created", {}),
            )
        )
        result.metrics["loans_proposed"] = 1 if out.get("ok") else 0
        result.metrics["loan_amount_paise"] = amount
        return {}

    def narrate(state: Dict[str, Any]) -> Dict[str, Any]:
        lines = []
        for position in state["positions"]:
            f = state["forecasts"][position["entity_id"]]
            lines.append(
                f"{position['name']}: {inr(position['cash'])} across "
                f"{len(position['banks'])} account(s), 13-week trough {inr(f['trough'])}"
                + (f", breaching the floor in week {f['breach_week']}" if f["breach_week"] else "")
                + "."
            )
        group_cash = sum(p["cash"] for p in state["positions"])
        lines.insert(0, f"Group cash {inr(group_cash)}.")
        if result.metrics.get("loans_proposed"):
            lines.append(
                f"Proposed an inter-company facility of "
                f"{inr(result.metrics['loan_amount_paise'])} with a draft agreement for CA review."
            )
        else:
            lines.append("No inter-company funding needed this week.")
        result.narrative = " ".join(lines)
        result.metrics["group_cash_paise"] = group_cash
        return {}

    for name, fn in [
        ("load_positions", load),
        ("forecast", forecast),
        ("assess", plan),
        ("propose", propose),
        ("narrate", narrate),
    ]:
        graph.add_node(name, fn)

    graph.set_entry_point("load_positions")
    graph.add_edge("load_positions", "forecast")
    graph.add_edge("forecast", "assess")
    graph.add_edge("assess", "propose")
    graph.add_edge("propose", "narrate")
    graph.add_edge("narrate", END)

    graph.compile().invoke({})
    return result

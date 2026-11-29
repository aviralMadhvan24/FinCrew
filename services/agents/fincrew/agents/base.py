"""Shared shape for every role agent."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

from ..llm import engine_name
from ..runtime import runtime_name


def inr(paise: int) -> str:
    """₹1,23,456.78 — Indian grouping, for narratives and task titles."""
    negative = paise < 0
    whole, frac = divmod(abs(int(paise)), 100)
    digits = str(whole)
    if len(digits) > 3:
        grouped = digits[:-3]
        last3 = digits[-3:]
        parts = []
        while len(grouped) > 2:
            parts.insert(0, grouped[-2:])
            grouped = grouped[:-2]
        if grouped:
            parts.insert(0, grouped)
        body = ",".join(parts + [last3])
    else:
        body = digits
    return f"{'-' if negative else ''}₹{body}.{frac:02d}"


@dataclass
class Step:
    """One thing the agent did, in order. This is what the room view shows."""

    node: str
    summary: str
    detail: Dict[str, Any] = field(default_factory=dict)


@dataclass
class Proposal:
    task_id: Optional[str]
    type: str
    title: str
    summary: str
    ok: bool
    guardrail: Optional[str] = None
    created: Dict[str, str] = field(default_factory=dict)


@dataclass
class AgentResult:
    role: str
    entity_id: str
    group_id: str
    narrative: str
    steps: List[Step] = field(default_factory=list)
    proposals: List[Proposal] = field(default_factory=list)
    citations: List[Dict[str, Any]] = field(default_factory=list)
    metrics: Dict[str, Any] = field(default_factory=dict)
    warnings: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "role": self.role,
            "entity_id": self.entity_id,
            "group_id": self.group_id,
            "engine": engine_name(),
            "runtime": runtime_name(),
            "narrative": self.narrative,
            "steps": [{"node": s.node, "summary": s.summary, "detail": s.detail} for s in self.steps],
            "proposals": [
                {
                    "task_id": p.task_id,
                    "type": p.type,
                    "title": p.title,
                    "summary": p.summary,
                    "ok": p.ok,
                    "guardrail": p.guardrail,
                    "created": p.created,
                }
                for p in self.proposals
            ],
            "citations": self.citations,
            "metrics": self.metrics,
            "warnings": self.warnings,
        }


def agent_id_for(entity_id: str, role: str) -> str:
    """ent_motors + ap -> ag_motors_ap, matching the seeded agent rows."""
    return f"ag_{entity_id.replace('ent_', '')}_{role}"


def citation(item: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "ref": item["id"],
        "title": item["title"],
        "kind": item["kind"],
        "scope": f"{item['scope']}:{item['scope_id']}",
    }

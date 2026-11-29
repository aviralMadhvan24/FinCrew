"""Role agents. Real ones orchestrate typed tool calls; the rest are read-only."""

from __future__ import annotations

from typing import Any, Dict, Optional

from ..gateway import Gateway
from . import ap, controller, mocks, treasury, watch
from .base import AgentResult

REAL_AGENTS = {
    "ap": ap.run,
    "treasury": treasury.run,
    "controller": controller.run,
    "risk": watch.run,
}

ALL_ROLES = [
    "cfo",
    "controller",
    "accountant",
    "ap",
    "ar",
    "treasury",
    "fpa",
    "tax",
    "payroll",
    "compliance",
    "risk",
    "procurement",
    "ir",
]


def run_agent(
    gw: Gateway,
    role: str,
    entity_id: str,
    group_id: str,
    dry_run: bool = False,
) -> AgentResult:
    if role in REAL_AGENTS:
        return REAL_AGENTS[role](gw, entity_id, group_id, dry_run)
    if role in mocks.READ_ONLY_ROLES:
        return mocks.run(gw, role, entity_id, group_id)
    raise KeyError(f"unknown role {role!r}")

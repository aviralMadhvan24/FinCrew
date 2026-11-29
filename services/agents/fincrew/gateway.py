"""Client for the FinCrew gateway.

The agent service holds no database connection on purpose. Reads go through the
gateway's API; writes go through its typed tools, where the guardrails, the
idempotency keys and the hash-chained audit trail live. If an agent wants to do
something there is no tool for, it cannot do it — which is the point.
"""

from __future__ import annotations

import os
from typing import Any, Dict, List, Optional

import httpx

DEFAULT_TIMEOUT = 20.0


def gateway_url() -> str:
    return os.environ.get("GATEWAY_URL", "http://localhost:4000").rstrip("/")


class GatewayError(RuntimeError):
    pass


class Gateway:
    def __init__(self, base_url: Optional[str] = None, timeout: float = DEFAULT_TIMEOUT) -> None:
        self.base_url = (base_url or gateway_url()).rstrip("/")
        self._client = httpx.Client(timeout=timeout)

    # ---------------------------------------------------------------- plumbing

    def _get(self, path: str, params: Optional[Dict[str, Any]] = None) -> Any:
        res = self._client.get(f"{self.base_url}{path}", params=params)
        if res.status_code >= 400:
            raise GatewayError(f"GET {path} -> {res.status_code}: {res.text[:300]}")
        return res.json()

    def _post(self, path: str, body: Dict[str, Any]) -> Any:
        res = self._client.post(f"{self.base_url}{path}", json=body)
        # 409 carries a guardrail refusal, which is a real answer, not a failure.
        if res.status_code >= 400 and res.status_code != 409:
            raise GatewayError(f"POST {path} -> {res.status_code}: {res.text[:300]}")
        return res.json()

    def close(self) -> None:
        self._client.close()

    # ------------------------------------------------------------------- reads

    def health(self) -> Dict[str, Any]:
        return self._get("/api/health")

    def group_map(self, group_id: str) -> Dict[str, Any]:
        return self._get(f"/api/map/group/{group_id}")

    def entity_map(self, entity_id: str) -> Dict[str, Any]:
        return self._get(f"/api/map/entity/{entity_id}")

    def invoices(self, entity_id: str, direction: str = "payable") -> List[Dict[str, Any]]:
        return self._get("/api/invoices", {"entity_id": entity_id, "direction": direction})

    def payments(self, entity_id: str) -> List[Dict[str, Any]]:
        return self._get("/api/payments", {"entity_id": entity_id})

    def counterparties(self, group_id: str) -> List[Dict[str, Any]]:
        return self._get(f"/api/counterparties/{group_id}")

    def counterparty(self, cp_id: str) -> Dict[str, Any]:
        return self._get(f"/api/counterparty/{cp_id}")

    def tasks(self, **filters: Any) -> List[Dict[str, Any]]:
        return self._get("/api/tasks", {k: v for k, v in filters.items() if v is not None})

    def alerts(self, **filters: Any) -> List[Dict[str, Any]]:
        return self._get("/api/risk/alerts", {k: v for k, v in filters.items() if v is not None})

    def consolidation(self, group_id: str) -> Dict[str, Any]:
        return self._get(f"/api/ledger/consolidation/{group_id}")

    def totals(self, entity_id: str) -> Dict[str, Any]:
        return self._get(f"/api/ledger/totals/{entity_id}")

    def series(self, entity_id: str) -> List[Dict[str, Any]]:
        return self._get(f"/api/ledger/series/{entity_id}")

    def reconciliation(self, entity_id: str) -> Dict[str, Any]:
        return self._get(f"/api/ledger/reconciliation/{entity_id}")

    def intercompany(self, group_id: str) -> List[Dict[str, Any]]:
        return self._get(f"/api/ledger/intercompany/{group_id}")

    def budgets(self, entity_id: str) -> List[Dict[str, Any]]:
        return self._get(f"/api/budgets/{entity_id}")

    def obligations(self, entity_id: str) -> List[Dict[str, Any]]:
        return self._get(f"/api/obligations/{entity_id}")

    def bank(self, entity_id: str) -> Dict[str, Any]:
        return self._get(f"/api/bank/{entity_id}")

    def risk_case(self, group_id: str, subject_id: str) -> Dict[str, Any]:
        return self._get(f"/api/risk/case/{group_id}/{subject_id}")

    def agents_catalog(self, group_id: str) -> Dict[str, Any]:
        return self._get("/api/agents/catalog", {"group_id": group_id})

    # ------------------------------------------------------------------ writes

    def scan_risk(self, group_id: str) -> Dict[str, Any]:
        return self._post(f"/api/risk/scan/{group_id}", {})

    def set_alert_status(self, alert_id: str, status: str) -> Dict[str, Any]:
        return self._post(f"/api/risk/alerts/{alert_id}/status", {"status": status})

    def search_context(
        self,
        group_id: str,
        query: str,
        entity_id: Optional[str] = None,
        role: Optional[str] = None,
        limit: int = 8,
    ) -> List[Dict[str, Any]]:
        out = self._post(
            "/api/agents/context/search",
            {
                "group_id": group_id,
                "query": query,
                "entity_id": entity_id,
                "role": role,
                "limit": limit,
            },
        )
        return out.get("items", [])

    def call_tool(
        self,
        tool: str,
        payload: Dict[str, Any],
        actor: str,
        agent_id: str,
        group_id: str,
    ) -> Dict[str, Any]:
        """The only way an agent writes anything."""
        return self._post(
            f"/api/agents/tools/{tool}",
            {"actor": actor, "agent_id": agent_id, "group_id": group_id, "input": payload},
        )

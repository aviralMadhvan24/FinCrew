"""FinCrew agent service.

    uvicorn main:app --port 8000 --reload

Endpoints
    GET  /health                     what is wired up (LLM, graph runtime, gateway)
    POST /agents/{role}/run          run one role agent for one company
    POST /agents/run-all             run the four real agents across the group
    POST /ask                        Ask Finance, scoped to the level asked from
    POST /docai/extract              Doc AI on one invoice, for the review screen

The service holds no database connection: reads come from the gateway's API and
writes go through its typed tools, which is where the guardrails live.
"""

from __future__ import annotations

import os
from typing import Any, Dict, List, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from fincrew import llm
from fincrew.agents import ALL_ROLES, REAL_AGENTS, run_agent
from fincrew.agents.ask import ask as ask_finance
from fincrew.docai import extract, extract_invoice
from fincrew.gateway import Gateway, GatewayError
from fincrew.runtime import runtime_name

load_dotenv()
load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), "..", "..", ".env"))

app = FastAPI(title="FinCrew Agents", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def gw() -> Gateway:
    return Gateway()


class RunRequest(BaseModel):
    entity_id: str
    group_id: str = "grp_rishi"
    actor: str = "founder@fincrew.dev"
    dry_run: bool = False


class RunAllRequest(BaseModel):
    group_id: str = "grp_rishi"
    actor: str = "founder@fincrew.dev"
    dry_run: bool = False
    roles: Optional[List[str]] = None


class AskRequest(BaseModel):
    question: str = Field(min_length=1)
    group_id: str = "grp_rishi"
    entity_id: Optional[str] = None
    role: Optional[str] = None
    actor: str = "founder@fincrew.dev"


class ExtractRequest(BaseModel):
    invoice_id: Optional[str] = None
    entity_id: Optional[str] = None
    text: Optional[str] = None


@app.get("/health")
def health() -> Dict[str, Any]:
    client = gw()
    gateway_state: Dict[str, Any]
    try:
        gateway_state = {"reachable": True, "detail": client.health()}
    except Exception as err:  # gateway down is a normal state to report
        gateway_state = {"reachable": False, "error": str(err)}
    finally:
        client.close()
    return {
        "ok": True,
        "engine": llm.engine_name(),
        "model": llm.model_name(),
        "graph_runtime": runtime_name(),
        "real_agents": sorted(REAL_AGENTS),
        "read_only_agents": sorted(set(ALL_ROLES) - set(REAL_AGENTS)),
        "gateway": gateway_state,
    }


@app.post("/agents/{role}/run")
def run_role(role: str, req: RunRequest) -> Dict[str, Any]:
    if role not in ALL_ROLES:
        raise HTTPException(status_code=404, detail=f"unknown role {role}")
    client = gw()
    try:
        result = run_agent(client, role, req.entity_id, req.group_id, req.dry_run)
        return result.to_dict()
    except GatewayError as err:
        raise HTTPException(status_code=502, detail=f"gateway error: {err}") from err
    finally:
        client.close()


@app.post("/agents/run-all")
def run_all(req: RunAllRequest) -> Dict[str, Any]:
    """The demo's one-button run: every real agent, every company, in order.

    AP first so there is payment traffic to judge, then Controller and Treasury
    on the resulting positions, then Watch — which re-scans the graph and
    reports what its standing alerts held. Blocking does not depend on this
    order: an open alert refuses payments at proposal and at approval, whenever
    the scan that raised it happened.
    """
    client = gw()
    roles = req.roles or ["ap", "controller", "treasury", "risk"]
    try:
        group = client.group_map(req.group_id)
        entity_ids = [node["entity"]["id"] for node in group["entities"]]
        runs: List[Dict[str, Any]] = []
        for role in roles:
            for entity_id in entity_ids:
                if role in {"risk", "treasury"} and entity_id != entity_ids[0]:
                    # Group-wide by nature: running them once is enough.
                    continue
                runs.append(run_agent(client, role, entity_id, req.group_id, req.dry_run).to_dict())
        proposals = [p for run in runs for p in run["proposals"]]
        return {
            "runs": runs,
            "summary": {
                "agents_run": len(runs),
                "proposals": len(proposals),
                "approved_needed": len([p for p in proposals if p["ok"]]),
                "refused_by_guardrail": [
                    {"title": p["title"], "guardrail": p["guardrail"], "detail": p["summary"]}
                    for p in proposals
                    if not p["ok"]
                ],
            },
        }
    except GatewayError as err:
        raise HTTPException(status_code=502, detail=f"gateway error: {err}") from err
    finally:
        client.close()


@app.post("/ask")
def ask(req: AskRequest) -> Dict[str, Any]:
    client = gw()
    try:
        return ask_finance(
            client,
            req.question,
            req.group_id,
            entity_id=req.entity_id,
            role=req.role,
            actor=req.actor,
        )
    except GatewayError as err:
        raise HTTPException(status_code=502, detail=f"gateway error: {err}") from err
    finally:
        client.close()


@app.post("/docai/extract")
def docai_extract(req: ExtractRequest) -> Dict[str, Any]:
    if req.text:
        return extract(req.text, source_path="(inline)").to_dict()
    if not req.invoice_id or not req.entity_id:
        raise HTTPException(status_code=400, detail="pass text, or invoice_id with entity_id")
    client = gw()
    try:
        invoices = client.invoices(req.entity_id, "payable") + client.invoices(
            req.entity_id, "receivable"
        )
        invoice = next((i for i in invoices if i["id"] == req.invoice_id), None)
        if invoice is None:
            raise HTTPException(status_code=404, detail="unknown invoice")
        extraction = extract_invoice(invoice)
        if extraction is None:
            raise HTTPException(status_code=404, detail="no document on file for that invoice")
        return extraction.to_dict()
    finally:
        client.close()

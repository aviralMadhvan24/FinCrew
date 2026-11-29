"""Drives the five-minute demo over HTTP and prints what happened.

    python scripts/demo.py            # full run
    python scripts/demo.py --reseed   # reseed first, for a clean stage

Needs the gateway on :4000. The agent service on :8000 is used for the agent
runs and Ask Finance; without it those steps are reported as skipped rather than
faked.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

GATEWAY = "http://localhost:4000/api"
AGENTS = "http://localhost:8000"
REPO = Path(__file__).resolve().parents[1]


def call(url: str, body: object | None = None, timeout: int = 180) -> dict:
    request = urllib.request.Request(
        url,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"content-type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.load(response)
    except urllib.error.HTTPError as err:
        return json.load(err)
    except urllib.error.URLError as err:
        return {"__unreachable__": str(err)}


def rupees(paise: object) -> str:
    return f"₹{int(paise or 0) / 100:,.2f}"


def head(step: str, title: str) -> None:
    print(f"\n{'─' * 78}\n{step}  {title}\n{'─' * 78}")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--reseed", action="store_true", help="reseed the database first")
    args = parser.parse_args()

    if args.reseed:
        print("reseeding…")
        subprocess.run(["pnpm", "-C", "apps/gateway", "seed"], cwd=REPO, check=True, shell=True)

    health = call(f"{GATEWAY}/health")
    if health.get("__unreachable__"):
        print(f"The gateway is not running on :4000 ({health['__unreachable__']}).")
        print("Start it with: pnpm dev")
        return 1
    print(f"gateway ok · today {health['today']} · db {health['db']} · context {health['context_store']}")

    agents_up = not call(f"{AGENTS}/health").get("__unreachable__")
    if not agents_up:
        print("agent service not reachable on :8000 — agent runs and Ask Finance will be skipped")

    # ---------------------------------------------------------------- step 1
    head("1.", "The campus (L0)")
    group = call(f"{GATEWAY}/map/group/grp_rishi")
    for node in group["entities"]:
        runway = "profitable" if node["runway_months"] is None else f"{node['runway_months']} months"
        print(
            f"  {node['entity']['name']:24} cash {rupees(node['cash']):>18}  {runway:<12}"
            f"  {node['open_approvals']} to approve  {node['open_alerts']} alert(s)"
        )
    for link in group["links"]:
        print(
            f"  money link: {link['from_entity']} → {link['to_entity']} "
            f"{rupees(link['amount'])} over {link['count']} months ({link['type']})"
        )

    # ---------------------------------------------------------------- step 2
    head("2.", "A fact typed in chat at Motors Co")
    memory = call(
        f"{GATEWAY}/agents/context/memory",
        {
            "group_id": "grp_rishi",
            "scope": "entity",
            "scope_id": "ent_motors",
            "title": "Amara Cells early-payment discount",
            "body": "Battery vendor Amara Cells gives 2% off if paid within 10 days of the invoice date.",
            "source": "chat:motors-finance",
            "shareable": True,
            "actor": "founder@fincrew.dev",
        },
    )
    print(f"  {memory['message']}")
    print(f"  ids: {memory['created']}")

    # ---------------------------------------------------------------- step 3
    head("3.", "Every live agent runs")
    if not agents_up:
        print("  skipped: agent service not running")
    else:
        out = call(f"{AGENTS}/agents/run-all", {"group_id": "grp_rishi"})
        for run in out["runs"]:
            print(f"\n  {run['role'].upper()} @ {run['entity_id']}")
            print(f"    {run['narrative']}")
            for warning in run["warnings"]:
                print(f"    ! {warning}")
        print("\n  refused by guardrails:")
        for refusal in out["summary"]["refused_by_guardrail"]:
            print(f"    · {refusal['title']} → {refusal['guardrail']}")

    # ---------------------------------------------------------------- step 4
    head("4.", "Approving the discounted battery invoice")
    tasks = call(f"{GATEWAY}/tasks?group_id=grp_rishi&status=open")
    amara = next((task for task in tasks if "Amara" in task["title"]), None)
    if amara is None:
        print("  no Amara payment waiting (run step 3 with the agent service up)")
    else:
        print(f"  card:   {amara['title']}")
        print(f"  reason: {amara['payload'].get('reason', '')}")
        print(f"  maker:  {amara['maker']}")

        refused = call(
            f"{GATEWAY}/tasks/{amara['id']}/decision",
            {"decision": "approve", "actor": amara["maker"], "note": ""},
        )
        print(f"\n  the proposer tries to approve it → {refused['guardrail']}: {refused['message']}")

        before = call(f"{GATEWAY}/ledger/totals/ent_scooter")["cash"]
        done = call(
            f"{GATEWAY}/tasks/{amara['id']}/decision",
            {
                "decision": "approve",
                "actor": "founder@fincrew.dev",
                "note": "Approved to capture the 2% discount.",
            },
        )
        after = call(f"{GATEWAY}/ledger/totals/ent_scooter")["cash"]
        print(f"  the founder approves  → {done['message']}")
        print(f"  cash {rupees(before)} → {rupees(after)}  (moved {rupees(after - before)})")
        if done.get("effects", {}).get("entry_id"):
            entry = call(f"{GATEWAY}/map/item/entry/{done['effects']['entry_id']}")
            for line in entry.get("lines", []):
                side = f"Dr {rupees(line['debit'])}" if line["debit"] else f"Cr {rupees(line['credit'])}"
                account = line.get("account") or {}
                label = f"{account.get('code', '')} {account.get('name', line['account_id'])}"
                print(f"    {label:<28} {side}")

    # ---------------------------------------------------------------- step 5
    head("5.", "Ask Finance, scoped to Scooter Co")
    if not agents_up:
        print("  skipped: agent service not running")
    else:
        for question in [
            "What discount do we get from the battery vendor?",
            "Is there any fraud risk right now?",
            "Can we afford a ₹40 lakh battery order?",
        ]:
            answer = call(
                f"{AGENTS}/ask",
                {"question": question, "group_id": "grp_rishi", "entity_id": "ent_scooter"},
            )
            print(f"\n  Q: {question}")
            print(f"  A: {answer['answer']}")
            print(f"     cites {[c['ref'] for c in answer['citations']]} · engine {answer['engine']}")

    # ---------------------------------------------------------------- step 6
    head("6.", "The mule chain, and what it stopped")
    overlay = call(f"{GATEWAY}/map/overlay/grp_rishi/risk")
    for flow in [f for f in overlay["flows"] if f["kind"] == "mule"]:
        print(f"  {flow['label']}  {rupees(flow['amount'])}")
    held = []
    for node in group["entities"]:
        for payment in call(f"{GATEWAY}/payments?entity_id={node['entity']['id']}"):
            if payment["status"] == "blocked":
                held.append((node["entity"]["name"], payment["counterparty_name"], payment["amount"]))
    print(f"\n  payments held across the group: {len(held)}")
    for entity_name, payee, amount in held:
        print(f"    {entity_name}: {payee} {rupees(amount)} — not paid")

    # ---------------------------------------------------------------- step 7
    head("7.", "The numbers to close on")
    cons = call(f"{GATEWAY}/ledger/consolidation/grp_rishi")
    chain = call(f"{GATEWAY}/audit/verify")
    scan = call(f"{GATEWAY}/risk/scan/grp_rishi", {})
    print(f"  group cash                {rupees(cons['consolidated']['cash'])}")
    print(f"  revenue after eliminations {rupees(cons['consolidated']['revenue'])}")
    print(f"  eliminated / still to go   {rupees(cons['eliminated'])} / {rupees(cons['pending_elimination'])}")
    print(f"  mule ring found in         {scan['ms']}ms, {scan['max_hops']} hops")
    print(f"  audit chain                {'intact' if chain['ok'] else 'BROKEN at ' + str(chain['broken_at'])}, {chain['length']} rows")
    print(f"  tools replaced             5–8 → 1")
    return 0


if __name__ == "__main__":
    sys.exit(main())

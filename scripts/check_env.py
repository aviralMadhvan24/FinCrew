"""Validate the environment before running the stack.

    python scripts/check_env.py

Checks shape and consistency, never values: secrets are reported as a length and
a short fingerprint so two variables holding the same secret are visible without
printing either. Exits non-zero if something would misbehave at runtime.
"""

from __future__ import annotations

import hashlib
import io
import os
import re
import sys
from typing import Dict, List, Tuple

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GREEN, RED, YELLOW, DIM, BOLD, RESET = (
    "\033[32m", "\033[31m", "\033[33m", "\033[2m", "\033[1m", "\033[0m",
)

SECRETS = {"ANTHROPIC_API_KEY", "MEKO_API_KEY", "FINCREW_LLM_API_KEY"}

# Documented prefixes, so a key pasted into the wrong slot is caught.
KEY_SHAPES: Dict[str, Tuple[str, str]] = {
    "ANTHROPIC_API_KEY": ("sk-ant-", "an Anthropic key (sk-ant-...)"),
    "MEKO_API_KEY": ("mko_tkn_", "a Meko token (mko_tkn_...)"),
}

# Tokens seen in this machine's MCP config, which belong to the older Meko
# account. Fingerprints only — the values are never stored here.
OLD_MEKO_FINGERPRINTS = {"41b68c1438", "dcb0bc22a4"}


def fingerprint(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()[:10] if value else "-"


def read_env(path: str) -> Dict[str, str]:
    values: Dict[str, str] = {}
    if not os.path.isfile(path):
        return values
    for line in io.open(path, encoding="utf-8").read().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        values[key.strip()] = value.strip()
    return values


def main() -> int:
    problems: List[str] = []
    warnings: List[str] = []
    notes: List[str] = []

    root_env = os.path.join(ROOT, ".env")
    web_env = os.path.join(ROOT, "apps", "web", ".env.local")

    if not os.path.isfile(root_env):
        print(f"{RED}.env is missing.{RESET} Copy it: cp .env.example .env")
        return 1

    env = read_env(root_env)
    web = read_env(web_env)

    print(f"{BOLD}Root .env{RESET} {DIM}({root_env}){RESET}")
    for key, value in env.items():
        if key in SECRETS:
            shown = (
                f"SET  {len(value)} chars  fp {fingerprint(value)}" if value else "(blank)"
            )
        else:
            shown = value or "(blank = default)"
        print(f"  {key:28} {shown}")

    print(f"\n{BOLD}apps/web/.env.local{RESET}")
    if not web:
        problems.append("apps/web/.env.local is missing; the browser cannot reach the API")
    for key, value in web.items():
        print(f"  {key:28} {value}")

    # ---------------------------------------------------------------- secrets
    # Two different secrets must never hold the same value: it means one was
    # pasted into the wrong slot, and the wrong service will use it.
    by_value: Dict[str, List[str]] = {}
    for key in SECRETS:
        value = env.get(key, "")
        if value:
            by_value.setdefault(fingerprint(value), []).append(key)
    for fp, keys in by_value.items():
        if len(keys) > 1:
            problems.append(
                f"{' and '.join(sorted(keys))} hold the SAME value (fp {fp}). "
                "One of them has the wrong key pasted into it."
            )

    for key, (prefix, description) in KEY_SHAPES.items():
        value = env.get(key, "")
        if value and not value.startswith(prefix):
            problems.append(f"{key} is set but does not look like {description}")

    meko_key = env.get("MEKO_API_KEY", "")
    if meko_key and fingerprint(meko_key) in OLD_MEKO_FINGERPRINTS:
        problems.append(
            "MEKO_API_KEY is the older account's token; the account guard will refuse it"
        )

    # ------------------------------------------------------------------- LLM
    anthropic_key = env.get("ANTHROPIC_API_KEY", "")
    base = env.get("FINCREW_LLM_BASE_URL", "")
    llm_key = env.get("FINCREW_LLM_API_KEY", "")
    model = env.get("FINCREW_MODEL", "")

    if anthropic_key:
        engine = "claude"
        if "claude" not in model:
            problems.append(
                f"ANTHROPIC_API_KEY is set, so Claude takes priority, but "
                f"FINCREW_MODEL='{model}' is not a Claude model id"
            )
    elif base and llm_key:
        engine = "gemini" if "generativelanguage" in base else "openai-compatible"
        if "generativelanguage" in base:
            if not llm_key.startswith(("AIza", "AQ.")):
                problems.append(
                    "FINCREW_LLM_API_KEY does not look like a Google AI Studio key (AIza...)"
                )
            if "gemini" not in model:
                problems.append(
                    f"Gemini endpoint with FINCREW_MODEL='{model}'. Run "
                    "services/agents/llm_check.py to list usable model ids."
                )
    elif base:
        engine = "heuristic"
        notes.append("LLM base URL set with no key: deterministic path (safe, by design)")
    else:
        engine = "heuristic"
        notes.append("No LLM configured: deterministic path")

    if engine != "heuristic":
        notes.append(f"LLM engine will be '{engine}' using model '{model}'")

    # ------------------------------------------------------------------ Meko
    if meko_key:
        expected = env.get("MEKO_EXPECTED_ACCOUNT", "")
        if not expected:
            warnings.append(
                "MEKO_EXPECTED_ACCOUNT is empty: nothing guards against seeding the "
                "wrong Meko account"
            )
        else:
            notes.append(f"Meko key set; datapacks must belong to {expected}")
        if not env.get("MEKO_DATAPACKS"):
            notes.append("MEKO_DATAPACKS empty: run `pnpm meko:setup` to create and map them")
    else:
        notes.append("No Meko key: the built-in scoped context store is used")

    # ----------------------------------------------------------------- clock
    today = env.get("FINCREW_TODAY", "")
    web_today = web.get("NEXT_PUBLIC_FINCREW_TODAY", "")
    if today != web_today:
        problems.append(
            f"FINCREW_TODAY ({today or 'unset'}) != NEXT_PUBLIC_FINCREW_TODAY "
            f"({web_today or 'unset'}): the UI and the API would disagree about what is overdue"
        )
    if today and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", today):
        problems.append(f"FINCREW_TODAY='{today}' is not YYYY-MM-DD")

    # ----------------------------------------------------------------- wiring
    if env.get("AGENTS_URL") and env.get("GATEWAY_PORT"):
        if env["AGENTS_URL"].endswith(f":{env['GATEWAY_PORT']}"):
            problems.append("AGENTS_URL points at the gateway's own port")
    gateway_port = env.get("GATEWAY_PORT", "4000")
    if web.get("NEXT_PUBLIC_GATEWAY_URL") and gateway_port not in web["NEXT_PUBLIC_GATEWAY_URL"]:
        problems.append(
            f"NEXT_PUBLIC_GATEWAY_URL does not use GATEWAY_PORT={gateway_port}"
        )

    # ----------------------------------------------------------------- report
    print(f"\n{BOLD}Result{RESET}")
    for note in notes:
        print(f"  {DIM}note{RESET}    {note}")
    for warning in warnings:
        print(f"  {YELLOW}warn{RESET}    {warning}")
    for problem in problems:
        print(f"  {RED}PROBLEM{RESET} {problem}")

    if problems:
        print(f"\n  {RED}{len(problems)} problem(s). Fix these before running.{RESET}")
        return 1
    print(f"\n  {GREEN}Environment is consistent.{RESET}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

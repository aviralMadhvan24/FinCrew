"""Verify the configured LLM provider, and list the models the key can use.

    cd services/agents
    .venv/Scripts/python llm_check.py          # Windows
    .venv/bin/python llm_check.py              # macOS / Linux

Why this exists: free-tier model names change, and published lists disagree with
each other. Rather than guess, this asks your own key what it can run, then makes
one real call to prove the path works end to end. It prints the exact
FINCREW_MODEL line to paste into .env.

Nothing here writes to the ledger or to Meko; it only talks to the LLM provider.
"""

from __future__ import annotations

import os
import sys
import time
from typing import Any, Dict, List

from dotenv import load_dotenv

HERE = os.path.dirname(os.path.abspath(__file__))
load_dotenv(os.path.join(HERE, "..", "..", ".env"))
load_dotenv(os.path.join(HERE, ".env"))

from fincrew import llm  # noqa: E402  (must follow load_dotenv)

GREEN, RED, YELLOW, DIM, BOLD, RESET = (
    "\033[32m", "\033[31m", "\033[33m", "\033[2m", "\033[1m", "\033[0m",
)


def ok(text: str) -> None:
    print(f"  {GREEN}OK{RESET}   {text}")


def bad(text: str) -> None:
    print(f"  {RED}FAIL{RESET} {text}")


def warn(text: str) -> None:
    print(f"  {YELLOW}WARN{RESET} {text}")


def note(text: str) -> None:
    print(f"       {DIM}{text}{RESET}")


def head(text: str) -> None:
    print(f"\n{BOLD}{text}{RESET}")


# Models worth preferring when several are available: cheap, fast, and the ones
# free tiers actually serve. Matched as substrings, best first.
PREFERRED = ("flash-lite", "flash", "mini", "8b", "instant", "scout", "haiku")

# Names that are never a chat model for our purposes.
EXCLUDE = ("embedding", "embed", "aqa", "imagen", "veo", "tts", "whisper", "image")


def list_models(base: str, key: str) -> List[str]:
    """GET {base}/models — supported by Gemini's OpenAI layer, Groq, OpenRouter."""
    import httpx

    headers = {}
    if key:
        headers["authorization"] = f"Bearer {key}"
    with httpx.Client(timeout=30) as client:
        response = client.get(f"{base}/models", headers=headers)
        if response.status_code >= 400:
            raise RuntimeError(f"HTTP {response.status_code}: {response.text[:200]}")
        payload: Dict[str, Any] = response.json()

    rows = payload.get("data") or payload.get("models") or []
    names: List[str] = []
    for row in rows:
        name = row.get("id") or row.get("name") or ""
        # Gemini returns "models/gemini-2.5-flash"; strip the prefix.
        if name.startswith("models/"):
            name = name[len("models/") :]
        if name and not any(bad_word in name.lower() for bad_word in EXCLUDE):
            names.append(name)
    return sorted(set(names))


def suggest(models: List[str]) -> str | None:
    for hint in PREFERRED:
        for model in models:
            if hint in model.lower():
                return model
    return models[0] if models else None


def diagnose_gemini(key: str) -> None:
    """Separate a rejected credential from a transport problem."""
    import httpx

    base = "https://generativelanguage.googleapis.com"
    attempts = [
        ("query param ?key=", f"{base}/v1beta/models?key={key}", {}),
        ("header x-goog-api-key", f"{base}/v1beta/models", {"x-goog-api-key": key}),
        ("bearer on OpenAI layer", f"{base}/v1beta/openai/models", {"authorization": f"Bearer {key}"}),
    ]
    head("Diagnosis")
    statuses = []
    with httpx.Client(timeout=25) as client:
        for label, url, headers in attempts:
            try:
                response = client.get(url, headers=headers)
                statuses.append(response.status_code)
                detail = ""
                if response.status_code >= 400:
                    try:
                        detail = response.json()["error"].get("status", "")
                    except Exception:  # noqa: BLE001
                        detail = response.text[:60]
                print(f"       {label:24} HTTP {response.status_code} {detail}")
            except Exception as err:  # noqa: BLE001
                statuses.append(0)
                print(f"       {label:24} failed: {err}")

    if all(code == 401 for code in statuses):
        note("Rejected in every transport, so this is the credential, not the wiring.")
        note("Note: keys starting 'AQ.' ARE the current AI Studio format - the prefix")
        note("is not the problem. Likely causes, in order:")
        note("  1. the key was regenerated or deleted, so this copy is stale")
        note("  2. it was truncated when copied")
        note("  3. the Generative Language API is not enabled on its Google project")
        note("  4. the key has API or referrer restrictions set on it")
        note("Re-copy it from https://aistudio.google.com/apikey, then test with:")
        note('  curl "https://generativelanguage.googleapis.com/v1beta/models?key=YOUR_KEY"')
    elif any(200 <= code < 300 for code in statuses):
        note("At least one transport worked: the key is good but this endpoint shape")
        note("is not. Check FINCREW_LLM_BASE_URL ends with /v1beta/openai")
    elif any(code == 429 for code in statuses):
        note("Rate limited (429), not rejected. The key works; wait and retry.")

def main() -> int:
    head("1. What is configured")
    which = llm.provider()
    base = os.environ.get("FINCREW_LLM_BASE_URL", "").strip().rstrip("/")
    key = os.environ.get("FINCREW_LLM_API_KEY", "").strip()
    anthropic_key = os.environ.get("ANTHROPIC_API_KEY", "").strip()

    if anthropic_key:
        ok(f"ANTHROPIC_API_KEY is set ({len(anthropic_key)} chars, not printed)")
    if base:
        ok(f"FINCREW_LLM_BASE_URL = {base}")
    if key:
        ok(f"FINCREW_LLM_API_KEY is set ({len(key)} chars, not printed)")

    if which == "heuristic":
        if llm.configured_but_keyless():
            bad("A base URL is set but FINCREW_LLM_API_KEY is empty.")
            note("Until the key is filled in, agents run on the deterministic path.")
            note("For Gemini: get a key at https://aistudio.google.com/apikey")
        else:
            warn("No LLM configured — agents run on the deterministic path.")
            note("That is a supported mode: every number is still computed, not guessed.")
            note("To use Gemini's free tier, set in .env:")
            note("  FINCREW_LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai")
            note("  FINCREW_LLM_API_KEY=<key from https://aistudio.google.com/apikey>")
        return 1

    ok(f"provider resolved: {which}")
    ok(f"FINCREW_MODEL = {llm.default_model()}")

    if which == "claude":
        head("2. Live call")
        started = time.time()
        answer = llm.complete("Reply with exactly: ready", max_tokens=1200)
        if answer:
            ok(f"Claude replied in {int((time.time() - started) * 1000)} ms: {answer[:60]!r}")
            return 0
        bad("Claude did not answer. Check the key and the model id.")
        return 1

    head("2. Models this key can use")
    models: List[str] = []
    try:
        models = list_models(base, key)
        if models:
            ok(f"{len(models)} chat model(s) available")
            for model in models[:25]:
                marker = "  <- currently set" if model == llm.default_model() else ""
                print(f"       {model}{DIM}{marker}{RESET}")
            if len(models) > 25:
                note(f"... and {len(models) - 25} more")
        else:
            warn("the provider returned no usable chat models")
    except Exception as err:
        import httpx

        print(f"[llm] {which} call failed: {type(err).__name__}: {err}")

        if isinstance(err, httpx.TimeoutException):
            print("[llm] Diagnostic: request timed out.")
        elif isinstance(err, httpx.ConnectError):
            print("[llm] Diagnostic: connection failed.")

        print("[llm] Falling back to the deterministic path.")
        # main() returns an exit code: returning None here would exit 0 and make
        # a rejected key look like a pass, and would skip the diagnosis below.
        if which == "gemini":
            diagnose_gemini(key)
        return 1

    if models and llm.default_model() not in models:
        pick = suggest(models)
        warn(f"FINCREW_MODEL = {llm.default_model()!r} is not in this provider's list")
        if pick:
            note("Paste this into .env:")
            print(f"\n       {BOLD}FINCREW_MODEL={pick}{RESET}\n")

    head("3. Live call")
    started = time.time()
    # Enough headroom for a reasoning model to think *and* answer.
    answer = llm.complete(
        "Reply with exactly: ready",
        system="You are a test harness. Reply with one word.",
        max_tokens=1200,
    )
    elapsed = int((time.time() - started) * 1000)

    if answer:
        ok(f"{which} replied in {elapsed} ms: {answer[:80]!r}")
        head("Result")
        print(f"  {GREEN}Working. Restart the agent service and it will use {which}.{RESET}")
        note("Agent results and /health will report engine: " + which)
        return 0

    bad(f"{which} did not return text (took {elapsed} ms)")

    # A Gemini 401 is the most common failure here, and the cause is not what
    # the key looks like: Google's new AI Studio keys start with "AQ." and are
    # valid. Probe all three transports so "bad key" and "wrong transport" are
    # told apart instead of guessed at.
    if which == "gemini":
        diagnose_gemini(key)

    note("Common causes: wrong FINCREW_MODEL for this provider, a rate limit (429),")
    note("or a key from a different project. The call above printed the provider's")
    note("own error if it sent one.")
    note("Agents keep working meanwhile on the deterministic path.")
    return 1


if __name__ == "__main__":
    sys.exit(main())

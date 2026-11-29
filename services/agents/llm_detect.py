"""Work out which provider an API key belongs to, and print the config for it.

    cd services/agents
    .venv/Scripts/python llm_detect.py                 # tests the key in .env
    .venv/Scripts/python llm_detect.py <paste-a-key>   # tests a key you paste

Why: free-tier keys all look like opaque strings, provider docs move, and the
only authoritative answer is whether the provider accepts the key. This tries
each known provider's model-list endpoint with that provider's own auth style,
then prints the exact .env lines for whichever one answers.

It only ever makes read-only model-list calls, and never prints the key.
"""

from __future__ import annotations

import os
import sys
from typing import Dict, List, Optional, Tuple

from dotenv import load_dotenv

HERE = os.path.dirname(os.path.abspath(__file__))
load_dotenv(os.path.join(HERE, "..", "..", ".env"))
load_dotenv(os.path.join(HERE, ".env"))

GREEN, RED, YELLOW, DIM, BOLD, RESET = (
    "\033[32m", "\033[31m", "\033[33m", "\033[2m", "\033[1m", "\033[0m",
)

# Each provider: how to list models, and how it wants the key presented.
# "auth" is one of: bearer, query, x-goog, x-api-key.
PROVIDERS: List[Dict[str, str]] = [
    {
        "name": "Google AI Studio (Gemini)",
        "base": "https://generativelanguage.googleapis.com/v1beta/openai",
        "models_url": "https://generativelanguage.googleapis.com/v1beta/models",
        "auth": "query",
        "suggest": "gemini-2.5-flash",
        "console": "https://aistudio.google.com/apikey",
    },
    {
        "name": "Groq",
        "base": "https://api.groq.com/openai/v1",
        "models_url": "https://api.groq.com/openai/v1/models",
        "auth": "bearer",
        "suggest": "llama-3.3-70b-versatile",
        "console": "https://console.groq.com/keys",
    },
    {
        "name": "OpenRouter",
        "base": "https://openrouter.ai/api/v1",
        "models_url": "https://openrouter.ai/api/v1/key",
        "auth": "bearer",
        "suggest": "<pick a model id ending in :free>",
        "console": "https://openrouter.ai/keys",
    },
    {
        "name": "Mistral",
        "base": "https://api.mistral.ai/v1",
        "models_url": "https://api.mistral.ai/v1/models",
        "auth": "bearer",
        "suggest": "mistral-small-latest",
        "console": "https://console.mistral.ai/api-keys",
    },
    {
        "name": "Cerebras",
        "base": "https://api.cerebras.ai/v1",
        "models_url": "https://api.cerebras.ai/v1/models",
        "auth": "bearer",
        "suggest": "llama3.1-8b",
        "console": "https://cloud.cerebras.ai",
    },
    {
        "name": "Together",
        "base": "https://api.together.xyz/v1",
        "models_url": "https://api.together.xyz/v1/models",
        "auth": "bearer",
        "suggest": "meta-llama/Llama-3.3-70B-Instruct-Turbo",
        "console": "https://api.together.ai/settings/api-keys",
    },
    {
        "name": "DeepSeek",
        "base": "https://api.deepseek.com/v1",
        "models_url": "https://api.deepseek.com/v1/models",
        "auth": "bearer",
        "suggest": "deepseek-chat",
        "console": "https://platform.deepseek.com",
    },
    {
        "name": "OpenAI",
        "base": "https://api.openai.com/v1",
        "models_url": "https://api.openai.com/v1/models",
        "auth": "bearer",
        "suggest": "gpt-4o-mini",
        "console": "https://platform.openai.com/api-keys",
    },
    {
        "name": "Anthropic",
        "base": "",  # Native SDK, not the OpenAI-compatible path.
        "models_url": "https://api.anthropic.com/v1/models",
        "auth": "x-api-key",
        "suggest": "claude-opus-5",
        "console": "https://console.anthropic.com",
    },
]

# Not general chat models: embeddings, speech, image, and safety classifiers.
# Groq in particular lists prompt-guard and orpheus (speech) alongside chat
# models, and suggesting one of those would look like a working setup while
# producing nonsense.
EXCLUDE = (
    "embedding", "embed", "aqa", "imagen", "veo", "tts", "whisper", "image", "rerank",
    "prompt-guard", "safeguard", "guard", "orpheus", "speech", "audio", "moderation",
)

# Best-first for finance reasoning: a capable general model beats a tiny fast
# one here, because the job is explaining numbers, not autocomplete.
PREFERRED = (
    "gpt-oss-120b", "llama-3.3-70b", "70b", "qwen3", "gpt-4o", "claude",
    "gemini-2.5-flash", "flash", "mistral-small", "120b", "27b", "instant", "8b", "mini",
)


def probe(provider: Dict[str, str], key: str) -> Tuple[bool, str, List[str]]:
    """Returns (accepted, detail, model ids)."""
    import httpx

    url = provider["models_url"]
    headers: Dict[str, str] = {}
    auth = provider["auth"]
    if auth == "bearer":
        headers["authorization"] = f"Bearer {key}"
    elif auth == "x-goog":
        headers["x-goog-api-key"] = key
    elif auth == "x-api-key":
        headers["x-api-key"] = key
        headers["anthropic-version"] = "2023-06-01"
    elif auth == "query":
        url = f"{url}?key={key}"

    try:
        with httpx.Client(timeout=20) as client:
            response = client.get(url, headers=headers)
    except Exception as err:  # noqa: BLE001
        return False, f"unreachable ({type(err).__name__})", []

    if response.status_code in (401, 403):
        return False, f"rejected (HTTP {response.status_code})", []
    if response.status_code == 429:
        # Rate limited means the key was accepted and then throttled.
        return True, "accepted but rate limited (HTTP 429)", []
    if response.status_code >= 400:
        return False, f"HTTP {response.status_code}", []

    try:
        payload = response.json()
    except Exception:  # noqa: BLE001
        return True, "accepted", []

    rows = payload.get("data") or payload.get("models") or []
    names: List[str] = []
    if isinstance(rows, list):
        for row in rows:
            if not isinstance(row, dict):
                continue
            name = str(row.get("id") or row.get("name") or "")
            if name.startswith("models/"):
                name = name[len("models/") :]
            if name and not any(word in name.lower() for word in EXCLUDE):
                names.append(name)
    return True, "accepted", sorted(set(names))


def suggest(models: List[str], fallback: str) -> str:
    for hint in PREFERRED:
        for model in models:
            if hint in model.lower():
                return model
    return models[0] if models else fallback


def main() -> int:
    key = sys.argv[1].strip() if len(sys.argv) > 1 else ""
    source = "command line"
    if not key:
        key = os.environ.get("FINCREW_LLM_API_KEY", "").strip()
        source = ".env FINCREW_LLM_API_KEY"
    if not key:
        key = os.environ.get("ANTHROPIC_API_KEY", "").strip()
        source = ".env ANTHROPIC_API_KEY"

    if not key:
        print(f"{RED}No key to test.{RESET}")
        print(f"{DIM}Pass one: python llm_detect.py <key>, or set FINCREW_LLM_API_KEY in .env{RESET}")
        return 1

    print(f"{BOLD}Testing a {len(key)}-character key from {source}{RESET}")
    print(f"{DIM}prefix {key[:6]}… — the value is never printed in full{RESET}\n")

    winner: Optional[Dict[str, str]] = None
    winner_models: List[str] = []

    for provider in PROVIDERS:
        accepted, detail, models = probe(provider, key)
        mark = f"{GREEN}ACCEPTED{RESET}" if accepted else f"{DIM}no{RESET}      "
        extra = f" · {len(models)} chat models" if models else ""
        print(f"  {mark} {provider['name']:28} {detail}{extra}")
        if accepted and winner is None:
            winner = provider
            winner_models = models

    print()
    if winner is None:
        print(f"{RED}No provider accepted this key.{RESET}")
        print(f"{DIM}Either it is stale, truncated, or for a service not listed here.{RESET}")
        print(f"{DIM}Free options and where to get a key:{RESET}")
        for provider in PROVIDERS[:5]:
            print(f"{DIM}  {provider['name']:28} {provider['console']}{RESET}")
        return 1

    model = suggest(winner_models, winner["suggest"])
    print(f"{GREEN}This is a {winner['name']} key.{RESET}\n")
    print(f"{BOLD}Put this in .env:{RESET}")
    if winner["name"] == "Anthropic":
        print(f"  ANTHROPIC_API_KEY={DIM}<your key>{RESET}")
        print("  FINCREW_LLM_BASE_URL=")
        print(f"  FINCREW_MODEL={model}")
    else:
        print("  ANTHROPIC_API_KEY=")
        print(f"  FINCREW_LLM_BASE_URL={winner['base']}")
        print(f"  FINCREW_LLM_API_KEY={DIM}<your key>{RESET}")
        print(f"  FINCREW_MODEL={model}")

    if winner_models:
        print(f"\n{DIM}Other models this key can run:{RESET}")
        for candidate in winner_models[:12]:
            print(f"{DIM}  {candidate}{RESET}")
        if len(winner_models) > 12:
            print(f"{DIM}  ... and {len(winner_models) - 12} more{RESET}")

    print(f"\n{DIM}Then: .venv/Scripts/python llm_check.py  (verifies a real call){RESET}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

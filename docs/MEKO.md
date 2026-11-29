# Connecting FinCrew to Meko

FinCrew's shared context layer sits behind one interface (`ContextStore`). By
default it runs on the built-in scoped store, which needs no account. Pointing it
at Meko swaps the backing store without touching a single agent.

**Verified on 29 Nov 2026:** the gateway's MCP client handshakes with
`https://mcp.mekodata.ai/mcp`, sees 57 tools, resolves which account a token
belongs to, and refuses to touch the wrong one. What is *not* done is creating
the per-scope datapacks — that writes to your account, so it is the one command
you run.

> **Two accounts on this machine.** The tokens in `~/.claude.json` belong to
> `aviralmadhvan@gmail.com`. The intended target is the new, empty account
> `aviralps4shivansh@gmail.com`, which is already set as
> `MEKO_EXPECTED_ACCOUNT` in `.env`. Both `meko:setup` and `meko:check` abort if
> the token resolves to any other account, so the old workspace cannot be
> seeded by accident — this was tested by running both with the old token.

---

## Connect it (three steps)

```bash
# 1. Put your Meko token in .env (never commit it)
#    cp .env.example .env  — then edit:
MEKO_API_KEY=<your token>

# 2. Create a datapack per FinCrew scope and get the mapping printed
pnpm meko:setup

#    Paste the MEKO_DATAPACKS= line it prints into .env

# 3. Verify the whole path: handshake, tools, scopes, write + read back
pnpm meko:check
```

Then restart the gateway. `GET /api/health` reports `"context_store": "meko"`,
and the **Shared context** screen in the UI shows items coming from it.

### Where to get the token

You already have one: it is the `Authorization` header of the `meko-aviral` MCP
server in `~/.claude.json`. Either reuse that value or mint a fresh one from the
Meko dashboard — a separate token for the backend is the better habit, since you
can revoke it without disturbing your editor.

```bash
# Reuse the token for one command without writing it to disk
MEKO_API_KEY=$(node -e "const c=require(require('os').homedir()+'/.claude.json');\
const f=o=>{for(const k in o){if(k==='mcpServers'&&o[k]['meko-aviral'])\
return o[k]['meko-aviral'].headers.Authorization.replace('Bearer ','');\
if(typeof o[k]==='object'&&o[k])  {const r=f(o[k]); if(r) return r;}}};\
console.log(f(c))") pnpm meko:check
```

---

## How the mapping works, and why

Meko's isolation unit is the **datapack**. Its `memory_search` is explicitly
*cross-agent within a datapack* — `agent_id` tags a write but does not restrict a
read. So agent ids alone cannot enforce FinCrew's scopes: anything that must stay
separate needs its own datapack.

| FinCrew scope | Datapack key | Default name | Holds |
| --- | --- | --- | --- |
| group | `group` | `fincrew-group` | Facts every company may read: group policy, shared vendor terms |
| company | `ent_motors`, `ent_scooter` | `fincrew-motors`, `fincrew-scooter` | One company's contracts, returns, board minutes |
| role | `role:payroll` | `fincrew-role-payroll` | Role-locked data — payroll, tax workings |
| private | `private:<email>` | — | One person's notes |

```bash
MEKO_DATAPACKS={"group":"<uuid>","ent_motors":"<uuid>","ent_scooter":"<uuid>","role:payroll":"<uuid>"}
```

A scope you do not map stays in the local store. That is deliberate: pooling an
unmapped scope into a shared datapack would quietly break the rule that the
permission filter runs *before* retrieval, which is the one property the whole
context design rests on.

---

## What actually happens at runtime

`apps/gateway/src/services/meko.ts` is a small MCP client — Meko speaks MCP over
streamable HTTP, not REST, so it does `initialize`, keeps the `mcp-session-id`,
and then calls tools:

| FinCrew action | Meko tool |
| --- | --- |
| Session bootstrap (once per process) | `conversation_create` |
| Write a fact (`write_memory` tool, chat "Remember: …") | `memory_add` |
| Retrieve within permitted scopes | `memory_search`, one call per permitted datapack |
| Retrieve uploaded documents | `knowledgebase_search` |
| Setup and verification | `datapack_list`, `datapack_create` |

Every item is **also** written locally. The local row is the system of record for
what Meko has no column for — our scope, the `shareable` flag, the `role_lock`
and the promotion link — and it keeps citation ids stable. So:

- Scope rules are enforced on our side, in both backends. Meko being slow or
  down degrades *retrieval quality*, never correctness.
- A fact typed at one company is promoted to group scope by our rule (shareable,
  not role-locked), and only then written into the group datapack.
- Role-locked data is never written to the group datapack, even if someone
  mis-tags it shareable — `promote()` refuses, and `pnpm test` asserts it.

Metadata written alongside each memory, so a row read back can be rebuilt:
`fincrew_id`, `fincrew_kind`, `fincrew_scope`, `fincrew_scope_id`,
`fincrew_title`, `fincrew_source`, `fincrew_shareable`, `fincrew_role_lock`,
`fincrew_promoted_from`.

---

## Verifying it end to end

`pnpm meko:check` walks the whole path and names the step that fails:

```
1. Configuration     key present, endpoint, agent id, scope mapping
2. Handshake         initialize + tools/list, and the four tools we need
3. Account           which Meko account this token belongs to, vs. the expected one
4. Datapacks         what this token can actually see
5. Scope coverage    every FinCrew scope, mapped or local
6. Round trip        memory_add then memory_search for the same marker
```

Step 3 is the one that matters when more than one account is in play. It
resolves the account from `conversation_create` (user id) and from the owner
email on any datapack the token owns, then compares it with
`MEKO_EXPECTED_ACCOUNT`. On a brand-new empty account the email is not visible
until the first datapack exists, so `meko:setup` creates the group datapack,
re-checks the email, and stops before creating the rest if it landed in the
wrong place.

A quick functional test through the product once connected:

```bash
# Write a fact at one company and watch it promote to group scope
curl -s localhost:4000/api/agents/context/memory -H 'content-type: application/json' -d '{
  "group_id":"grp_rishi","scope":"entity","scope_id":"ent_motors",
  "title":"Amara Cells early-payment discount",
  "body":"Battery vendor Amara Cells gives 2% off if paid within 10 days of the invoice date.",
  "shareable":true,"actor":"founder@fincrew.dev"}'

# The other company's AP agent should now find it and schedule early
curl -s localhost:8000/agents/ap/run -H 'content-type: application/json' \
  -d '{"entity_id":"ent_scooter","group_id":"grp_rishi"}' | python -m json.tool
```

---

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `HTTP 401 — MEKO_API_KEY was rejected` | Stale token, or one minted for another account | Mint a fresh token. Note your `~/.claude.json` has two Meko servers and the one named `meko` holds a token Meko now rejects; `meko-aviral` is the working one |
| `/api/health` still says `context_store: local` | `MEKO_API_KEY` not loaded | It is read from `.env` at the repo root by the gateway process; restart after editing |
| `conversation_id_required` | A tool was called without a conversation | The client creates one per process; this only appears if `conversation_create` itself failed — check the token |
| `invalid literal for int() with base 16` | A non-UUID conversation id | Meko needs a 32-hex id; always take it from `conversation_create` |
| Round trip writes but does not read back | Meko indexes asynchronously | Wait a few seconds and re-run `pnpm meko:check` |
| `scope "x" — kept locally only` warning in the gateway log | That scope has no datapack | Add it to `MEKO_DATAPACKS`, or leave it local on purpose |
| `Wrong account. Nothing was written.` | The token belongs to a different Meko account than `MEKO_EXPECTED_ACCOUNT` | Mint a token from the right account, or change the expected email if you meant the other one |
| Settings in `.env` seem ignored | Before this build the gateway only read `.env` next to `apps/gateway` | Fixed: it now loads the repo-root `.env` first. `pnpm dev` prints `[gateway] env: …` showing which files were read |
| Datapack creation refused | Plan limit on datapacks | Map the scopes you can and leave the rest local; group + one per company is the useful minimum |

---

## Reverting

Clear `MEKO_API_KEY` and restart. FinCrew returns to the local store with every
item still present, because every write went to both. Nothing in the agents, the
guardrails or the UI changes.

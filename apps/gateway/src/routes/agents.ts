/**
 * The agent-facing surface.
 *
 * The Python agent service (services/agents, FastAPI + LangGraph) never touches
 * the database. It reasons, then calls `POST /api/agents/tools/:tool` here —
 * which is the only path money-shaped writes can take, and where guardrails,
 * idempotency and the audit trail are enforced. The chat and run endpoints
 * proxy to that service and say so plainly when it is not running.
 */
import { Router } from "express";
import { AGENT_ROLE_META, AGENT_ROLES, AgentToolName } from "@fincrew/schema";
import { bool, getDb } from "../db/index.js";
import { publish } from "../lib/bus.js";
import { getContextStore, scanForInjection } from "../services/context.js";
import { getTask, queueCount } from "../services/tasks.js";
import { searchContext, TOOLS, type ToolContext, type ToolName } from "../services/tools.js";
import { recordChatTurn } from "./documents.js";

export const agentsRouter = Router();

const AGENTS_URL = () => process.env.AGENTS_URL?.trim() || "http://localhost:8000";

/* ------------------------------------------------------------------ catalog */

agentsRouter.get("/catalog", async (req, res) => {
  const db = await getDb();
  const groupId = String(req.query.group_id ?? "grp_rishi");
  const rows = await db.all<{
    id: string;
    entity_id: string;
    department_id: string;
    role: keyof typeof AGENT_ROLE_META;
    enabled: number;
    entity_name: string;
    department_name: string;
  }>(
    `SELECT a.*, e.name AS entity_name, d.name AS department_name
       FROM agent a
       JOIN entity e ON e.id = a.entity_id
       JOIN department d ON d.id = a.department_id
      WHERE e.group_id = ?
      ORDER BY e.id, a.role`,
    [groupId],
  );

  const instances = await Promise.all(
    rows.map(async (r) => ({
      ...r,
      enabled: bool(r.enabled),
      queue: await queueCount(r.id),
    })),
  );

  res.json({
    roles: AGENT_ROLES.map((role) => AGENT_ROLE_META[role]),
    instances,
  });
});

/* -------------------------------------------------------------- typed tools */

agentsRouter.post("/tools/:tool", async (req, res) => {
  const parsedName = AgentToolName.safeParse(req.params.tool);
  if (!parsedName.success) {
    res.status(404).json({ ok: false, message: `unknown tool ${req.params.tool}` });
    return;
  }
  const name = parsedName.data;

  if (name === "search_context") {
    const out = await searchContext(req.body?.input ?? req.body);
    res.json(out);
    return;
  }

  const ctx: ToolContext = {
    actor: String(req.body?.actor ?? "agent:unknown"),
    agent_id: String(req.body?.agent_id ?? "unknown"),
    group_id: String(req.body?.group_id ?? "grp_rishi"),
  };
  const tool = TOOLS[name as ToolName];
  if (!tool) {
    res.status(404).json({ ok: false, message: `tool ${name} is not callable` });
    return;
  }

  const result = await tool(req.body?.input ?? {}, ctx);

  // Anything that created a task shows up in the approvals inbox immediately.
  if (result.created.task_id) {
    const task = await getTask(result.created.task_id);
    if (task) {
      publish({ type: "task", task });
      publish({ type: "queue", agent_id: task.agent_id, count: await queueCount(task.agent_id) });
    }
  }

  res.status(result.ok ? 200 : 409).json(result);
});

/* ------------------------------------------------------------------ context */

agentsRouter.post("/context/search", async (req, res) => {
  res.json(await searchContext(req.body));
});

agentsRouter.get("/context", async (req, res) => {
  const store = getContextStore();
  res.json(
    await store.listForScope({
      group_id: String(req.query.group_id ?? "grp_rishi"),
      scope: req.query.scope ? (String(req.query.scope) as never) : undefined,
      scope_id: req.query.scope_id ? String(req.query.scope_id) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    }),
  );
});

/**
 * The demo's "type a fact in chat" step. A note typed at one company becomes a
 * memory; if it is tagged shareable it is promoted to group scope, which is how
 * the sibling company's AP agent gets to use it.
 */
agentsRouter.post("/context/memory", async (req, res) => {
  const body = req.body ?? {};
  const injection = scanForInjection(String(body.body ?? ""));
  const result = await TOOLS.write_memory(
    {
      group_id: String(body.group_id ?? "grp_rishi"),
      scope: body.scope ?? "entity",
      scope_id: String(body.scope_id ?? ""),
      title: String(body.title ?? "Note from chat"),
      body: String(body.body ?? ""),
      source: String(body.source ?? "chat:web"),
      shareable: body.shareable ?? true,
      role_lock: body.role_lock ?? null,
    },
    {
      actor: String(body.actor ?? "founder@fincrew.dev"),
      agent_id: String(body.agent_id ?? "human"),
      group_id: String(body.group_id ?? "grp_rishi"),
    },
  );
  res.json({ ...result, injection_warning: injection.suspicious ? injection.matches : null });
});

/* ------------------------------------------- proxy to the Python agent service */

async function proxy(path: string, body: unknown, timeoutMs = 90_000) {
  const res = await fetch(`${AGENTS_URL()}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { error: text.slice(0, 500) };
  }
  return { status: res.status, body: parsed };
}

agentsRouter.get("/status", async (_req, res) => {
  try {
    const upstream = await fetch(`${AGENTS_URL()}/health`, { signal: AbortSignal.timeout(2500) });
    res.json({ reachable: upstream.ok, url: AGENTS_URL(), detail: await upstream.json() });
  } catch (err) {
    res.json({
      reachable: false,
      url: AGENTS_URL(),
      detail: null,
      error: `agent service unreachable: ${(err as Error).message}`,
    });
  }
});

/** Run one role agent over its queue. */
agentsRouter.post("/run/:role", async (req, res) => {
  try {
    const out = await proxy(`/agents/${req.params.role}/run`, {
      entity_id: req.body?.entity_id,
      group_id: req.body?.group_id ?? "grp_rishi",
      actor: req.body?.actor ?? "founder@fincrew.dev",
      dry_run: req.body?.dry_run ?? false,
    });
    res.status(out.status).json(out.body);
  } catch (err) {
    res.status(503).json({
      error: "agent_service_unreachable",
      message: `Could not reach the agent service at ${AGENTS_URL()}. Start it with: cd services/agents && uv run uvicorn main:app --port 8000`,
      detail: (err as Error).message,
    });
  }
});

/** Ask Finance. */
agentsRouter.post("/ask", async (req, res) => {
  try {
    const out = await proxy("/ask", req.body ?? {});

    // Record the turn so history survives a reload and the audit trail shows
    // what was asked. A storage failure must not lose the answer, so it is
    // reported alongside the reply rather than thrown.
    const answer = out.body as {
      answer?: string;
      engine?: string;
      citations?: Array<{ ref: string }>;
    };
    if (out.status === 200 && answer?.answer && req.body?.question) {
      try {
        const stored = await recordChatTurn({
          group_id: String(req.body.group_id ?? "grp_rishi"),
          entity_id: req.body.entity_id ? String(req.body.entity_id) : null,
          question: String(req.body.question),
          answer: String(answer.answer),
          actor: String(req.body.actor ?? "founder@fincrew.dev"),
          engine: String(answer.engine ?? "unknown"),
          citations: answer.citations ?? [],
        });
        res.status(200).json({ ...answer, stored });
        return;
      } catch (storeErr) {
        console.warn(`[ask] could not record the turn: ${(storeErr as Error).message}`);
        res.status(200).json({ ...answer, stored: null });
        return;
      }
    }

    res.status(out.status).json(out.body);
  } catch (err) {
    res.status(503).json({
      error: "agent_service_unreachable",
      message: `Ask Finance needs the agent service at ${AGENTS_URL()}. Start it with: cd services/agents && uv run uvicorn main:app --port 8000`,
      detail: (err as Error).message,
    });
  }
});

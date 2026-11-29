/**
 * FinCrew API gateway.
 *
 * Owns: the ledger, the risk graph, the approvals inbox, the audit chain and
 * the shared context store. Serves the 3D map's five levels, pushes live events
 * over a WebSocket, and exposes the typed tool surface the Python agent service
 * calls. It is the only process that writes money-shaped rows.
 */
// Loads the repo-root .env as well as any app-local one.
import "./lib/env.js";
import http from "node:http";
import cors from "cors";
import express from "express";
import { WebSocketServer } from "ws";
import { describeDb, getDb } from "./db/index.js";
import { subscribe } from "./lib/bus.js";
import { agentsRouter } from "./routes/agents.js";
import { documentsRouter } from "./routes/documents.js";
import { financeRouter } from "./routes/finance.js";
import { mapRouter } from "./routes/map.js";
import { riskRouter } from "./routes/risk.js";
import { verifyChain } from "./services/audit.js";
import { getContextStore } from "./services/context.js";
import { TODAY } from "./lib/ids.js";
import { describeEnvSources } from "./lib/env.js";

const app = express();
app.use(cors());
app.use(express.json({ limit: "4mb" }));

app.get("/api/health", async (_req, res) => {
  try {
    const db = await getDb();
    const group = await db.get<{ id: string; name: string }>(`SELECT id, name FROM "group" LIMIT 1`);
    const chain = await verifyChain();
    res.json({
      ok: true,
      today: TODAY,
      db: describeDb(),
      context_store: getContextStore().name,
      group: group ?? null,
      audit_chain: chain,
      seeded: Boolean(group),
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      db: describeDb(),
      error: (err as Error).message,
      hint: "Run `pnpm seed` to create and populate the database.",
    });
  }
});

app.use("/api/map", mapRouter);
app.use("/api", financeRouter);
app.use("/api/risk", riskRouter);
app.use("/api/agents", agentsRouter);
// Knowledge-base uploads and chat history.
app.use("/api/context", documentsRouter);

// Express 4 swallows async rejections; surface them as 500s with the message.
app.use(
  (
    err: Error,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    console.error("[gateway]", err);
    res.status(500).json({ error: err.message });
  },
);

const port = Number(process.env.GATEWAY_PORT ?? 4000);
const server = http.createServer(app);

/* ----------------------------------------------------------------- websocket */

const wss = new WebSocketServer({ server, path: "/ws" });
wss.on("connection", (socket) => {
  socket.send(JSON.stringify({ type: "hello", at: new Date().toISOString() }));
  const unsubscribe = subscribe((event) => {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(event));
  });
  socket.on("close", unsubscribe);
  socket.on("error", unsubscribe);
});

server.listen(port, () => {
  console.log(`[gateway] listening on http://localhost:${port}`);
  console.log(`[gateway] env: ${describeEnvSources()}`);
  console.log(`[gateway] db: ${describeDb()}`);
  console.log(`[gateway] context store: ${getContextStore().name}`);
  console.log(`[gateway] agents service: ${process.env.AGENTS_URL ?? "http://localhost:8000"}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}

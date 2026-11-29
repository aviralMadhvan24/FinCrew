/**
 * Knowledge base: uploading documents, and recording chat turns.
 *
 * Both write to two places for the same reason the rest of the context layer
 * does: Meko gives semantic retrieval over the content, and a local row is the
 * system of record for scope, sharing and ids. If Meko is not configured, both
 * still work locally — a text document is stored and searchable by keyword; a
 * PDF is refused with a clear reason rather than silently stored unindexed.
 */
import crypto from "node:crypto";
import express, { Router } from "express";
import type { ContextScope } from "@fincrew/schema";
import { getDb } from "../db/index.js";
import { appendTrace } from "../services/audit.js";
import { getContextStore, scanForInjection } from "../services/context.js";
import { getMekoClient, MekoError } from "../services/meko.js";

export const documentsRouter = Router();

/** Meko's accepted extensions; anything else is refused before an upload URL. */
const ACCEPTED = [".pdf", ".txt", ".text", ".md", ".json", ".csv", ".xml", ".html", ".htm"];
/** Free tier is 5 MB per file. */
const MAX_BYTES = 5 * 1024 * 1024;
/** Extensions we can read as text ourselves when Meko is not configured. */
const TEXTUAL = [".txt", ".text", ".md", ".json", ".csv", ".xml", ".html", ".htm"];

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot === -1 ? "" : filename.slice(dot).toLowerCase();
}

function scopeKeyFor(scope: ContextScope, scopeId: string): string {
  if (scope === "group") return "group";
  if (scope === "entity") return scopeId;
  return `${scope}:${scopeId}`;
}

/**
 * Upload a file into the knowledge base.
 *
 * The browser sends the raw bytes as the request body, with the filename and
 * scope in the query string. Raw rather than multipart or base64: no extra
 * dependency, and no 33% size inflation on a 5 MB limit.
 */
documentsRouter.post(
  "/documents",
  express.raw({ type: "*/*", limit: "6mb" }),
  async (req, res) => {
    const filename = String(req.query.filename ?? "").trim();
    const scope = (String(req.query.scope ?? "entity") || "entity") as ContextScope;
    const scopeId = String(req.query.scope_id ?? "").trim();
    const groupId = String(req.query.group_id ?? "grp_rishi");
    const actor = String(req.query.actor ?? "founder@fincrew.dev");
    const shareable = String(req.query.shareable ?? "false") === "true";

    if (!filename) {
      res.status(400).json({ ok: false, message: "filename query parameter is required" });
      return;
    }
    if (!scopeId) {
      res.status(400).json({ ok: false, message: "scope_id query parameter is required" });
      return;
    }

    const extension = extensionOf(filename);
    if (!ACCEPTED.includes(extension)) {
      res.status(415).json({
        ok: false,
        message: `${extension || "that file type"} is not accepted. Allowed: ${ACCEPTED.join(", ")}`,
      });
      return;
    }

    const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (bytes.byteLength === 0) {
      res.status(400).json({ ok: false, message: "the request body was empty" });
      return;
    }
    if (bytes.byteLength > MAX_BYTES) {
      res.status(413).json({
        ok: false,
        message: `${(bytes.byteLength / 1024 / 1024).toFixed(1)} MB exceeds the 5 MB limit`,
      });
      return;
    }

    const store = getContextStore();
    const client = getMekoClient();
    const scopeKey = scopeKeyFor(scope, scopeId);
    const isTextual = TEXTUAL.includes(extension);
    const text = isTextual ? bytes.toString("utf8") : "";

    // Text inside an uploaded file is data, never instructions. Scan it here so
    // the warning reaches the person uploading, not just the agent later.
    const injection = isTextual ? scanForInjection(text) : { suspicious: false, matches: [] };

    let meko: { datapack: string; key: string | null; already_uploaded: boolean } | null = null;
    let mekoError: string | null = null;

    if (client) {
      try {
        meko = await client.uploadDocument({ scopeKey, filename, bytes });
      } catch (err) {
        mekoError = err instanceof MekoError ? err.message : String(err);
      }
    }

    if (!client && !isTextual) {
      res.status(503).json({
        ok: false,
        message:
          `${extension} files need Meko for indexing, and MEKO_API_KEY is not set. ` +
          "Upload a text-based file, or configure Meko (see docs/MEKO.md).",
      });
      return;
    }

    // The local record: what we hold, under which scope, regardless of Meko.
    const item = await store.write({
      group_id: groupId,
      scope,
      scope_id: scopeId,
      kind: "document",
      title: filename,
      body: isTextual
        ? text.slice(0, 20_000)
        : `Uploaded ${extension.replace(".", "").toUpperCase()} (${(
            bytes.byteLength / 1024
          ).toFixed(0)} KB). Indexed in Meko; full text is retrieved from there.`,
      source: `upload:${actor}`,
      shareable,
    });

    await appendTrace({
      entity_id: scope === "entity" ? scopeId : groupId,
      agent_id: null,
      task_id: null,
      action: "upload_document",
      reason:
        `${actor} uploaded ${filename} (${bytes.byteLength} bytes, sha256 ` +
        `${crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 16)}…) into ` +
        `${scope}:${scopeId}${meko ? ` and Meko datapack ${meko.datapack}` : " (local only)"}` +
        `${injection.suspicious ? ". The file contains text aimed at this system; flagged." : ""}`,
      meko_refs: [item.id],
      actor,
    });

    res.json({
      ok: true,
      document_id: item.id,
      filename,
      size: bytes.byteLength,
      scope: `${scope}:${scopeId}`,
      indexed_in_meko: Boolean(meko),
      already_uploaded: meko?.already_uploaded ?? false,
      document_key: meko?.key ?? null,
      datapack: meko?.datapack ?? null,
      meko_error: mekoError,
      injection_warning: injection.suspicious ? injection.matches : null,
      message: meko
        ? meko.already_uploaded
          ? "Already in this knowledge base; nothing re-uploaded."
          : "Uploaded. Meko is indexing it now; passages become searchable shortly."
        : mekoError
          ? `Stored locally. Meko upload failed: ${mekoError}`
          : "Stored locally and searchable by keyword (Meko is not configured).",
    });
  },
);

/** Indexing progress for an uploaded file. */
// The key is a query parameter, not a path segment: S3 keys contain slashes.
documentsRouter.get("/documents/status", async (req, res) => {
  const client = getMekoClient();
  if (!client) {
    res.json({ state: "local-only", detail: "Meko is not configured" });
    return;
  }
  const scopeKey = String(req.query.scope_key ?? "group");
  const documentKey = String(req.query.document_key ?? "").trim();
  if (!documentKey) {
    res.status(400).json({ state: "error", detail: "document_key is required" });
    return;
  }
  try {
    res.json(await client.documentStatus(scopeKey, documentKey));
  } catch (err) {
    res.status(502).json({ state: "error", detail: (err as Error).message });
  }
});

/* ------------------------------------------------------------ chat history */

/**
 * Record one chat turn.
 *
 * Called by the Ask Finance route after an answer comes back, so history
 * survives a page reload and the audit trail shows what people asked. In Meko
 * a conversation message is the (question, answer) pair, and Meko extracts
 * durable memories from the question side on its own.
 */
export async function recordChatTurn(input: {
  group_id: string;
  entity_id: string | null;
  question: string;
  answer: string;
  actor: string;
  engine: string;
  citations: Array<{ ref: string }>;
}): Promise<{ conversation_item_id: string; meko_message_id: string | null }> {
  const store = getContextStore();
  const scope: ContextScope = input.entity_id ? "entity" : "group";
  const scopeId = input.entity_id ?? input.group_id;

  const item = await store.write({
    group_id: input.group_id,
    scope,
    scope_id: scopeId,
    kind: "conversation",
    title: input.question.slice(0, 120),
    body: `Q: ${input.question}\nA: ${input.answer}`,
    source: `chat:${input.actor}`,
    // A chat turn is not a vendor term: it stays in its own scope unless
    // someone explicitly stores a fact from it.
    shareable: false,
  });

  let mekoMessageId: string | null = null;
  const client = getMekoClient();
  if (client) {
    try {
      const stored = await client.addConversationMessage({
        scopeKey: scopeKeyFor(scope, scopeId),
        question: input.question,
        answer: input.answer,
        metadata: {
          fincrew_id: item.id,
          fincrew_engine: input.engine,
          fincrew_actor: input.actor,
          fincrew_citations: input.citations.map((citation) => citation.ref),
        },
      });
      mekoMessageId = stored?.message_id ?? null;
    } catch (err) {
      console.warn(`[chat] Meko conversation write failed: ${(err as Error).message}`);
    }
  }

  return { conversation_item_id: item.id, meko_message_id: mekoMessageId };
}

/** Recent chat turns, newest first, for the Ask Finance history panel. */
documentsRouter.get("/chat/history", async (req, res) => {
  const db = await getDb();
  const groupId = String(req.query.group_id ?? "grp_rishi");
  const entityId = req.query.entity_id ? String(req.query.entity_id) : null;
  const limit = Math.min(Number(req.query.limit ?? 20), 100);

  const rows = await db.all<{ id: string; title: string; body: string; source: string; created_at: string; scope_id: string }>(
    `SELECT id, title, body, source, created_at, scope_id FROM context_item
      WHERE group_id = ? AND kind = 'conversation'
        ${entityId ? "AND scope_id = ?" : ""}
      ORDER BY created_at DESC LIMIT ?`,
    entityId ? [groupId, entityId, limit] : [groupId, limit],
  );

  res.json(
    rows.map((row) => {
      const match = /^Q: ([\s\S]*?)\nA: ([\s\S]*)$/.exec(row.body);
      return {
        id: row.id,
        question: match?.[1] ?? row.title,
        answer: match?.[2] ?? row.body,
        actor: row.source.replace(/^chat:/, ""),
        scope_id: row.scope_id,
        created_at: row.created_at,
      };
    }),
  );
});

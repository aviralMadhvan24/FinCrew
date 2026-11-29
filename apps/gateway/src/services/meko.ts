/**
 * Meko client.
 *
 * Meko speaks MCP over streamable HTTP (one POST endpoint, JSON-RPC 2.0
 * bodies, replies as JSON or as an SSE frame), so this is a small MCP client
 * rather than a REST wrapper: `initialize` once, keep the session id the server
 * hands back, then `tools/call` for each operation.
 *
 * The tools we use, with their real signatures:
 *   conversation_create(agent_id, datapack_id, session_id?, title?)
 *   memory_add(text, conversation_id, agent_id?, datapack_id?, metadata?)
 *   memory_search(query, conversation_id, datapack_id?, limit?)
 *   knowledgebase_search(query, conversation_id, datapack_id, limit?)
 *   datapack_list(conversation_id, query?, limit?)
 *   datapack_create(name)
 *
 * Two Meko details shape the design above this file:
 *   - `memory_search` is cross-agent *within a datapack*: `agent_id` does not
 *     isolate reads. So a FinCrew scope that must stay private needs its own
 *     datapack, not just its own agent id.
 *   - almost every tool needs a `conversation_id` that is a 32-hex Langfuse
 *     trace id, obtained from `conversation_create`. We create one per process
 *     and reuse it.
 */
import crypto from "node:crypto";
import { newId } from "../lib/ids.js";

const PROTOCOL_VERSION = "2025-06-18";
const CLIENT_INFO = { name: "fincrew-gateway", version: "0.1.0" };

export interface MekoConfig {
  url: string;
  apiKey: string;
  /** Agent id Meko attributes writes to. */
  agentId: string;
  /** Scope key -> datapack UUID. See services/context.ts for the mapping. */
  datapacks: Record<string, string>;
  /** Datapack used when a scope has no dedicated one. */
  defaultDatapack: string | null;
  timeoutMs: number;
}

export class MekoError extends Error {
  constructor(
    message: string,
    readonly tool: string | null = null,
  ) {
    super(message);
    this.name = "MekoError";
  }
}

export function mekoConfigFromEnv(): MekoConfig | null {
  const apiKey = process.env.MEKO_API_KEY?.trim();
  if (!apiKey) return null;

  const url = (process.env.MEKO_MCP_URL?.trim() || "https://mcp.mekodata.ai/mcp").replace(
    /\/$/,
    "",
  );

  // MEKO_DATAPACKS maps FinCrew scopes to datapack UUIDs, e.g.
  // {"group":"<uuid>","ent_motors":"<uuid>","role:payroll":"<uuid>"}
  let datapacks: Record<string, string> = {};
  const raw = process.env.MEKO_DATAPACKS?.trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      datapacks = Object.fromEntries(
        Object.entries(parsed)
          .filter(([, value]) => typeof value === "string" && value.length > 0)
          .map(([key, value]) => [key, String(value)]),
      );
    } catch (err) {
      console.warn(`[meko] MEKO_DATAPACKS is not valid JSON, ignoring it: ${(err as Error).message}`);
    }
  }

  return {
    url,
    apiKey,
    agentId: process.env.MEKO_AGENT_ID?.trim() || "fincrew:gateway",
    datapacks,
    defaultDatapack: process.env.MEKO_DEFAULT_DATAPACK?.trim() || null,
    timeoutMs: Number(process.env.MEKO_TIMEOUT_MS ?? 15_000),
  };
}

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id?: number | string;
  result?: {
    content?: Array<{ type: string; text?: string }>;
    isError?: boolean;
    [key: string]: unknown;
  };
  error?: { code: number; message: string; data?: unknown };
}

/** A streamable-HTTP MCP reply is either a JSON body or SSE `data:` frames. */
function parseBody(contentType: string, body: string): JsonRpcResponse {
  if (contentType.includes("text/event-stream")) {
    const frames = body
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter((line) => line.length > 0 && line !== "[DONE]");
    const last = frames[frames.length - 1];
    if (!last) throw new MekoError("empty SSE response from Meko");
    return JSON.parse(last) as JsonRpcResponse;
  }
  return JSON.parse(body) as JsonRpcResponse;
}

export class MekoClient {
  private sessionId: string | null = null;
  private initialized: Promise<void> | null = null;
  /**
   * Conversation id per datapack.
   *
   * A Meko conversation belongs to one datapack's trace project, so a message
   * added with a different datapack_id is reported as "Conversation not found".
   * Keeping one per datapack also means chat history is scoped the same way
   * everything else is.
   */
  private conversations = new Map<string, string>();
  private accountUserId: string | null = null;
  private nextId = 1;

  constructor(private readonly config: MekoConfig) {}

  /* ------------------------------------------------------------- transport */

  private async post(payload: Record<string, unknown>): Promise<Response> {
    return fetch(this.config.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${this.config.apiKey}`,
        "user-agent": "fincrew-gateway",
        ...(this.sessionId ? { "mcp-session-id": this.sessionId } : {}),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(this.config.timeoutMs),
    });
  }

  private async rpc(method: string, params?: Record<string, unknown>): Promise<JsonRpcResponse> {
    const response = await this.post({
      jsonrpc: "2.0",
      id: this.nextId++,
      method,
      ...(params ? { params } : {}),
    });

    const sessionHeader = response.headers.get("mcp-session-id");
    if (sessionHeader) this.sessionId = sessionHeader;

    const text = await response.text();
    if (!response.ok) {
      // 401 here is the single most common setup failure: say so plainly.
      const hint =
        response.status === 401
          ? " — MEKO_API_KEY was rejected. Check the token is current and belongs to this account."
          : "";
      throw new MekoError(`${method} -> HTTP ${response.status}${hint}: ${text.slice(0, 300)}`);
    }

    const parsed = parseBody(response.headers.get("content-type") ?? "", text);
    if (parsed.error) {
      throw new MekoError(`${method} -> ${parsed.error.code} ${parsed.error.message}`);
    }
    return parsed;
  }

  private ensureInitialized(): Promise<void> {
    if (!this.initialized) {
      this.initialized = (async () => {
        await this.rpc("initialize", {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: CLIENT_INFO,
        });
        // Notifications carry no id and expect no body back.
        await this.post({ jsonrpc: "2.0", method: "notifications/initialized" }).catch(() => undefined);
      })();
    }
    return this.initialized;
  }

  /* ------------------------------------------------------------------ tools */

  /**
   * Calls one Meko tool and unwraps its payload. Tool results arrive as text
   * content holding JSON, so this parses it when it can and returns the raw
   * string when it cannot.
   */
  async callTool<T = unknown>(name: string, args: Record<string, unknown>): Promise<T> {
    await this.ensureInitialized();
    const response = await this.rpc("tools/call", { name, arguments: args });
    const result = response.result ?? {};
    const text = (result.content ?? [])
      .filter((part) => part.type === "text" && typeof part.text === "string")
      .map((part) => part.text as string)
      .join("");

    if (result.isError) {
      throw new MekoError(text || `tool ${name} failed`, name);
    }
    if (!text) return result as T;

    try {
      const parsed = JSON.parse(text) as unknown;
      // Meko wraps some payloads as {"result": "<json string>"}.
      if (
        parsed &&
        typeof parsed === "object" &&
        "result" in (parsed as Record<string, unknown>) &&
        typeof (parsed as { result: unknown }).result === "string"
      ) {
        const inner = (parsed as { result: string }).result;
        try {
          return JSON.parse(inner) as T;
        } catch {
          return inner as T;
        }
      }
      return parsed as T;
    } catch {
      return text as T;
    }
  }

  async listTools(): Promise<string[]> {
    await this.ensureInitialized();
    const response = await this.rpc("tools/list");
    const tools = (response.result?.tools ?? []) as Array<{ name?: string }>;
    return tools.map((tool) => tool.name ?? "").filter(Boolean);
  }

  /**
   * The conversation id Meko tools require, for a given datapack.
   *
   * Pass the datapack the call will use; omit it for the default. Ids are
   * cached per datapack for the life of the process.
   */
  async conversation(datapack?: string | null): Promise<string> {
    const target =
      datapack ?? this.config.defaultDatapack ?? Object.values(this.config.datapacks)[0] ?? null;
    const cacheKey = target ?? "__default__";

    const cached = this.conversations.get(cacheKey);
    if (cached) return cached;

    const created = await this.callTool<{ id?: string; user_id?: string }>("conversation_create", {
      agent_id: this.config.agentId,
      ...(target ? { datapack_id: target } : {}),
      session_id: `fincrew-${newId("s").slice(2)}`,
      title: "FinCrew gateway",
    });
    const id = created?.id;
    if (!id) throw new MekoError("conversation_create returned no id", "conversation_create");
    this.conversations.set(cacheKey, id);
    // Meko returns the owning user id here; it is the cheapest way to tell one
    // account from another before any datapack exists.
    if (created.user_id) this.accountUserId = created.user_id;
    return id;
  }

  /**
   * Which Meko account this token actually belongs to.
   *
   * Worth checking explicitly: a token is just a string, and pointing the
   * gateway at the wrong account silently writes a company's finance memory
   * into someone else's workspace. The user id always resolves; the email only
   * appears once the account owns at least one datapack.
   */
  async whoami(): Promise<{ user_id: string | null; emails: string[] }> {
    await this.conversation();
    const emails = new Set<string>();
    try {
      for (const pack of await this.listDatapacks()) {
        if (pack.grant === "owner" && typeof pack.datapack_owner_email_id === "string") {
          emails.add(pack.datapack_owner_email_id);
        }
      }
    } catch {
      /* identity by user id alone is still useful */
    }
    return { user_id: this.accountUserId, emails: [...emails] };
  }

  get accountId(): string | null {
    return this.accountUserId;
  }

  datapackFor(scopeKey: string): string | null {
    return this.config.datapacks[scopeKey] ?? this.config.defaultDatapack ?? null;
  }

  get agentId(): string {
    return this.config.agentId;
  }

  get configuredScopes(): string[] {
    return Object.keys(this.config.datapacks);
  }

  /* ------------------------------------------------------- domain wrappers */

  async addMemory(input: {
    scopeKey: string;
    text: string;
    metadata: Record<string, unknown>;
  }): Promise<{ datapack: string; raw: unknown } | null> {
    const datapack = this.datapackFor(input.scopeKey);
    if (!datapack) return null;
    const conversationId = await this.conversation(datapack);
    const raw = await this.callTool("memory_add", {
      text: input.text,
      conversation_id: conversationId,
      agent_id: this.config.agentId,
      datapack_id: datapack,
      metadata: JSON.stringify(input.metadata),
    });
    return { datapack, raw };
  }

  async searchMemories(input: {
    scopeKeys: string[];
    query: string;
    limit: number;
  }): Promise<MekoMemory[]> {
    const datapacks = [
      ...new Set(
        input.scopeKeys
          .map((scopeKey) => this.datapackFor(scopeKey))
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    if (datapacks.length === 0) return [];

    // One search per datapack: the datapack *is* the permission boundary, so
    // asking only the permitted ones keeps the filter ahead of retrieval.
    const batches = await Promise.all(
      datapacks.map(async (datapack) => {
        try {
          const out = await this.callTool<{ results?: MekoMemory[] } | MekoMemory[]>(
            "memory_search",
            {
              query: input.query,
              conversation_id: await this.conversation(datapack),
              datapack_id: datapack,
              limit: input.limit,
            },
          );
          const rows = Array.isArray(out) ? out : (out?.results ?? []);
          return rows.map((row) => ({ ...row, datapack_id: datapack }));
        } catch (err) {
          console.warn(`[meko] memory_search failed for ${datapack}: ${(err as Error).message}`);
          return [];
        }
      }),
    );
    return batches.flat().slice(0, input.limit);
  }

  /**
   * Searches uploaded documents across every datapack the caller may read.
   *
   * This takes a list, not a single scope: a document uploaded to one company
   * lives in that company's datapack, so searching only the group datapack
   * would never find it — which is exactly the bug this replaced.
   */
  async searchKnowledge(input: {
    scopeKeys: string[];
    query: string;
    limit: number;
  }): Promise<MekoMemory[]> {
    const datapacks = [
      ...new Set(
        input.scopeKeys
          .map((scopeKey) => this.datapackFor(scopeKey))
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    if (datapacks.length === 0) return [];

    const batches = await Promise.all(
      datapacks.map(async (datapack) => {
        try {
          const out = await this.callTool<{ results?: MekoMemory[] } | MekoMemory[]>(
            "knowledgebase_search",
            {
              query: input.query,
              conversation_id: await this.conversation(datapack),
              datapack_id: datapack,
              limit: input.limit,
            },
          );
          const rows = Array.isArray(out) ? out : (out?.results ?? []);
          return rows.map((row) => ({ ...row, datapack_id: datapack }));
        } catch (err) {
          console.warn(
            `[meko] knowledgebase_search failed for ${datapack}: ${(err as Error).message}`,
          );
          return [];
        }
      }),
    );
    return batches.flat().slice(0, input.limit);
  }

  /**
   * Stores one chat turn as a Meko conversation message.
   *
   * Meko treats a "message" as the pair (user input, assistant output), and
   * extracts durable memories from the user side in the background — which is
   * why recording turns is worth doing rather than only saving explicit facts.
   */
  async addConversationMessage(input: {
    scopeKey: string;
    question: string;
    answer: string;
    metadata?: Record<string, unknown>;
    reasoning?: string | null;
  }): Promise<{ message_id: string | null } | null> {
    const datapack = this.datapackFor(input.scopeKey);
    if (!datapack) return null;
    const conversationId = await this.conversation(datapack);
    const out = await this.callTool<{ id?: string; message_id?: string }>(
      "conversation_add_message",
      {
        conversation_id: conversationId,
        agent_id: this.config.agentId,
        datapack_id: datapack,
        input: input.question,
        output: input.answer,
        ...(input.metadata ? { metadata: JSON.stringify(input.metadata) } : {}),
        ...(input.reasoning ? { reasoning: input.reasoning } : {}),
      },
    );
    return { message_id: out?.message_id ?? out?.id ?? null };
  }

  /**
   * Uploads a file into a datapack's knowledge base, so its passages come back
   * from knowledgebase_search — which is how an agent can read a contract you
   * dropped in a minute ago.
   *
   * Three steps, because Meko never touches the bytes itself:
   *   1. ask for a presigned S3 URL, proving size + SHA-256 up front
   *   2. POST the bytes there as multipart/form-data, fields first, file last
   *   3. a background watcher registers and indexes the object
   */
  async uploadDocument(input: {
    scopeKey: string;
    filename: string;
    bytes: Buffer;
  }): Promise<MekoUpload> {
    const datapack = this.datapackFor(input.scopeKey);
    if (!datapack) {
      throw new MekoError(
        `no Meko datapack configured for scope "${input.scopeKey}"`,
        "knowledgebase_upload_document",
      );
    }
    const conversationId = await this.conversation(datapack);

    const size = input.bytes.byteLength;
    const contentHash = crypto.createHash("sha256").update(input.bytes).digest("hex");
    // The head sample is sniffed against the extension before a URL is issued,
    // and must be the whole file when it is shorter than 3072 bytes.
    const head = input.bytes.subarray(0, Math.min(3072, size)).toString("base64");

    const issued = await this.callTool<MekoUploadTicket>("knowledgebase_upload_document", {
      filename: input.filename,
      size,
      content_hash: contentHash,
      content_head_base64: head,
      conversation_id: conversationId,
      datapack_id: datapack,
      agent_id: this.config.agentId,
    });

    if (issued?.error) {
      throw new MekoError(
        `${issued.error}: ${issued.detail ?? issued.message ?? ""}`.trim(),
        "knowledgebase_upload_document",
      );
    }

    if (issued?.already_uploaded) {
      return {
        datapack,
        key: issued.key ?? null,
        already_uploaded: true,
        size,
        content_hash: contentHash,
      };
    }

    if (!issued?.url || !issued.fields) {
      throw new MekoError(
        "upload ticket had no url or fields",
        "knowledgebase_upload_document",
      );
    }

    // Field order matters to S3's policy check, and the file must come last.
    const form = new FormData();
    for (const [name, value] of Object.entries(issued.fields)) {
      form.append(name, String(value));
    }
    form.append(
      "file",
      new Blob([new Uint8Array(input.bytes)]),
      input.filename,
    );

    const response = await fetch(issued.url, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(Math.max(this.config.timeoutMs, 60_000)),
    });
    if (!response.ok) {
      const body = await response.text();
      throw new MekoError(
        `S3 upload failed: HTTP ${response.status} ${body.slice(0, 200)}`,
        "knowledgebase_upload_document",
      );
    }

    return {
      datapack,
      key: issued.key ?? null,
      already_uploaded: false,
      size,
      content_hash: contentHash,
    };
  }

  /** Indexing is asynchronous; poll this with the key the upload returned. */
  async documentStatus(scopeKey: string, documentKey: string): Promise<MekoDocumentStatus> {
    const datapack = this.datapackFor(scopeKey);
    const conversationId = await this.conversation(datapack);
    const out = await this.callTool<MekoDocumentStatus>("knowledgebase_document_status", {
      document_key: documentKey,
      conversation_id: conversationId,
      ...(datapack ? { datapack_id: datapack } : {}),
      agent_id: this.config.agentId,
    });
    return out ?? { state: "unknown" };
  }

  async listDatapacks(): Promise<MekoDatapack[]> {
    const conversationId = await this.conversation();
    const out = await this.callTool<MekoDatapack[]>("datapack_list", {
      conversation_id: conversationId,
      limit: 50,
    });
    return Array.isArray(out) ? out : [];
  }

  async createDatapack(name: string): Promise<MekoDatapack | null> {
    // datapack_create needs a conversation_id too, even though its schema does
    // not mark it required: without one the server answers
    // {"error":"conversation_id_required"} and creates nothing.
    const conversationId = await this.conversation();
    const out = await this.callTool<MekoDatapack & { error?: string; detail?: string }>(
      "datapack_create",
      // Datapack management takes no agent_id: the server rejects it outright.
      { name, conversation_id: conversationId },
    );
    if (out && out.error) {
      throw new MekoError(`${out.error}: ${out.detail ?? ""}`.trim(), "datapack_create");
    }
    return out ?? null;
  }
}

export interface MekoMemory {
  id?: string;
  memory?: string;
  text?: string;
  content?: string;
  /** knowledgebase_search returns indexed passages under this key. */
  chunk_text?: string;
  document_id?: string;
  score?: number;
  metadata?: Record<string, unknown> | string | null;
  created_at?: string;
  datapack_id?: string;
  [key: string]: unknown;
}

export interface MekoUploadTicket {
  url?: string;
  /** Sent as form fields, in this order, before the file. */
  fields?: Record<string, string>;
  key?: string;
  already_uploaded?: boolean;
  error?: string;
  detail?: string;
  message?: string;
}

export interface MekoUpload {
  datapack: string;
  key: string | null;
  already_uploaded: boolean;
  size: number;
  content_hash: string;
}

export interface MekoDocumentStatus {
  state?: string;
  status?: string;
  detail?: string;
  [key: string]: unknown;
}

export interface MekoDatapack {
  datapack_id?: string;
  datapack_name?: string;
  grant?: string;
  datapack_owner_email_id?: string;
  [key: string]: unknown;
}

/**
 * Rows come back with their text under different keys depending on the tool:
 * memory_search uses `memory`, while knowledgebase_search returns indexed
 * passages as `chunk_text`. Missing `chunk_text` here silently dropped every
 * uploaded document from retrieval.
 */
export function memoryText(row: MekoMemory): string {
  return String(row.memory ?? row.text ?? row.content ?? row.chunk_text ?? "");
}

export function memoryMetadata(row: MekoMemory): Record<string, unknown> {
  const raw = row.metadata;
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return raw;
}

let singleton: MekoClient | null | undefined;

export function getMekoClient(): MekoClient | null {
  if (singleton === undefined) {
    const config = mekoConfigFromEnv();
    singleton = config ? new MekoClient(config) : null;
  }
  return singleton;
}

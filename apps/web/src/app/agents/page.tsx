"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { AGENT_ROLE_META, formatINR, type AgentRole } from "@fincrew/schema";
import { api, type AgentRunResponse } from "@/lib/api";
import { useScope } from "@/lib/scope";
import {
  Card,
  EmptyState,
  PageHeader,
  Pill,
  Skeleton,
  Stat,
  StatGrid,
} from "@/components/ui";

/** Engines the agent service can report, in product language. */
const ENGINE_LABEL: Record<string, string> = {
  claude: "Claude",
  groq: "Groq",
  gemini: "Gemini",
  openrouter: "OpenRouter",
  mistral: "Mistral",
  cerebras: "Cerebras",
  together: "Together",
  deepseek: "DeepSeek",
  openai: "OpenAI",
  ollama: "Ollama (local)",
  "openai-compatible": "Custom LLM",
  heuristic: "Deterministic",
};

const MVP_PILL: Record<string, { label: string; tone: "success" | "warning" | "neutral" | "info" }> = {
  real: { label: "Live", tone: "success" },
  partial: { label: "Partial", tone: "warning" },
  "chat-only": { label: "Chat only", tone: "info" },
  mock: { label: "Read-only", tone: "warning" },
  off: { label: "Off", tone: "neutral" },
};

/**
 * The finance department as a roster.
 *
 * Each role states what the agent does, what the human keeps, and — plainly —
 * whether it is live, read-only or off. Running one shows every step it took,
 * every proposal it made, and every control that refused it.
 */
export default function AgentsPage() {
  const scope = useScope();
  const queryClient = useQueryClient();
  const [lastRun, setLastRun] = useState<AgentRunResponse | null>(null);

  const catalog = useQuery({ queryKey: ["agentCatalog"], queryFn: api.agentCatalog });
  const status = useQuery({ queryKey: ["agentStatus"], queryFn: api.agentStatus, retry: 0 });

  const run = useMutation<AgentRunResponse, Error, { role: string; entityId: string }>({
    mutationFn: ({ role, entityId }) => api.runAgent(role, entityId),
    onSuccess: (result) => {
      setLastRun(result);
      void queryClient.invalidateQueries();
    },
  });

  const instances = (catalog.data?.instances ?? []).filter(
    (instance) => !scope.entityId || instance.entity_id === scope.entityId,
  );
  const detail = status.data?.detail;
  const live = instances.filter(
    (instance) => AGENT_ROLE_META[instance.role as AgentRole]?.mvp === "real",
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Agents"
        description="Thirteen finance roles. Agents act only through typed tools and cannot post money on their own — every write becomes a proposal with a named approver."
        actions={
          <Link href="/approvals" className="btn">
            Approvals queue
          </Link>
        }
      />

      {/* --------------------------------------------------------- service state */}
      {status.isLoading ? (
        <Card>
          <Skeleton rows={2} />
        </Card>
      ) : status.data?.reachable ? (
        <StatGrid cols={4}>
          <Stat
            label="Reasoning engine"
            value={ENGINE_LABEL[detail?.engine ?? ""] ?? detail?.engine ?? "—"}
            footnote={
              !detail?.engine || detail.engine === "heuristic"
                ? "no LLM key — arithmetic and controls are unchanged"
                : (detail.model ?? "")
            }
          />
          <Stat
            label="Orchestration"
            value={detail?.graph_runtime === "langgraph" ? "LangGraph" : "Built-in"}
            footnote="state-graph runtime"
          />
          <Stat label="Live agents" value={String(detail?.real_agents?.length ?? 0)} tone="success" />
          <Stat
            label="Read-only agents"
            value={String(detail?.read_only_agents?.length ?? 0)}
            footnote="report but never write"
          />
        </StatGrid>
      ) : (
        <Card title="Agent service is not running">
          <p className="text-[13px] text-ink-600">
            The roster below comes from the API, so this page still works — but agents cannot run and
            Ask Finance cannot answer until the service is up.
          </p>
          <pre className="mt-3 overflow-x-auto rounded-md border border-line bg-surface-subtle p-3 font-mono text-xs leading-relaxed text-ink-700">
            {`cd services/agents
python -m venv .venv
.venv/Scripts/pip install -e .
.venv/Scripts/uvicorn main:app --port 8000`}
          </pre>
          <p className="mt-2 text-xs text-ink-500">
            Expected at {status.data?.url ?? "http://localhost:8000"}.
          </p>
        </Card>
      )}

      {/* ------------------------------------------------------------- last run */}
      {run.error ? (
        <div className="notice notice-danger">
          <span>{run.error.message}</span>
        </div>
      ) : null}

      {lastRun ? (
        <Card
          title={`${AGENT_ROLE_META[lastRun.role as AgentRole]?.title ?? lastRun.role} · last run`}
          description={`${scope.nameOf(lastRun.entity_id)} · engine ${lastRun.engine} · runtime ${lastRun.runtime}`}
          actions={
            <button type="button" className="btn btn-sm" onClick={() => setLastRun(null)}>
              Dismiss
            </button>
          }
        >
          <p className="text-[13px] leading-relaxed text-ink-700">{lastRun.narrative}</p>

          {lastRun.warnings.length > 0 ? (
            <ul className="mt-3 space-y-2">
              {lastRun.warnings.map((warning, index) => (
                <li key={index} className="notice notice-warning">
                  <span>{warning}</span>
                </li>
              ))}
            </ul>
          ) : null}

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <div>
              <h3 className="label mb-2">What it did</h3>
              <ol className="space-y-1.5">
                {lastRun.steps.map((step, index) => (
                  <li key={index} className="flex gap-2.5 text-[13px]">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-600" />
                    <span>
                      <span className="font-mono text-xs text-ink-500">{step.node}</span>
                      <span className="block text-ink-700">{step.summary}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </div>

            <div>
              <h3 className="label mb-2">What it proposed</h3>
              {lastRun.proposals.length === 0 ? (
                <p className="text-[13px] text-ink-500">Nothing to propose.</p>
              ) : (
                <ul className="space-y-2">
                  {lastRun.proposals.map((proposal, index) => (
                    <li
                      key={index}
                      className={clsx(
                        "rounded-md border px-3 py-2",
                        proposal.ok
                          ? "border-line bg-surface-subtle"
                          : "border-danger-200 bg-danger-50",
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[13px] font-medium text-ink-900">
                          {proposal.title}
                        </span>
                        {proposal.guardrail ? (
                          <Pill tone="danger">{proposal.guardrail.replace(/_/g, " ")}</Pill>
                        ) : (
                          <Pill tone="success">queued</Pill>
                        )}
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-ink-600">{proposal.summary}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {Object.keys(lastRun.metrics).length > 0 ? (
            <div className="mt-4">
              <h3 className="label mb-2">Measured</h3>
              <div className="flex flex-wrap gap-2">
                {Object.entries(lastRun.metrics).map(([key, value]) => (
                  <span
                    key={key}
                    className="rounded-md border border-line bg-surface-subtle px-2.5 py-1.5 text-xs"
                  >
                    <span className="text-ink-500">{key.replace(/_paise$/, "").replace(/_/g, " ")}: </span>
                    <span className="tnum font-medium text-ink-900">
                      {key.endsWith("_paise") && typeof value === "number"
                        ? formatINR(value)
                        : String(value)}
                    </span>
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {lastRun.citations.length > 0 ? (
            <div className="mt-4">
              <h3 className="label mb-2">Context it relied on</h3>
              <ul className="space-y-1">
                {lastRun.citations.map((citation) => (
                  <li key={citation.ref} className="text-xs text-ink-600">
                    <span className="font-mono text-accent-700">[{citation.ref}]</span>{" "}
                    {citation.title} <span className="text-ink-400">· {citation.scope}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {lastRun.proposals.some((proposal) => proposal.ok) ? (
            <div className="mt-4">
              <Link href="/approvals" className="btn btn-primary">
                Review the proposals
              </Link>
            </div>
          ) : null}
        </Card>
      ) : null}

      {/* ----------------------------------------------------------- the roster */}
      <Card
        title={`Roster (${instances.length})`}
        description={`${live.length} live, the rest read-only or off. Scope: ${scope.entityName}.`}
        flush
      >
        {catalog.isLoading ? (
          <div className="p-4">
            <Skeleton rows={6} />
          </div>
        ) : instances.length === 0 ? (
          <div className="p-4">
            <EmptyState title="No agents" description="Seed the database first." />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Role</th>
                  {scope.isGroup ? <th>Company</th> : null}
                  <th>What the agent does</th>
                  <th>What the human owns</th>
                  <th>State</th>
                  <th className="text-right">Queue</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {instances.map((instance) => {
                  const meta = AGENT_ROLE_META[instance.role as AgentRole];
                  const pill = MVP_PILL[meta.mvp] ?? MVP_PILL.off!;
                  const busy =
                    run.isPending &&
                    run.variables?.role === instance.role &&
                    run.variables?.entityId === instance.entity_id;
                  return (
                    <tr key={instance.id}>
                      <td>
                        <span className="font-medium text-ink-900">{meta.title}</span>
                        <span className="mt-0.5 block text-2xs text-ink-400">
                          {instance.department_name}
                        </span>
                      </td>
                      {scope.isGroup ? (
                        <td className="text-xs">{instance.entity_name}</td>
                      ) : null}
                      <td className="max-w-[24rem] text-xs text-ink-600">{meta.does}</td>
                      <td className="max-w-[14rem] text-xs text-ink-600">{meta.humanOwns}</td>
                      <td>
                        <Pill tone={pill.tone}>{pill.label}</Pill>
                      </td>
                      <td className="num">{instance.queue || "—"}</td>
                      <td className="text-right">
                        <button
                          type="button"
                          className={clsx("btn btn-sm", meta.mvp === "real" && "btn-primary")}
                          disabled={busy || !instance.enabled || !status.data?.reachable}
                          title={
                            !status.data?.reachable
                              ? "The agent service is not running"
                              : !instance.enabled
                                ? "This agent is switched off for the group"
                                : undefined
                          }
                          onClick={() =>
                            run.mutate({ role: instance.role, entityId: instance.entity_id })
                          }
                        >
                          {busy ? "Running…" : meta.mvp === "real" ? "Run" : "Report"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="card-foot">
          <strong>Live</strong> agents propose through typed tools. <strong>Read-only</strong> agents
          compute real summaries from the ledger and say what they would propose, but write nothing.
          <strong> Off</strong> means the agent row is disabled for this group.
        </div>
      </Card>
    </div>
  );
}

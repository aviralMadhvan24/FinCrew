"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { api, GATEWAY } from "@/lib/api";
import { useScope } from "@/lib/scope";
import { formatDateTime } from "@/lib/dates";
import {
  Card,
  EmptyState,
  PageHeader,
  Pill,
  Skeleton,
  Stat,
  StatGrid,
} from "@/components/ui";

const ACTION_TONE = (action: string): "success" | "danger" | "warning" | "accent" | "neutral" => {
  if (action.startsWith("approve")) return "success";
  if (action.startsWith("block") || action.startsWith("flag")) return "danger";
  if (action.startsWith("propose") || action.startsWith("draft") || action.startsWith("supersede"))
    return "warning";
  if (action.startsWith("write_memory")) return "accent";
  return "neutral";
};

/**
 * The audit trail.
 *
 * Every agent action and human decision in order, each row hashing the one
 * before it. Verification is a button rather than a promise: if a row were
 * edited or removed in the database, this page would name it.
 */
export default function AuditPage() {
  const scope = useScope();
  const [actor, setActor] = useState("");

  const traces = useQuery({ queryKey: ["traces"], queryFn: () => api.traces({}) });
  const chain = useQuery({ queryKey: ["chain"], queryFn: api.verifyChain });

  const all = (traces.data ?? []).filter(
    (trace) => !scope.entityId || trace.entity_id === scope.entityId,
  );
  const visible = all.filter((trace) => !actor || trace.actor === actor);
  const actors = [...new Set(all.map((trace) => trace.actor))].sort();

  const humanDecisions = all.filter(
    (trace) => trace.action.startsWith("approve") || trace.action.startsWith("reject"),
  );
  const agentActions = all.filter((trace) => trace.actor.startsWith("agent:"));
  const blocks = all.filter((trace) => trace.action.startsWith("block"));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Audit trail"
        description="Hash-chained decision traces: what was done, why, by whom, and which context items the reasoning relied on."
        actions={
          <a className="btn" href={`${GATEWAY}/api/audit/export`} download>
            Export for auditors
          </a>
        }
      />

      <StatGrid cols={4}>
        <Stat
          label="Chain integrity"
          value={chain.data ? (chain.data.ok ? "Verified" : "BROKEN") : "—"}
          tone={chain.data?.ok ? "success" : chain.data ? "danger" : "neutral"}
          footnote={chain.data ? `${chain.data.length} rows recomputed` : undefined}
        />
        <Stat label="Agent actions" value={String(agentActions.length)} footnote="all proposals" />
        <Stat
          label="Human decisions"
          value={String(humanDecisions.length)}
          footnote="approvals and rejections"
        />
        <Stat
          label="Blocked by controls"
          value={String(blocks.length)}
          tone={blocks.length ? "danger" : "neutral"}
          footnote="refusals are recorded too"
        />
      </StatGrid>

      {chain.data && !chain.data.ok ? (
        <div className="notice notice-danger">
          <span>
            Verification failed at row <code className="font-mono">{chain.data.broken_at}</code>. A
            trace was changed or removed after it was written — the chain no longer recomputes.
          </span>
        </div>
      ) : chain.data ? (
        <div className="notice notice-success">
          <span>
            Every one of the {chain.data.length} rows hashes the row before it, and the chain
            recomputes to the tip{" "}
            <code className="font-mono text-2xs">{chain.data.tip_hash.slice(0, 24)}…</code>. Editing
            any row in the database would break this check.
          </span>
        </div>
      ) : null}

      <Card
        title={`Decision trace (${visible.length})`}
        description="Newest first."
        actions={
          <select
            value={actor}
            onChange={(event) => setActor(event.target.value)}
            className="select"
            aria-label="Filter by actor"
          >
            <option value="">All actors</option>
            {actors.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        }
      >
        {traces.isLoading ? (
          <Skeleton rows={6} />
        ) : visible.length === 0 ? (
          <EmptyState
            title="No recorded actions"
            description="Run an agent or decide an approval and it appears here."
          />
        ) : (
          <ol className="relative space-y-0">
            {visible.map((trace, index) => (
              <li key={trace.id} className="relative flex gap-3 pb-4 last:pb-0">
                {/* Timeline rail */}
                <div className="flex flex-col items-center">
                  <span
                    className={clsx(
                      "mt-1 h-2 w-2 shrink-0 rounded-full ring-4",
                      ACTION_TONE(trace.action) === "success" && "bg-success-600 ring-success-50",
                      ACTION_TONE(trace.action) === "danger" && "bg-danger-600 ring-danger-50",
                      ACTION_TONE(trace.action) === "warning" && "bg-warning-600 ring-warning-50",
                      ACTION_TONE(trace.action) === "accent" && "bg-accent-600 ring-accent-50",
                      ACTION_TONE(trace.action) === "neutral" && "bg-ink-400 ring-surface-muted",
                    )}
                  />
                  {index < visible.length - 1 ? (
                    <span className="mt-1 w-px flex-1 bg-line" aria-hidden />
                  ) : null}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="flex flex-wrap items-center gap-2">
                      <Pill tone={ACTION_TONE(trace.action)}>
                        {trace.action.replace(/_/g, " ")}
                      </Pill>
                      <span className="text-[13px] font-medium text-ink-900">{trace.actor}</span>
                      {scope.isGroup ? (
                        <span className="text-xs text-ink-500">
                          {scope.nameOf(trace.entity_id)}
                        </span>
                      ) : null}
                    </span>
                    <span className="text-xs text-ink-500">{formatDateTime(trace.created_at)}</span>
                  </div>

                  <p className="mt-1 text-[13px] leading-relaxed text-ink-700">{trace.reason}</p>

                  {trace.meko_refs.length > 0 ? (
                    <p className="mt-1 text-xs text-accent-700">
                      Cited:{" "}
                      {trace.meko_refs.map((ref) => (
                        <code key={ref} className="mr-1.5 font-mono text-2xs">
                          {ref}
                        </code>
                      ))}
                    </p>
                  ) : null}

                  <p className="mt-1 break-all font-mono text-2xs text-ink-400">
                    {trace.prev_hash.slice(0, 10)}… → {trace.hash.slice(0, 10)}…
                    {trace.agent_id ? ` · ${trace.agent_id}` : ""}
                    {trace.task_id ? ` · ${trace.task_id}` : ""}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}

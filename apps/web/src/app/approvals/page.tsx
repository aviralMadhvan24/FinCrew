"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { formatINR, type Task } from "@fincrew/schema";
import { api } from "@/lib/api";
import { useScope } from "@/lib/scope";
import { ApprovalCard, Card, EmptyState, PageHeader, Skeleton, Stat, StatGrid } from "@/components/ui";

type Tab = "waiting" | "held" | "decided" | "all";

const TABS: Array<{ id: Tab; label: string; hint: string }> = [
  { id: "waiting", label: "Waiting", hint: "Proposed and awaiting a human decision" },
  { id: "held", label: "Held by controls", hint: "A guardrail refused release" },
  { id: "decided", label: "Decided", hint: "Approved, rejected or completed" },
  { id: "all", label: "All", hint: "Everything, newest first" },
];

const TYPE_LABEL: Record<string, string> = {
  approve_payment: "Payments",
  approve_journal_entry: "Journal entries",
  approve_intercompany_loan: "Inter-company loans",
  approve_filing: "Filings",
  investigate_alert: "Investigations",
  review_extraction: "Document review",
  close_checklist_item: "Close checklist",
};

/**
 * The approvals queue — the single place money leaves the company.
 *
 * Grouped by what is being approved, because a payment and a filing need
 * different eyes, and a held item needs to be visibly separate from one that is
 * simply waiting.
 */
export default function ApprovalsPage() {
  const scope = useScope();
  const [tab, setTab] = useState<Tab>("waiting");
  const [type, setType] = useState<string>("");

  const tasks = useQuery({ queryKey: ["tasks", "all"], queryFn: () => api.tasks({}) });

  const all = (tasks.data ?? []).filter(
    (task) => !scope.entityId || task.entity_id === scope.entityId,
  );
  const byTab = (list: Task[], which: Tab) =>
    list.filter((task) => {
      if (which === "waiting") return task.status === "open";
      if (which === "held") return task.status === "blocked";
      if (which === "decided") return ["approved", "rejected", "done"].includes(task.status);
      return true;
    });

  const visible = byTab(all, tab).filter((task) => !type || task.type === type);
  const value = (list: Task[]) =>
    list.reduce((total, task) => total + (Number(task.payload.amount) || 0), 0);

  const waiting = byTab(all, "waiting");
  const held = byTab(all, "held");
  const types = [...new Set(all.map((task) => task.type))];

  const grouped = visible.reduce<Record<string, Task[]>>((groups, task) => {
    (groups[task.type] ??= []).push(task);
    return groups;
  }, {});

  return (
    <div className="space-y-5">
      <PageHeader
        title="Approvals"
        description={`Agents propose; nothing moves until a person decides. Every decision is written to the audit trail. Scope: ${scope.entityName}.`}
      />

      <StatGrid cols={4}>
        <Stat label="Waiting" value={String(waiting.length)} footnote="need a decision" />
        <Stat label="Value waiting" value={formatINR(value(waiting))} />
        <Stat
          label="Held by controls"
          value={String(held.length)}
          tone={held.length ? "danger" : "neutral"}
          footnote={held.length ? "a guardrail refused release" : "none"}
        />
        <Stat
          label="Value held"
          value={formatINR(value(held))}
          tone={held.length ? "danger" : "neutral"}
          footnote="no funds have left"
        />
      </StatGrid>

      <div className="flex flex-wrap items-center gap-2">
        <div
          role="tablist"
          aria-label="Approval status"
          className="inline-flex rounded-md border border-line bg-surface p-0.5 shadow-card"
        >
          {TABS.map((option) => (
            <button
              key={option.id}
              role="tab"
              aria-selected={tab === option.id}
              title={option.hint}
              type="button"
              onClick={() => setTab(option.id)}
              className={clsx(
                "rounded px-3 py-1.5 text-[13px] font-medium transition",
                tab === option.id
                  ? "bg-brand-50 text-brand-700"
                  : "text-ink-600 hover:bg-surface-subtle hover:text-ink-900",
              )}
            >
              {option.label}
              <span className="ml-1.5 tnum text-2xs text-ink-400">
                {byTab(all, option.id).length}
              </span>
            </button>
          ))}
        </div>

        <select
          value={type}
          onChange={(event) => setType(event.target.value)}
          className="select ml-auto"
          aria-label="Filter by type"
        >
          <option value="">All types</option>
          {types.map((option) => (
            <option key={option} value={option}>
              {TYPE_LABEL[option] ?? option}
            </option>
          ))}
        </select>
      </div>

      {tasks.isLoading ? (
        <Card>
          <Skeleton rows={5} />
        </Card>
      ) : visible.length === 0 ? (
        <Card>
          <EmptyState
            title={tab === "waiting" ? "No approvals waiting" : `Nothing in “${tab}”`}
            description={
              tab === "waiting"
                ? "Run the agents and their proposals land here for a decision."
                : "Try another tab or clear the type filter."
            }
            action={
              <a href="/agents" className="btn btn-primary btn-sm">
                Run the agents
              </a>
            }
          />
        </Card>
      ) : (
        <div className="space-y-5">
          {Object.entries(grouped).map(([taskType, group]) => (
            <section key={taskType}>
              <div className="mb-2 flex items-baseline justify-between gap-3">
                <h2 className="text-[13px] font-semibold text-ink-900">
                  {TYPE_LABEL[taskType] ?? taskType}
                  <span className="ml-2 tnum text-xs font-normal text-ink-500">
                    {group.length} item(s)
                  </span>
                </h2>
                {value(group) > 0 ? (
                  <span className="tnum text-xs text-ink-500">{formatINR(value(group))}</span>
                ) : null}
              </div>
              <ul className="space-y-3">
                {group.map((task) => (
                  <li key={task.id}>
                    <ApprovalCard task={task} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import type { ContextItem } from "@fincrew/schema";
import { api } from "@/lib/api";
import { KnowledgeUpload } from "@/components/KnowledgeUpload";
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

const SCOPE_COPY: Record<string, { label: string; who: string; tone: "accent" | "info" | "warning" | "neutral" }> = {
  group: { label: "Group", who: "Every company's agents and the group CFO", tone: "accent" },
  entity: { label: "Company", who: "That company's team and agents", tone: "info" },
  role: { label: "Role-locked", who: "Only that role's agent and named people", tone: "warning" },
  private: { label: "Private", who: "The owner only", tone: "neutral" },
};

/**
 * The shared context layer, made auditable.
 *
 * "Shared memory" is a claim, and a claim about who can see what has to be
 * inspectable. Every item shows its scope, whether it may be shared, and what
 * it was promoted from — so you can see that a vendor term crossed companies
 * and that salary data never did.
 */
export default function ContextPage() {
  const scope = useScope();
  const [filter, setFilter] = useState<string>("");
  const [query, setQuery] = useState("");

  const items = useQuery({ queryKey: ["context"], queryFn: () => api.contextItems() });

  const all = items.data ?? [];
  const visible = all.filter((item) => {
    if (filter && item.scope !== filter) return false;
    if (scope.entityId && item.scope === "entity" && item.scope_id !== scope.entityId) return false;
    if (!query.trim()) return true;
    const haystack = `${item.title} ${item.body} ${item.source}`.toLowerCase();
    return haystack.includes(query.trim().toLowerCase());
  });

  const counts = useMemo(() => {
    const out: Record<string, number> = { group: 0, entity: 0, role: 0, private: 0 };
    for (const item of all) out[item.scope] = (out[item.scope] ?? 0) + 1;
    return out;
  }, [all]);

  const promoted = all.filter((item) => item.promoted_from);
  const locked = all.filter((item) => item.role_lock);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Shared context"
        description="Documents, facts, conversations and decision traces — scoped group → company → role → private. The permission filter runs as part of retrieval, never as a filter on results."
      />

      <KnowledgeUpload />

      <StatGrid cols={5}>
        <Stat label="Group scope" value={String(counts.group ?? 0)} footnote="all companies can read" />
        <Stat label="Company scope" value={String(counts.entity ?? 0)} footnote="one company only" />
        <Stat
          label="Role-locked"
          value={String(counts.role ?? 0)}
          tone="warning"
          footnote="payroll, tax workings"
        />
        <Stat label="Private" value={String(counts.private ?? 0)} footnote="owner only" />
        <Stat
          label="Promoted to group"
          value={String(promoted.length)}
          tone="success"
          footnote="crossed companies"
        />
      </StatGrid>

      {promoted.length > 0 ? (
        <Card
          title="Facts that crossed companies"
          description="Tagged shareable at a company, so they rose to group scope and the sibling company's agents can act on them."
        >
          <ul className="space-y-3">
            {promoted.map((item) => (
              <li key={item.id} className="rounded-md border border-accent-200 bg-accent-50 px-3 py-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-[13px] font-medium text-ink-900">{item.title}</span>
                  <span className="font-mono text-2xs text-accent-700">
                    {item.promoted_from} → {item.id}
                  </span>
                </div>
                <p className="mt-1 text-[13px] text-ink-700">{item.body}</p>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {locked.length > 0 ? (
        <div className="notice notice-warning">
          <span>
            {locked.length} item(s) are role-locked. They never surface to another role and can
            never be promoted to group scope, even if someone tags them shareable — the store
            refuses it.
          </span>
        </div>
      ) : null}

      <Card
        title={`Items (${visible.length})`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search context…"
              className="input w-48"
              aria-label="Search context"
            />
            <div className="inline-flex rounded-md border border-line bg-surface p-0.5">
              {["", "group", "entity", "role", "private"].map((option) => (
                <button
                  key={option || "all"}
                  type="button"
                  onClick={() => setFilter(option)}
                  className={clsx(
                    "rounded px-2.5 py-1 text-xs font-medium transition",
                    filter === option
                      ? "bg-brand-50 text-brand-700"
                      : "text-ink-600 hover:bg-surface-subtle",
                  )}
                >
                  {option ? (SCOPE_COPY[option]?.label ?? option) : "All"}
                </button>
              ))}
            </div>
          </div>
        }
      >
        {items.isLoading ? (
          <Skeleton rows={6} />
        ) : visible.length === 0 ? (
          <EmptyState title="Nothing matches" description="Clear the filter or the search box." />
        ) : (
          <ul className="divide-y divide-line">
            {visible
              .slice()
              .sort((a, b) => b.created_at.localeCompare(a.created_at))
              .map((item) => (
                <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-[13px] font-medium text-ink-900">{item.title}</span>
                    <span className="flex flex-wrap items-center gap-1.5">
                      <Pill>{item.kind}</Pill>
                      <Pill tone={SCOPE_COPY[item.scope]?.tone ?? "neutral"} title={SCOPE_COPY[item.scope]?.who}>
                        {item.scope === "entity"
                          ? scope.nameOf(item.scope_id)
                          : item.scope === "role"
                            ? `${item.scope_id} only`
                            : (SCOPE_COPY[item.scope]?.label ?? item.scope)}
                      </Pill>
                      {item.shareable ? (
                        <Pill tone="success">shareable</Pill>
                      ) : (
                        <Pill tone="neutral">not shared</Pill>
                      )}
                    </span>
                  </div>
                  <p className="mt-1 text-[13px] leading-relaxed text-ink-700">{item.body}</p>
                  <p className="mt-1.5 font-mono text-2xs text-ink-400">
                    {item.id} · {item.source} · {formatDateTime(item.created_at)}
                  </p>
                </li>
              ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

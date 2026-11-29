"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import type { Obligation } from "@fincrew/schema";
import { api } from "@/lib/api";
import { useScope } from "@/lib/scope";
import { daysUntil } from "@/lib/dates";
import {
  Card,
  EmptyState,
  PageHeader,
  Pill,
  Skeleton,
  Stat,
  StatGrid,
  StatusPill,
} from "@/components/ui";

/**
 * The compliance calendar: GST, TDS, ROC, advance tax and PF, per company, with
 * the nearest deadline first. Grouped by urgency rather than by type, because
 * what matters on a Monday morning is what is about to be late.
 */

const TYPE_HINT: Record<string, string> = {
  GST: "Goods and services tax return",
  TDS: "Tax deducted at source — payment and return",
  ROC: "Registrar of Companies filing",
  AdvanceTax: "Advance income tax instalment",
  PF: "Provident fund challan",
  ESI: "Employees' state insurance",
};

export default function CompliancePage() {
  const scope = useScope();

  const obligations = useQuery({
    queryKey: ["obligationsAll", scope.inScope.map((node) => node.entity.id).join(",")],
    queryFn: async () => {
      const results = await Promise.all(
        scope.inScope.map(async (node) => ({
          entityId: node.entity.id,
          items: await api.obligations(node.entity.id),
        })),
      );
      return results.flatMap((entry) =>
        entry.items.map((item) => ({ ...item, entityId: entry.entityId })),
      );
    },
    enabled: scope.inScope.length > 0,
  });

  const tasks = useQuery({ queryKey: ["tasks", "all"], queryFn: () => api.tasks({}) });
  const filings = (tasks.data ?? []).filter(
    (task) =>
      task.type === "approve_filing" && (!scope.entityId || task.entity_id === scope.entityId),
  );

  const all = obligations.data ?? [];
  const pending = all.filter((item) => item.status === "upcoming" || item.status === "due");

  const buckets = useMemo(() => {
    const overdue: typeof all = [];
    const thisWeek: typeof all = [];
    const thisMonth: typeof all = [];
    const later: typeof all = [];
    for (const item of pending) {
      const days = daysUntil(item.due_date);
      if (days < 0) overdue.push(item);
      else if (days <= 7) thisWeek.push(item);
      else if (days <= 31) thisMonth.push(item);
      else later.push(item);
    }
    return { overdue, thisWeek, thisMonth, later };
  }, [pending]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Compliance"
        description={`Statutory calendar for every company in scope, nearest deadline first. Scope: ${scope.entityName}.`}
        actions={
          filings.filter((task) => task.status === "open").length > 0 ? (
            <Link href="/approvals" className="btn btn-primary">
              {filings.filter((task) => task.status === "open").length} filing(s) to sign
            </Link>
          ) : null
        }
      />

      <div className="notice notice-info">
        <span>
          The Tax and Company Secretary agents are <strong>read-only</strong> here: they track the
          calendar and draft filings, and a human signs and files. Nothing is submitted to any
          portal from this build.
        </span>
      </div>

      <StatGrid cols={4}>
        <Stat
          label="Overdue"
          value={String(buckets.overdue.length)}
          tone={buckets.overdue.length ? "danger" : "success"}
          footnote={buckets.overdue.length ? "action needed today" : "nothing late"}
        />
        <Stat
          label="Due within 7 days"
          value={String(buckets.thisWeek.length)}
          tone={buckets.thisWeek.length ? "warning" : "neutral"}
        />
        <Stat label="Due this month" value={String(buckets.thisMonth.length)} />
        <Stat
          label="Filed"
          value={String(all.filter((item) => item.status === "filed").length)}
          tone="success"
          footnote="this cycle"
        />
      </StatGrid>

      {obligations.isLoading ? (
        <Card>
          <Skeleton rows={6} />
        </Card>
      ) : (
        <div className="space-y-4">
          <Bucket
            title="Overdue"
            tone="danger"
            items={buckets.overdue}
            scope={scope}
            emptyLabel="Nothing is late."
          />
          <Bucket title="Next 7 days" tone="warning" items={buckets.thisWeek} scope={scope} />
          <Bucket title="This month" tone="neutral" items={buckets.thisMonth} scope={scope} />
          <Bucket title="Later" tone="neutral" items={buckets.later} scope={scope} />
        </div>
      )}

      <Card title="Drafted filings" description="Prepared by an agent, awaiting a human signature." flush>
        {filings.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No drafts"
              description="The Tax and Risk agents draft returns and suspicious-transaction reports when they have something to file."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Filing</th>
                  {scope.isGroup ? <th>Company</th> : null}
                  <th>Prepared by</th>
                  <th>Assigned to</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {filings.map((task) => (
                  <tr key={task.id}>
                    <td className="max-w-[28rem] font-medium text-ink-900">
                      <span className="line-clamp-1">{task.title}</span>
                    </td>
                    {scope.isGroup ? (
                      <td className="text-xs">{scope.nameOf(task.entity_id)}</td>
                    ) : null}
                    <td className="text-xs">{task.maker}</td>
                    <td className="text-xs">{task.assignee ?? "—"}</td>
                    <td>
                      <StatusPill status={task.status} />
                    </td>
                    <td className="text-right">
                      <Link href="/approvals" className="btn btn-sm">
                        Review
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function Bucket({
  title,
  tone,
  items,
  scope,
  emptyLabel,
}: {
  title: string;
  tone: "danger" | "warning" | "neutral";
  items: Array<Obligation & { entityId: string }>;
  scope: ReturnType<typeof useScope>;
  emptyLabel?: string;
}) {
  if (items.length === 0 && !emptyLabel) return null;

  return (
    <Card
      title={title}
      actions={
        <Pill tone={tone}>
          {items.length} item{items.length === 1 ? "" : "s"}
        </Pill>
      }
      flush
    >
      {items.length === 0 ? (
        <p className="px-4 py-3 text-[13px] text-ink-500">{emptyLabel}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Obligation</th>
                {scope.isGroup ? <th>Company</th> : null}
                <th>Type</th>
                <th className="text-right">Due date</th>
                <th className="text-right">Days</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {items
                .slice()
                .sort((a, b) => a.due_date.localeCompare(b.due_date))
                .map((item) => {
                  const days = daysUntil(item.due_date);
                  return (
                    <tr key={item.id}>
                      <td className="font-medium text-ink-900">{item.label}</td>
                      {scope.isGroup ? (
                        <td className="text-xs">{scope.nameOf(item.entityId)}</td>
                      ) : null}
                      <td>
                        <Pill title={TYPE_HINT[item.type]}>{item.type}</Pill>
                      </td>
                      <td className="num text-xs">{item.due_date}</td>
                      <td className="num">
                        <span
                          className={clsx(
                            days < 0
                              ? "font-medium text-danger-700"
                              : days <= 7
                                ? "text-warning-700"
                                : "text-ink-600",
                          )}
                        >
                          {days < 0 ? `${-days} late` : days}
                        </span>
                      </td>
                      <td>
                        <StatusPill status={item.status} />
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

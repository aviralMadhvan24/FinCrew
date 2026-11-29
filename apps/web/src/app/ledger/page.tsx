"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { formatINR } from "@fincrew/schema";
import { api } from "@/lib/api";
import { useScope } from "@/lib/scope";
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
 * The ledger: journal entries as posted, plus the group consolidation that
 * explains why group revenue is lower than the sum of the companies.
 *
 * Proposed entries are shown separately from posted ones. A proposal has not
 * moved a number anywhere and must never look as though it has.
 */
export default function LedgerPage() {
  const scope = useScope();
  const [status, setStatus] = useState<"posted" | "proposed" | "">("");
  const [expanded, setExpanded] = useState<string | null>(null);

  const entries = useQuery({
    queryKey: ["entries", scope.entityId ?? "all"],
    queryFn: () => api.entries(scope.entityId ?? undefined),
  });
  const cons = useQuery({ queryKey: ["consolidation"], queryFn: api.consolidation });

  const all = entries.data ?? [];
  const visible = all.filter((entry) => !status || entry.status === status);
  const proposed = all.filter((entry) => entry.status === "proposed");

  const totals = (cons.data?.entities ?? []).filter(
    (entity) => !scope.entityId || entity.entity_id === scope.entityId,
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Ledger"
        description={`Event-sourced double entry. Every entry balances before it is written, and agents can only ever create proposals. Scope: ${scope.entityName}.`}
        actions={
          proposed.length > 0 ? (
            <Link href="/approvals" className="btn btn-primary">
              {proposed.length} entry/entries to review
            </Link>
          ) : null
        }
      />

      <StatGrid cols={4}>
        <Stat
          label="Revenue (posted)"
          value={formatINR(totals.reduce((sum, entity) => sum + entity.revenue, 0))}
        />
        <Stat
          label="Expenses (posted)"
          value={formatINR(totals.reduce((sum, entity) => sum + entity.expenses, 0))}
        />
        <Stat
          label="Profit"
          value={formatINR(totals.reduce((sum, entity) => sum + entity.profit, 0))}
          tone={
            totals.reduce((sum, entity) => sum + entity.profit, 0) >= 0 ? "success" : "danger"
          }
        />
        <Stat
          label="Entries awaiting review"
          value={String(proposed.length)}
          tone={proposed.length ? "warning" : "neutral"}
          footnote="proposed, not posted"
        />
      </StatGrid>

      {scope.isGroup && cons.data ? (
        <Card
          title="Group consolidation"
          description="Inter-company sales appear in both companies' books. Removing them lowers group revenue and cost by the same amount, so group profit does not change."
        >
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Line</th>
                  <th className="text-right">Revenue</th>
                  <th className="text-right">Expenses</th>
                  <th className="text-right">Profit</th>
                </tr>
              </thead>
              <tbody>
                {cons.data.entities.map((entity) => (
                  <tr key={entity.entity_id}>
                    <td className="font-medium text-ink-900">{scope.nameOf(entity.entity_id)}</td>
                    <td className="num">{formatINR(entity.revenue)}</td>
                    <td className="num">{formatINR(entity.expenses)}</td>
                    <td className="num">{formatINR(entity.profit)}</td>
                  </tr>
                ))}
                <tr className="bg-surface-subtle">
                  <td className="font-semibold text-ink-900">Sum of companies</td>
                  <td className="num font-semibold">{formatINR(cons.data.gross.revenue)}</td>
                  <td className="num font-semibold">{formatINR(cons.data.gross.expenses)}</td>
                  <td className="num font-semibold">{formatINR(cons.data.gross.profit)}</td>
                </tr>
                <tr>
                  <td className="text-ink-700">
                    Less inter-company eliminations
                    <span className="ml-2 text-xs text-ink-500">
                      motors sold at cost + 8%, both sides removed
                    </span>
                  </td>
                  <td className="num text-danger-700">−{formatINR(cons.data.eliminated)}</td>
                  <td className="num text-danger-700">−{formatINR(cons.data.eliminated)}</td>
                  <td className="num text-ink-500">—</td>
                </tr>
                <tr className="bg-brand-50">
                  <td className="font-semibold text-brand-800">Group, consolidated</td>
                  <td className="num font-semibold text-brand-800">
                    {formatINR(cons.data.consolidated.revenue)}
                  </td>
                  <td className="num font-semibold text-brand-800">
                    {formatINR(cons.data.consolidated.expenses)}
                  </td>
                  <td className="num font-semibold text-brand-800">
                    {formatINR(cons.data.consolidated.profit)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          {cons.data.pending_elimination > 0 ? (
            <div className="notice notice-warning mt-3">
              <span>
                {formatINR(cons.data.pending_elimination)} of inter-company sales are booked but not
                yet eliminated. The Controller agent has the entry ready to propose — this is
                reported rather than netted silently.
              </span>
            </div>
          ) : null}
        </Card>
      ) : null}

      <Card
        title="Journal entries"
        description="Newest first. Click a row to see its lines."
        actions={
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value as "posted" | "proposed" | "")}
            className="select"
            aria-label="Filter by status"
          >
            <option value="">All statuses</option>
            <option value="posted">Posted</option>
            <option value="proposed">Proposed</option>
          </select>
        }
        flush
      >
        {entries.isLoading ? (
          <div className="p-4">
            <Skeleton rows={6} />
          </div>
        ) : visible.length === 0 ? (
          <div className="p-4">
            <EmptyState title="No entries" description="Seed the database or change the filter." />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th className="w-8" />
                  <th>Date</th>
                  <th>Memo</th>
                  {scope.isGroup ? <th>Company</th> : null}
                  <th>Source</th>
                  <th className="text-right">Amount</th>
                  <th>Status</th>
                  <th>Approved by</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((entry) => {
                  const amount = entry.lines.reduce((sum, line) => sum + line.debit, 0);
                  const open = expanded === entry.id;
                  return (
                    <Fragment key={entry.id}>
                      <tr
                        onClick={() => setExpanded(open ? null : entry.id)}
                        className="cursor-pointer"
                      >
                        <td className="text-ink-400">{open ? "▾" : "▸"}</td>
                        <td className="num text-xs">{entry.date}</td>
                        <td className="max-w-[26rem]">
                          <span className="line-clamp-1 font-medium text-ink-900">{entry.memo}</span>
                        </td>
                        {scope.isGroup ? (
                          <td className="text-xs">{scope.nameOf(entry.entity_id)}</td>
                        ) : null}
                        <td className="text-xs">
                          <Pill>{entry.source}</Pill>
                        </td>
                        <td className="num font-medium">{formatINR(amount)}</td>
                        <td>
                          <StatusPill status={entry.status} />
                        </td>
                        <td className="text-xs">{entry.approved_by ?? "—"}</td>
                      </tr>
                      {open ? (
                        <tr>
                          <td colSpan={scope.isGroup ? 8 : 7} className="bg-surface-subtle p-0">
                            <div className="px-6 py-3">
                              <table className="w-full text-[13px]">
                                <thead>
                                  <tr className="text-2xs uppercase tracking-[0.06em] text-ink-500">
                                    <th className="pb-1.5 text-left font-semibold">Account</th>
                                    <th className="pb-1.5 text-right font-semibold">Debit</th>
                                    <th className="pb-1.5 text-right font-semibold">Credit</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {entry.lines.map((line) => (
                                    <tr key={line.id} className="border-t border-line">
                                      <td className="py-1.5 text-ink-700">
                                        <span className="font-mono text-xs text-ink-500">
                                          {line.account?.code ?? "—"}
                                        </span>{" "}
                                        {line.account?.name ?? "unmapped account"}
                                      </td>
                                      <td className="num py-1.5">
                                        {line.debit ? formatINR(line.debit) : "—"}
                                      </td>
                                      <td className="num py-1.5">
                                        {line.credit ? formatINR(line.credit) : "—"}
                                      </td>
                                    </tr>
                                  ))}
                                  <tr className="border-t-2 border-line-strong font-semibold">
                                    <td className="py-1.5 text-ink-900">Balance check</td>
                                    <td className="num py-1.5">{formatINR(amount)}</td>
                                    <td className="num py-1.5">
                                      {formatINR(
                                        entry.lines.reduce((sum, line) => sum + line.credit, 0),
                                      )}
                                    </td>
                                  </tr>
                                </tbody>
                              </table>
                              <p
                                className={clsx(
                                  "mt-2 text-xs",
                                  amount ===
                                    entry.lines.reduce((sum, line) => sum + line.credit, 0)
                                    ? "text-success-700"
                                    : "text-danger-700",
                                )}
                              >
                                Created by {entry.created_by} · idempotency key enforced · debits
                                and credits{" "}
                                {amount === entry.lines.reduce((sum, line) => sum + line.credit, 0)
                                  ? "agree"
                                  : "DO NOT agree"}
                              </p>
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

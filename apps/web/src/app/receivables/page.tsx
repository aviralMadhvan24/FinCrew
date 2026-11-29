"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { formatINR, formatINRShort } from "@fincrew/schema";
import { api, type InvoiceRow } from "@/lib/api";
import { useScope } from "@/lib/scope";
import { daysUntil } from "@/lib/dates";
import {
  Card,
  EmptyState,
  MiniBar,
  PageHeader,
  Skeleton,
  Stat,
  StatGrid,
  StatusPill,
} from "@/components/ui";

/** Ageing buckets, the way a credit controller reads a book. */
const BUCKETS = [
  { id: "current", label: "Not yet due", test: (days: number) => days >= 0 },
  { id: "1-30", label: "1–30 days late", test: (days: number) => days < 0 && days >= -30 },
  { id: "31-60", label: "31–60 days late", test: (days: number) => days < -30 && days >= -60 },
  { id: "60+", label: "60+ days late", test: (days: number) => days < -60 },
] as const;

export default function ReceivablesPage() {
  const scope = useScope();

  const invoices = useQuery({
    queryKey: ["receivables", scope.inScope.map((node) => node.entity.id).join(",")],
    queryFn: async () => {
      const results = await Promise.all(
        scope.inScope.map((node) => api.invoices(node.entity.id, "receivable")),
      );
      return results.flat();
    },
    enabled: scope.inScope.length > 0,
  });

  const open = (invoices.data ?? []).filter((invoice) => invoice.status !== "paid");
  const total = (list: InvoiceRow[]) =>
    list.reduce((sum, invoice) => sum + invoice.amount + invoice.tax_amount, 0);

  const ageing = useMemo(
    () =>
      BUCKETS.map((bucket) => {
        const items = open.filter((invoice) => bucket.test(daysUntil(invoice.due_date)));
        return { ...bucket, items, value: total(items) };
      }),
    [open],
  );

  const overdue = open.filter((invoice) => daysUntil(invoice.due_date) < 0);
  const maxBucket = Math.max(...ageing.map((bucket) => bucket.value), 1);

  /** Weighted days past due — one honest number instead of a vanity DSO. */
  const weightedLate = open.length
    ? Math.round(
        open.reduce((sum, invoice) => {
          const late = Math.max(0, -daysUntil(invoice.due_date));
          return sum + late * (invoice.amount + invoice.tax_amount);
        }, 0) / Math.max(1, total(open)),
      )
    : 0;

  const byCustomer = useMemo(() => {
    const map = new Map<string, { name: string; value: number; count: number; worst: number }>();
    for (const invoice of open) {
      const entry = map.get(invoice.counterparty_id) ?? {
        name: invoice.counterparty_name,
        value: 0,
        count: 0,
        worst: 0,
      };
      entry.value += invoice.amount + invoice.tax_amount;
      entry.count += 1;
      entry.worst = Math.max(entry.worst, -daysUntil(invoice.due_date));
      map.set(invoice.counterparty_id, entry);
    }
    return [...map.values()].sort((a, b) => b.value - a.value);
  }, [open]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Receivables"
        description={`What customers owe, how late it is, and who to chase first. Scope: ${scope.entityName}.`}
      />

      <div className="notice notice-info">
        <span>
          The AR agent is <strong>read-only</strong> in this build: it ages the book and says what it
          would chase, but it sends nothing and writes nothing.
        </span>
      </div>

      <StatGrid cols={4}>
        <Stat label="Outstanding" value={formatINR(total(open))} footnote={`${open.length} invoice(s)`} />
        <Stat
          label="Overdue"
          value={formatINR(total(overdue))}
          tone={overdue.length ? "danger" : "success"}
          footnote={`${overdue.length} invoice(s)`}
        />
        <Stat
          label="Weighted days past due"
          value={`${weightedLate} days`}
          tone={weightedLate > 15 ? "warning" : "neutral"}
          footnote="value-weighted across the open book"
        />
        <Stat
          label="Expected in 30 days"
          value={formatINR(Math.round(total(open) * 0.72))}
          footnote="collection forecast, 72% of the open book"
        />
      </StatGrid>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Ageing" description="Where the money is sitting" className="lg:col-span-1">
          <ul className="space-y-3">
            {ageing.map((bucket) => (
              <li key={bucket.id}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[13px] text-ink-700">{bucket.label}</span>
                  <span className="tnum text-[13px] font-medium text-ink-900">
                    {formatINR(bucket.value)}
                  </span>
                </div>
                <div className="mt-1.5">
                  <MiniBar
                    value={bucket.value}
                    max={maxBucket}
                    tone={
                      bucket.id === "current"
                        ? "success"
                        : bucket.id === "1-30"
                          ? "warning"
                          : "danger"
                    }
                  />
                </div>
                <p className="mt-1 text-2xs text-ink-400">{bucket.items.length} invoice(s)</p>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="By customer" description="Largest exposure first" className="lg:col-span-2" flush>
          {invoices.isLoading ? (
            <div className="p-4">
              <Skeleton rows={4} />
            </div>
          ) : byCustomer.length === 0 ? (
            <div className="p-4">
              <EmptyState title="Nothing outstanding" description="Every invoice is settled." />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th className="text-right">Outstanding</th>
                    <th className="text-right">Invoices</th>
                    <th className="text-right">Worst age</th>
                    <th>Share of book</th>
                  </tr>
                </thead>
                <tbody>
                  {byCustomer.map((customer) => (
                    <tr key={customer.name}>
                      <td className="font-medium text-ink-900">{customer.name}</td>
                      <td className="num">{formatINR(customer.value)}</td>
                      <td className="num">{customer.count}</td>
                      <td className="num">
                        <span className={customer.worst > 0 ? "text-danger-700" : "text-ink-500"}>
                          {customer.worst > 0 ? `${customer.worst}d late` : "current"}
                        </span>
                      </td>
                      <td className="w-40">
                        <MiniBar
                          value={customer.value}
                          max={total(open)}
                          tone={customer.worst > 30 ? "danger" : customer.worst > 0 ? "warning" : "brand"}
                        />
                        <span className="mt-1 block text-2xs text-ink-400">
                          {Math.round((customer.value / Math.max(1, total(open))) * 100)}% ·{" "}
                          {formatINRShort(customer.value)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <Card title="Open invoices" flush>
        {open.length === 0 ? (
          <div className="p-4">
            <EmptyState title="No open invoices" />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Invoice</th>
                  {scope.isGroup ? <th>Company</th> : null}
                  <th className="text-right">Issued</th>
                  <th className="text-right">Due</th>
                  <th className="text-right">Total</th>
                  <th>Status</th>
                  <th className="text-right">Age</th>
                </tr>
              </thead>
              <tbody>
                {open
                  .slice()
                  .sort((a, b) => a.due_date.localeCompare(b.due_date))
                  .map((invoice) => {
                    const days = daysUntil(invoice.due_date);
                    return (
                      <tr key={invoice.id}>
                        <td className="font-medium text-ink-900">{invoice.counterparty_name}</td>
                        <td className="font-mono text-xs">{invoice.number}</td>
                        {scope.isGroup ? (
                          <td className="text-xs">{scope.nameOf(invoice.entity_id)}</td>
                        ) : null}
                        <td className="num text-xs">{invoice.issue_date}</td>
                        <td className="num text-xs">{invoice.due_date}</td>
                        <td className="num font-medium">
                          {formatINR(invoice.amount + invoice.tax_amount)}
                        </td>
                        <td>
                          <StatusPill status={invoice.status} />
                        </td>
                        <td className="num">
                          <span
                            className={clsx(
                              days < -30
                                ? "text-danger-700"
                                : days < 0
                                  ? "text-warning-700"
                                  : "text-ink-600",
                            )}
                          >
                            {days < 0 ? `${-days}d late` : `due in ${days}d`}
                          </span>
                        </td>
                      </tr>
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

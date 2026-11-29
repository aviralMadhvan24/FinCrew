"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { formatINR } from "@fincrew/schema";
import { api, type InvoiceRow, type PaymentRow } from "@/lib/api";
import { useScope } from "@/lib/scope";
import { daysUntil } from "@/lib/dates";
import {
  Card,
  EmptyState,
  PageHeader,
  Pill,
  RiskPill,
  Skeleton,
  Stat,
  StatGrid,
  StatusPill,
} from "@/components/ui";

/**
 * Accounts payable: what we owe, what is scheduled, and what a control stopped.
 *
 * The columns are chosen so the three AP failure modes are visible without
 * opening anything: no purchase order, a duplicate, or a payee under an alert.
 */
export default function PayablesPage() {
  const scope = useScope();
  const [status, setStatus] = useState<string>("open");

  const invoiceQueries = useQuery({
    queryKey: ["payables", scope.inScope.map((node) => node.entity.id).join(",")],
    queryFn: async () => {
      const results = await Promise.all(
        scope.inScope.map((node) => api.invoices(node.entity.id, "payable")),
      );
      return results.flat();
    },
    enabled: scope.inScope.length > 0,
  });

  const paymentQueries = useQuery({
    queryKey: ["payments", scope.inScope.map((node) => node.entity.id).join(",")],
    queryFn: async () => {
      const results = await Promise.all(
        scope.inScope.map((node) => api.payments(node.entity.id)),
      );
      return results.flat();
    },
    enabled: scope.inScope.length > 0,
  });

  const invoices = invoiceQueries.data ?? [];
  const payments = paymentQueries.data ?? [];

  const paymentByInvoice = useMemo(() => {
    const map = new Map<string, PaymentRow>();
    for (const payment of payments) {
      if (!payment.invoice_id) continue;
      const existing = map.get(payment.invoice_id);
      // Keep the live one: a superseded proposal is history.
      if (!existing || ["paid", "approved", "scheduled", "blocked"].includes(payment.status)) {
        map.set(payment.invoice_id, payment);
      }
    }
    return map;
  }, [payments]);

  const duplicateHashes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const invoice of invoices) {
      counts.set(invoice.hash, (counts.get(invoice.hash) ?? 0) + 1);
    }
    return new Set([...counts.entries()].filter(([, n]) => n > 1).map(([hash]) => hash));
  }, [invoices]);

  const open = invoices.filter((invoice) =>
    ["received", "matched", "scheduled"].includes(invoice.status),
  );
  const visible = invoices
    .filter((invoice) => {
      if (status === "open") return ["received", "matched", "scheduled"].includes(invoice.status);
      if (status === "all") return true;
      return invoice.status === status;
    })
    .sort((a, b) => a.due_date.localeCompare(b.due_date));

  const total = (list: InvoiceRow[]) =>
    list.reduce((sum, invoice) => sum + invoice.amount + invoice.tax_amount, 0);
  const overdue = open.filter((invoice) => daysUntil(invoice.due_date) < 0);
  const dueThisWeek = open.filter((invoice) => {
    const days = daysUntil(invoice.due_date);
    return days >= 0 && days <= 7;
  });
  const blocked = payments.filter((payment) => payment.status === "blocked");

  return (
    <div className="space-y-5">
      <PageHeader
        title="Payables"
        description={`Supplier invoices, matching status and scheduled payments. Scope: ${scope.entityName}.`}
        actions={
          <Link href="/approvals" className="btn">
            Payment approvals
          </Link>
        }
      />

      <StatGrid cols={4}>
        <Stat
          label="Open payables"
          value={formatINR(total(open))}
          footnote={`${open.length} invoice(s)`}
        />
        <Stat
          label="Due within 7 days"
          value={formatINR(total(dueThisWeek))}
          tone={dueThisWeek.length ? "warning" : "neutral"}
          footnote={`${dueThisWeek.length} invoice(s)`}
        />
        <Stat
          label="Overdue"
          value={formatINR(total(overdue))}
          tone={overdue.length ? "danger" : "success"}
          footnote={overdue.length ? `${overdue.length} invoice(s)` : "nothing overdue"}
        />
        <Stat
          label="Payments held"
          value={formatINR(blocked.reduce((sum, payment) => sum + payment.amount, 0))}
          tone={blocked.length ? "danger" : "neutral"}
          footnote={blocked.length ? `${blocked.length} refused by controls` : "none"}
        />
      </StatGrid>

      {blocked.length > 0 ? (
        <div className="notice notice-danger">
          <span>
            {blocked.length} payment(s) to{" "}
            {[...new Set(blocked.map((payment) => payment.counterparty_name))].join(", ")} were
            refused by the release control and no funds left.{" "}
            <Link href="/risk" className="underline">
              See why
            </Link>
            .
          </span>
        </div>
      ) : null}

      <Card
        title="Supplier invoices"
        description="A missing purchase order, a duplicate hash or a flagged payee is shown on the row."
        actions={
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            className="select"
            aria-label="Filter by status"
          >
            <option value="open">Open</option>
            <option value="matched">Matched</option>
            <option value="received">Received</option>
            <option value="scheduled">Scheduled</option>
            <option value="paid">Paid</option>
            <option value="all">All</option>
          </select>
        }
        flush
      >
        {invoiceQueries.isLoading ? (
          <div className="p-4">
            <Skeleton rows={5} />
          </div>
        ) : visible.length === 0 ? (
          <div className="p-4">
            <EmptyState title="No invoices in this view" description="Change the status filter." />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Supplier</th>
                  <th>Invoice</th>
                  {scope.isGroup ? <th>Company</th> : null}
                  <th>PO</th>
                  <th className="text-right">Net</th>
                  <th className="text-right">Tax</th>
                  <th className="text-right">Total</th>
                  <th className="text-right">Due</th>
                  <th>Status</th>
                  <th>Flags</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((invoice) => {
                  const days = daysUntil(invoice.due_date);
                  const payment = paymentByInvoice.get(invoice.id);
                  const isDuplicate = duplicateHashes.has(invoice.hash);
                  return (
                    <tr key={invoice.id}>
                      <td className="font-medium text-ink-900">{invoice.counterparty_name}</td>
                      <td className="font-mono text-xs">{invoice.number}</td>
                      {scope.isGroup ? (
                        <td className="text-xs">{scope.nameOf(invoice.entity_id)}</td>
                      ) : null}
                      <td className="text-xs">
                        {invoice.po_number ? (
                          <span className="font-mono">{invoice.po_number}</span>
                        ) : (
                          <span className="text-ink-400">none</span>
                        )}
                      </td>
                      <td className="num">{formatINR(invoice.amount)}</td>
                      <td className="num text-ink-500">{formatINR(invoice.tax_amount)}</td>
                      <td className="num font-medium">
                        {formatINR(invoice.amount + invoice.tax_amount)}
                      </td>
                      <td className="num">
                        <span
                          className={clsx(
                            days < 0
                              ? "text-danger-700"
                              : days <= 7
                                ? "text-warning-700"
                                : "text-ink-600",
                          )}
                          title={invoice.due_date}
                        >
                          {invoice.status === "paid"
                            ? invoice.due_date
                            : days < 0
                              ? `${-days}d late`
                              : `${days}d`}
                        </span>
                      </td>
                      <td>
                        <div className="flex flex-wrap items-center gap-1">
                          <StatusPill status={invoice.status} />
                          {payment && payment.status !== "rejected" ? (
                            <StatusPill
                              status={payment.status}
                              title={`Payment ${payment.id}: ${payment.reason}`}
                            />
                          ) : null}
                        </div>
                      </td>
                      <td>
                        <div className="flex flex-wrap items-center gap-1">
                          {invoice.counterparty_risk >= 45 ? (
                            <RiskPill score={invoice.counterparty_risk} />
                          ) : null}
                          {isDuplicate ? (
                            <Pill tone="danger" title="Same supplier, number and amount as another invoice">
                              duplicate
                            </Pill>
                          ) : null}
                          {!invoice.po_number && invoice.amount >= 5_000_000 ? (
                            <Pill tone="warning" title="No purchase order and above the review threshold">
                              no PO
                            </Pill>
                          ) : null}
                          {invoice.extraction_confidence !== null &&
                          invoice.extraction_confidence < 85 ? (
                            <Pill
                              tone="warning"
                              title="Low-confidence document extraction — needs a human read"
                            >
                              {invoice.extraction_confidence}% read
                            </Pill>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Payment runs" description="Every payment the AP agent has proposed, and its outcome." flush>
        {payments.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No payments proposed yet"
              description="Run the AP agent to build a payment run."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Payee</th>
                  {scope.isGroup ? <th>Company</th> : null}
                  <th className="text-right">Amount</th>
                  <th className="text-right">Scheduled</th>
                  <th>Status</th>
                  <th>Proposed by</th>
                  <th>Approved by</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {payments
                  .slice()
                  .sort((a, b) => b.scheduled_for.localeCompare(a.scheduled_for))
                  .slice(0, 40)
                  .map((payment) => (
                    <tr key={payment.id}>
                      <td className="font-medium text-ink-900">{payment.counterparty_name}</td>
                      {scope.isGroup ? (
                        <td className="text-xs">{scope.nameOf(payment.entity_id)}</td>
                      ) : null}
                      <td className="num">{formatINR(payment.amount)}</td>
                      <td className="num text-xs">{payment.scheduled_for}</td>
                      <td>
                        <StatusPill status={payment.status} />
                      </td>
                      <td className="text-xs">{payment.created_by}</td>
                      <td className="text-xs">{payment.approved_by ?? "—"}</td>
                      <td className="max-w-[22rem] text-xs text-ink-500">
                        <span className="line-clamp-2">{payment.reason}</span>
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

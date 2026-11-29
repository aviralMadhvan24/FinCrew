"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatINR, formatINRShort, paiseToRupees } from "@fincrew/schema";
import { api } from "@/lib/api";
import { useScope } from "@/lib/scope";
import {
  Card,
  EmptyState,
  KeyValue,
  PageHeader,
  Pill,
  Skeleton,
  Stat,
  StatGrid,
  StatusPill,
} from "@/components/ui";
import { useChartTheme } from "@/lib/theme";

/**
 * Treasury: cash where it actually sits, whether the books agree with the bank,
 * and the inter-company position — which is the whole reason a group needs this
 * screen rather than one bank app per company.
 */
export default function TreasuryPage() {
  const scope = useScope();
  const chart = useChartTheme();
  const primary = scope.entityId ?? scope.entities[0]?.entity.id ?? "";

  const banks = useQuery({
    queryKey: ["bankAll", scope.inScope.map((node) => node.entity.id).join(",")],
    queryFn: async () => {
      const results = await Promise.all(
        scope.inScope.map(async (node) => ({
          entityId: node.entity.id,
          data: await api.bank(node.entity.id),
        })),
      );
      return results;
    },
    enabled: scope.inScope.length > 0,
  });

  const recon = useQuery({
    queryKey: ["reconAll", scope.inScope.map((node) => node.entity.id).join(",")],
    queryFn: async () => {
      const results = await Promise.all(
        scope.inScope.map(async (node) => ({
          entityId: node.entity.id,
          data: await api.reconciliation(node.entity.id),
        })),
      );
      return results;
    },
    enabled: scope.inScope.length > 0,
  });

  const intercompany = useQuery({ queryKey: ["intercompany"], queryFn: api.intercompany });
  const series = useQuery({
    queryKey: ["series", primary],
    queryFn: () => api.series(primary),
    enabled: Boolean(primary),
  });

  const accounts = (banks.data ?? []).flatMap((entry) =>
    entry.data.accounts.map((account) => ({ ...account, entityId: entry.entityId })),
  );
  const transactions = (banks.data ?? []).flatMap((entry) =>
    entry.data.transactions.map((txn) => ({ ...txn, entityId: entry.entityId })),
  );
  const cash = accounts.reduce((sum, account) => sum + account.balance, 0);
  const unmatched = (recon.data ?? []).reduce((sum, entry) => sum + entry.data.unmatched, 0);
  const difference = (recon.data ?? []).reduce((sum, entry) => sum + entry.data.difference, 0);

  const burn = scope.inScope.reduce((sum, node) => sum + node.net_burn_per_month, 0);
  const shortest = scope.inScope
    .filter((node) => node.runway_months !== null)
    .sort((a, b) => (a.runway_months ?? 99) - (b.runway_months ?? 99))[0];

  /**
   * A 13-week projection from the last three closed months, the same basis the
   * Treasury agent uses — so the chart and the agent's proposal agree.
   */
  const recent = (series.data ?? []).slice(-3);
  const weeklyNet =
    recent.length > 0
      ? recent.reduce((sum, point) => sum + point.profit, 0) / recent.length / (52 / 12)
      : 0;
  const openingCash = scope.inScope.find((node) => node.entity.id === primary)?.cash ?? 0;
  const floor =
    recent.length > 0 ? recent.reduce((sum, point) => sum + point.expenses, 0) / recent.length : 0;
  const forecast = Array.from({ length: 13 }, (_, index) => {
    const week = index + 1;
    const value = openingCash + weeklyNet * week;
    return {
      week: `W${week}`,
      Cash: paiseToRupees(value),
      breach: value < floor,
    };
  });
  const breachWeek = forecast.findIndex((point) => point.breach) + 1;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Treasury"
        description={`Cash across banks and companies, a 13-week forecast, and the inter-company position. Scope: ${scope.entityName}.`}
        actions={
          <Link href="/agents" className="btn btn-primary">
            Run the Treasury agent
          </Link>
        }
      />

      <StatGrid cols={4}>
        <Stat label="Cash across banks" value={formatINR(cash)} footnote={`${accounts.length} account(s)`} />
        <Stat
          label="Net burn per month"
          value={burn ? formatINR(burn) : "—"}
          tone={burn ? "warning" : "success"}
          footnote={burn ? "average of the last three closed months" : "no company is burning"}
        />
        <Stat
          label="Shortest runway"
          value={shortest ? `${shortest.runway_months} months` : "profitable"}
          tone={
            shortest && (shortest.runway_months ?? 99) < 6
              ? "danger"
              : shortest && (shortest.runway_months ?? 99) < 12
                ? "warning"
                : "success"
          }
          footnote={shortest?.entity.name ?? "every company covers its costs"}
        />
        <Stat
          label="Book vs bank"
          value={formatINR(difference)}
          tone={difference === 0 ? "success" : "danger"}
          footnote={
            difference === 0
              ? `reconciled · ${unmatched} line(s) uncategorised`
              : "investigate before close"
          }
        />
      </StatGrid>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card
          title="13-week cash forecast"
          description={`${scope.nameOf(primary)} · from the last three closed months. The dashed floor is one month of spend.`}
          className="lg:col-span-2"
        >
          {forecast.length === 0 || !primary ? (
            <Skeleton rows={4} />
          ) : (
            <>
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={forecast} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke={chart.grid} vertical={false} />
                  <XAxis dataKey="week" tick={chart.axis} stroke={chart.axisLine} />
                  <YAxis
                    tick={chart.axis}
                    stroke={chart.axisLine}
                    width={58}
                    tickFormatter={(value: number) => formatINRShort(value * 100)}
                  />
                  <Tooltip
                    contentStyle={chart.tooltip}
                    formatter={(value: number) => formatINR(Math.round(value * 100))}
                  />
                  <Bar dataKey="Cash" radius={[3, 3, 0, 0]} maxBarSize={26}>
                    {forecast.map((point) => (
                      <Cell key={point.week} fill={point.breach ? chart.negative : chart.series[0]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
              <p className="mt-2 text-xs text-ink-500">
                {breachWeek > 0 ? (
                  <>
                    Projected to fall below the one-month floor of{" "}
                    <strong className="tnum text-ink-900">{formatINR(floor)}</strong> in week{" "}
                    <strong className="text-danger-700">{breachWeek}</strong>. The Treasury agent
                    proposes an inter-company facility rather than outside money.
                  </>
                ) : (
                  <>
                    Stays above the one-month floor of{" "}
                    <strong className="tnum text-ink-900">{formatINR(floor)}</strong> for the full
                    quarter.
                  </>
                )}
              </p>
            </>
          )}
        </Card>

        <Card title="Bank accounts">
          {banks.isLoading ? (
            <Skeleton rows={4} />
          ) : (
            <KeyValue
              items={accounts.map((account) => ({
                label: `${account.bank_name} ${account.account_no_masked}${
                  scope.isGroup ? ` · ${scope.nameOf(account.entityId)}` : ""
                }`,
                value: formatINR(account.balance),
              }))}
            />
          )}
          <div className="mt-3 border-t border-line pt-3">
            <div className="flex items-baseline justify-between">
              <span className="label">Total</span>
              <span className="metric-sm">{formatINR(cash)}</span>
            </div>
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title="Inter-company position"
          description="Sales and loans between companies, and whether they have been eliminated at group level."
          flush
        >
          {(intercompany.data ?? []).length === 0 ? (
            <div className="p-4">
              <EmptyState title="No inter-company transactions" />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>From → to</th>
                    <th>Type</th>
                    <th className="text-right">Amount</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {(intercompany.data ?? []).slice(0, 10).map((txn) => (
                    <tr key={txn.id}>
                      <td className="num text-xs">{txn.date}</td>
                      <td className="text-xs">
                        {scope.nameOf(txn.from_entity)} → {scope.nameOf(txn.to_entity)}
                      </td>
                      <td>
                        <Pill>{txn.type}</Pill>
                      </td>
                      <td className="num">{formatINR(txn.amount)}</td>
                      <td>
                        <StatusPill status={txn.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="card-foot">
            A <strong>booked</strong> row is still in both sets of books; the Controller agent
            proposes the entry that removes it at group level.
          </div>
        </Card>

        <Card
          title="Bank reconciliation"
          description="Lines the bank sent that the books have not categorised yet."
          flush
        >
          {transactions.filter((txn) => !txn.matched_entry_id).length === 0 ? (
            <div className="p-4">
              <EmptyState title="Fully reconciled" description="Every bank line is matched to an entry." />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Date</th>
                    {scope.isGroup ? <th>Company</th> : null}
                    <th>Narration</th>
                    <th className="text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {transactions
                    .filter((txn) => !txn.matched_entry_id)
                    .map((txn) => (
                      <tr key={txn.id}>
                        <td className="num text-xs">{txn.date}</td>
                        {scope.isGroup ? (
                          <td className="text-xs">{scope.nameOf(txn.entityId)}</td>
                        ) : null}
                        <td className="font-mono text-xs">{txn.ref}</td>
                        <td className="num">
                          <span className={txn.amount < 0 ? "text-danger-700" : "text-success-700"}>
                            {formatINR(txn.amount)}
                          </span>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="card-foot">
            {unmatched} unmatched line(s). Book-to-bank difference{" "}
            <strong className={difference === 0 ? "text-success-700" : "text-danger-700"}>
              {formatINR(difference)}
            </strong>
            .
          </div>
        </Card>
      </div>
    </div>
  );
}

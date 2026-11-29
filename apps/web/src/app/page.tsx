"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatINR, formatINRShort, paiseToRupees } from "@fincrew/schema";
import { api } from "@/lib/api";
import { useScope, sumInScope } from "@/lib/scope";
import { daysUntil, formatDateTime } from "@/lib/dates";
import {
  ApprovalCard,
  Card,
  EmptyState,
  MiniBar,
  PageHeader,
  Pill,
  RiskPill,
  Skeleton,
  Stat,
  StatGrid,
  StatusPill,
} from "@/components/ui";
import { useMap } from "@/lib/store";
import { useChartTheme } from "@/lib/theme";

/**
 * The dashboard. What a CFO needs in the first ten seconds: how much cash,
 * how long it lasts, what is waiting on them, and what is on fire.
 */
export default function DashboardPage() {
  const scope = useScope();
  const chart = useChartTheme();
  const setScopeEntity = useMap((s) => s.setScopeEntity);
  const events = useMap((s) => s.events);

  const cons = useQuery({ queryKey: ["consolidation"], queryFn: api.consolidation });
  const group = useQuery({ queryKey: ["groupMap"], queryFn: api.groupMap });
  const tasks = useQuery({ queryKey: ["tasks", "all"], queryFn: () => api.tasks({}) });
  const alerts = useQuery({ queryKey: ["alerts"], queryFn: () => api.alerts() });

  const primaryEntityId = scope.entityId ?? scope.entities[0]?.entity.id ?? "";
  const series = useQuery({
    queryKey: ["series", primaryEntityId],
    queryFn: () => api.series(primaryEntityId),
    enabled: Boolean(primaryEntityId),
  });

  const scopedTasks = (tasks.data ?? []).filter(
    (task) => !scope.entityId || task.entity_id === scope.entityId,
  );
  const waiting = scopedTasks.filter((task) => task.status === "open");
  const held = scopedTasks.filter((task) => task.status === "blocked");
  const scopedAlerts = (alerts.data ?? []).filter(
    (alert) =>
      (!scope.entityId || alert.entity_id === scope.entityId) &&
      alert.status !== "dismissed" &&
      alert.status !== "reported",
  );

  const cash = scope.isGroup
    ? (cons.data?.consolidated.cash ?? 0)
    : sumInScope(scope, (node) => node.cash);
  const revenue = scope.isGroup
    ? (cons.data?.consolidated.revenue ?? 0)
    : sumInScope(scope, (node) => node.revenue);
  const profit = scope.isGroup
    ? (cons.data?.consolidated.profit ?? 0)
    : sumInScope(scope, (node) => node.revenue - node.expenses);
  const waitingValue = waiting.reduce(
    (total, task) => total + (Number(task.payload.amount) || 0),
    0,
  );
  const heldValue = held.reduce((total, task) => total + (Number(task.payload.amount) || 0), 0);

  const worstRunway = scope.inScope
    .filter((node) => node.runway_months !== null)
    .sort((a, b) => (a.runway_months ?? 99) - (b.runway_months ?? 99))[0];

  const months = (series.data ?? []).map((point) => ({
    month: point.month.slice(2),
    Revenue: paiseToRupees(point.revenue),
    Expenses: paiseToRupees(point.expenses),
    Cash: paiseToRupees(point.cash_close),
  }));

  return (
    <div className="space-y-5">
      <PageHeader
        title={scope.isGroup ? "Group dashboard" : scope.entityName}
        description={
          scope.isGroup
            ? "Consolidated position across every company, after inter-company eliminations."
            : "Company position, from posted ledger entries only."
        }
        actions={
          <>
            <Link href="/approvals" className="btn">
              {waiting.length > 0 ? `Review ${waiting.length} approval(s)` : "Approvals"}
            </Link>
            <Link href="/agents" className="btn btn-primary">
              Run the agents
            </Link>
          </>
        }
      />

      {/* ------------------------------------------------------ headline stats */}
      <StatGrid cols={5}>
        <Stat
          label="Cash on hand"
          value={formatINR(cash)}
          footnote={scope.isGroup ? "across all bank accounts" : "across this company's accounts"}
        />
        <Stat
          label="Revenue (posted)"
          value={formatINR(revenue)}
          footnote={scope.isGroup ? "net of inter-company sales" : "this company's books"}
        />
        <Stat
          label="Profit"
          value={formatINR(profit)}
          tone={profit >= 0 ? "success" : "danger"}
          footnote="six months of posted entries"
        />
        <Stat
          label="Runway"
          value={
            worstRunway
              ? `${worstRunway.runway_months} mo`
              : scope.loading
                ? "—"
                : "profitable"
          }
          tone={
            worstRunway === undefined
              ? "success"
              : (worstRunway.runway_months ?? 99) < 6
                ? "danger"
                : (worstRunway.runway_months ?? 99) < 12
                  ? "warning"
                  : "success"
          }
          footnote={worstRunway ? `shortest: ${worstRunway.entity.name}` : "no company is burning"}
        />
        <Stat
          label="Awaiting approval"
          value={formatINR(waitingValue)}
          tone={waiting.length > 0 ? "warning" : "neutral"}
          footnote={`${waiting.length} item(s)${held.length ? ` · ${held.length} held by controls` : ""}`}
        />
      </StatGrid>

      {/* ------------------------------------------------------- action needed */}
      {held.length > 0 || scopedAlerts.some((alert) => alert.score >= 70) ? (
        <div className="notice notice-danger">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="mt-0.5 shrink-0" aria-hidden>
            <path d="M12 9v4M12 17h.01" strokeLinecap="round" />
            <path d="M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
          </svg>
          <span>
            <strong>{held.length} payment(s)</strong> worth {formatINR(heldValue)} are held by
            controls, and{" "}
            <strong>{scopedAlerts.filter((alert) => alert.score >= 70).length} high-risk alert(s)</strong>{" "}
            are open. No funds have left.{" "}
            <Link href="/risk" className="underline">
              Open the risk queue
            </Link>
            .
          </span>
        </div>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-3">
        {/* ------------------------------------------------------------ charts */}
        <Card
          title="Revenue and cost by month"
          description={scope.isGroup ? scope.entities[0]?.entity.name : scope.entityName}
          className="xl:col-span-2"
        >
          {months.length === 0 ? (
            <Skeleton rows={4} />
          ) : (
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={months} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid stroke={chart.grid} vertical={false} />
                <XAxis dataKey="month" tick={chart.axis} stroke={chart.axisLine} />
                <YAxis
                  tick={chart.axis}
                  stroke={chart.axisLine}
                  width={58}
                  tickFormatter={(value: number) => formatINRShort(value * 100)}
                />
                <Tooltip
                  contentStyle={chart.tooltip}
                  formatter={(value: number, name) => [formatINR(Math.round(value * 100)), name]}
                />
                <Legend wrapperStyle={{ fontSize: 11, color: chart.axis.fill }} />
                <Bar dataKey="Revenue" fill={chart.series[0]} radius={[3, 3, 0, 0]} maxBarSize={28} />
                <Bar dataKey="Expenses" fill={chart.neutral} radius={[3, 3, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </Card>

        <Card title="Cash at month end">
          {months.length === 0 ? (
            <Skeleton rows={4} />
          ) : (
            <ResponsiveContainer width="100%" height={240}>
              <AreaChart data={months} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <defs>
                  <linearGradient id="cash" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={chart.series[0]} stopOpacity={0.28} />
                    <stop offset="100%" stopColor={chart.series[0]} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke={chart.grid} vertical={false} />
                <XAxis dataKey="month" tick={chart.axis} stroke={chart.axisLine} />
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
                <Area dataKey="Cash" stroke={chart.series[0]} strokeWidth={2} fill="url(#cash)" />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </Card>
      </div>

      {/* --------------------------------------------------------- companies */}
      {scope.isGroup ? (
        <Card
          title="Companies"
          description="Height of the bar is revenue; colour follows runway."
          flush
        >
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Company</th>
                  <th className="text-right">Cash</th>
                  <th className="text-right">Revenue</th>
                  <th className="text-right">Monthly burn</th>
                  <th>Runway</th>
                  <th className="text-right">Approvals</th>
                  <th className="text-right">Alerts</th>
                  <th className="text-right">Agents on</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {scope.entities.map((node) => {
                  const maxRevenue = Math.max(...scope.entities.map((e) => e.revenue), 1);
                  const runway = node.runway_months;
                  const tone =
                    runway === null || runway >= 12
                      ? "success"
                      : runway >= 6
                        ? "warning"
                        : "danger";
                  return (
                    <tr key={node.entity.id}>
                      <td>
                        <button
                          type="button"
                          className="link text-left"
                          onClick={() => setScopeEntity(node.entity.id)}
                        >
                          {node.entity.name}
                        </button>
                        <div className="mt-1 w-28">
                          <MiniBar value={node.revenue} max={maxRevenue} tone={tone} />
                        </div>
                      </td>
                      <td className="num">{formatINR(node.cash)}</td>
                      <td className="num">{formatINR(node.revenue)}</td>
                      <td className="num">
                        {node.net_burn_per_month ? formatINR(node.net_burn_per_month) : "—"}
                      </td>
                      <td>
                        <Pill tone={tone as "success" | "warning" | "danger"}>
                          {runway === null ? "profitable" : `${runway} months`}
                        </Pill>
                      </td>
                      <td className="num">{node.open_approvals || "—"}</td>
                      <td className="num">
                        {node.open_alerts ? (
                          <span className="text-danger-700">{node.open_alerts}</span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="num">{node.agents_enabled}</td>
                      <td className="text-right">
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setScopeEntity(node.entity.id)}
                        >
                          View
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {cons.data ? (
            <div className="card-foot flex flex-wrap items-center gap-x-6 gap-y-1">
              <span>
                Gross revenue <strong className="tnum text-ink-900">{formatINR(cons.data.gross.revenue)}</strong>
              </span>
              <span>
                Eliminated{" "}
                <strong className="tnum text-ink-900">{formatINR(cons.data.eliminated)}</strong>
              </span>
              <span>
                Still to eliminate{" "}
                <strong
                  className={
                    cons.data.pending_elimination > 0
                      ? "tnum text-warning-700"
                      : "tnum text-ink-900"
                  }
                >
                  {formatINR(cons.data.pending_elimination)}
                </strong>
              </span>
              <Link href="/ledger" className="link ml-auto">
                Open the ledger →
              </Link>
            </div>
          ) : null}
        </Card>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-3">
        {/* -------------------------------------------------------- approvals */}
        <Card
          title="Waiting on you"
          description={`${waiting.length} item(s) need a decision`}
          actions={
            <Link href="/approvals" className="btn btn-sm">
              See all
            </Link>
          }
          className="xl:col-span-2"
        >
          {tasks.isLoading ? (
            <Skeleton rows={3} />
          ) : waiting.length === 0 ? (
            <EmptyState
              title="Nothing is waiting"
              description="When an agent proposes a payment, entry, filing or loan, it appears here."
              action={
                <Link href="/agents" className="btn btn-primary btn-sm">
                  Run the agents
                </Link>
              }
            />
          ) : (
            <ul className="space-y-3">
              {waiting.slice(0, 3).map((task) => (
                <li key={task.id}>
                  <ApprovalCard task={task} compact />
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/* ------------------------------------------------------------ risk */}
        <Card
          title="Open risk alerts"
          actions={
            <Link href="/risk" className="btn btn-sm">
              Investigate
            </Link>
          }
        >
          {alerts.isLoading ? (
            <Skeleton rows={3} />
          ) : scopedAlerts.length === 0 ? (
            <EmptyState title="No open alerts" description="Watch found nothing to escalate." />
          ) : (
            <ul className="divide-y divide-line">
              {scopedAlerts.slice(0, 5).map((alert) => (
                <li key={alert.id} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
                  <RiskPill score={alert.score} />
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium text-ink-900">
                      {alert.subject_label}
                    </p>
                    <p className="line-clamp-2 text-xs text-ink-500">{alert.detail}</p>
                    <p className="mt-0.5 text-2xs text-ink-400">
                      {scope.nameOf(alert.entity_id)} · {alert.rule_or_model}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        {/* ------------------------------------------------------- deadlines */}
        <Card
          title="Upcoming deadlines"
          actions={
            <Link href="/compliance" className="btn btn-sm">
              Calendar
            </Link>
          }
          className="xl:col-span-2"
          flush
        >
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Obligation</th>
                  <th>Company</th>
                  <th>Type</th>
                  <th className="text-right">Due</th>
                  <th className="text-right">In</th>
                </tr>
              </thead>
              <tbody>
                {(group.data?.upcoming_obligations ?? [])
                  .filter((item) => !scope.entityId || item.entity_id === scope.entityId)
                  .slice(0, 6)
                  .map((obligation) => {
                    const days = daysUntil(obligation.due_date);
                    return (
                      <tr key={obligation.id}>
                        <td className="font-medium text-ink-900">{obligation.label}</td>
                        <td>{scope.nameOf(obligation.entity_id)}</td>
                        <td>
                          <Pill>{obligation.type}</Pill>
                        </td>
                        <td className="num">{obligation.due_date}</td>
                        <td className="num">
                          <span
                            className={
                              days <= 10
                                ? "text-danger-700"
                                : days <= 45
                                  ? "text-warning-700"
                                  : "text-ink-600"
                            }
                          >
                            {days} days
                          </span>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </Card>

        {/* ----------------------------------------------------- live events */}
        <Card title="Activity" description="Live from the gateway">
          {events.length === 0 ? (
            <p className="text-[13px] text-ink-500">
              Nothing yet. Agent runs, approvals and alerts appear here as they happen.
            </p>
          ) : (
            <ul className="divide-y divide-line">
              {events.slice(0, 7).map((event, index) => (
                <li key={`${event.at}-${index}`} className="py-2 first:pt-0 last:pb-0">
                  <div className="flex items-start gap-2">
                    <StatusPill
                      status={
                        event.kind === "alert"
                          ? "blocked"
                          : event.kind === "task"
                            ? "open"
                            : "approved"
                      }
                    />
                    <div className="min-w-0">
                      <p className="truncate text-[13px] text-ink-900">{event.label}</p>
                      <p className="truncate text-xs text-ink-500">{event.detail}</p>
                      <p className="text-2xs text-ink-400">{formatDateTime(event.at)}</p>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

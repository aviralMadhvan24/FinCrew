"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { formatINR, formatINRShort } from "@fincrew/schema";
import { api } from "@/lib/api";
import { useScope } from "@/lib/scope";
import {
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

const STATUSES = ["investigating", "confirmed", "dismissed", "reported"] as const;

const FEATURE_LABEL: Record<string, string> = {
  fan_in: "Many unrelated payers",
  fan_out: "Money leaves to several accounts",
  pass_through: "Keeps almost nothing",
  velocity_new_account: "High value through a new account",
  account_age: "Account barely exists",
  kyc: "Identity checks incomplete",
  device_reuse: "Same device onboarded another party",
  layering_chain: "Chained onward to a cash-out",
};

/**
 * The investigator's screen.
 *
 * A score on its own is not evidence. Every alert here opens into the features
 * that produced it, the chain the money took, and what the detection actually
 * stopped — which is what somebody has to sign before a report is filed.
 */
/**
 * Deep links (?alert=… / ?subject=…) read the query string, which needs a
 * Suspense boundary or the whole route opts out of prerendering.
 */
export default function RiskPage() {
  return (
    <Suspense fallback={<Card><Skeleton rows={8} /></Card>}>
      <RiskWorkspace />
    </Suspense>
  );
}

function RiskWorkspace() {
  const scope = useScope();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const [subject, setSubject] = useState<string | null>(null);

  const alerts = useQuery({ queryKey: ["alerts"], queryFn: () => api.alerts() });
  const graph = useQuery({ queryKey: ["riskGraph"], queryFn: api.riskGraph });
  const counterparties = useQuery({ queryKey: ["counterparties"], queryFn: api.counterparties });

  const scopedAlerts = (alerts.data ?? []).filter(
    (alert) => !scope.entityId || alert.entity_id === scope.entityId,
  );

  // A deep link from search or the dashboard selects its subject.
  useEffect(() => {
    const fromSubject = params.get("subject");
    const fromAlert = params.get("alert");
    if (fromSubject) setSubject(fromSubject);
    else if (fromAlert) {
      const alert = (alerts.data ?? []).find((candidate) => candidate.id === fromAlert);
      if (alert) setSubject(alert.subject_id);
    }
  }, [params, alerts.data]);

  const selected = subject ?? scopedAlerts[0]?.subject_id ?? null;
  const caseView = useQuery({
    queryKey: ["riskCase", selected],
    queryFn: () => api.riskCase(selected!),
    enabled: Boolean(selected),
  });

  const scan = useMutation({
    mutationFn: api.riskScan,
    onSuccess: () => void queryClient.invalidateQueries(),
  });
  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => api.setAlertStatus(id, status),
    onSuccess: () => void queryClient.invalidateQueries(),
  });

  const payments = useQuery({
    queryKey: ["paymentsRisk", scope.inScope.map((node) => node.entity.id).join(",")],
    queryFn: async () => {
      const results = await Promise.all(
        scope.inScope.map(async (node) => ({
          entityId: node.entity.id,
          items: await api.payments(node.entity.id),
        })),
      );
      return results.flatMap((entry) =>
        entry.items.map((item) => ({ ...item, entityId: entry.entityId })),
      );
    },
    enabled: scope.inScope.length > 0,
  });
  const held = (payments.data ?? []).filter((payment) => payment.status === "blocked");

  const flagged = useMemo(
    () => (counterparties.data ?? []).filter((party) => party.risk_score >= 45),
    [counterparties.data],
  );
  const selectedAlert = scopedAlerts.find((alert) => alert.subject_id === selected);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Risk & fraud"
        description="Transaction monitoring over the settlement graph: fan-in, fan-out, pass-through, velocity, device reuse, and layering chains up to three hops."
        actions={
          <button
            type="button"
            className="btn btn-primary"
            disabled={scan.isPending}
            onClick={() => scan.mutate()}
          >
            {scan.isPending ? "Scanning…" : "Re-scan the graph"}
          </button>
        }
      />

      {scan.data ? (
        <div className="notice notice-info">
          <span>
            Scanned {scan.data.scanned} nodes in {scan.data.ms} ms · {scan.data.alerts} alert(s) ·
            deepest chain {scan.data.max_hops} hops.
          </span>
        </div>
      ) : null}

      <StatGrid cols={4}>
        <Stat
          label="Open alerts"
          value={String(
            scopedAlerts.filter((alert) => alert.status === "open" || alert.status === "investigating")
              .length,
          )}
          tone={scopedAlerts.length ? "warning" : "success"}
        />
        <Stat
          label="Highest score"
          value={String(scopedAlerts[0]?.score ?? 0)}
          tone={(scopedAlerts[0]?.score ?? 0) >= 85 ? "danger" : "neutral"}
          footnote={scopedAlerts[0]?.subject_label}
        />
        <Stat
          label="Payments held"
          value={formatINR(held.reduce((sum, payment) => sum + payment.amount, 0))}
          tone={held.length ? "danger" : "success"}
          footnote={held.length ? `${held.length} refused · no funds left` : "nothing held"}
        />
        <Stat
          label="Flagged counterparties"
          value={String(flagged.length)}
          footnote="score 45 or above"
        />
      </StatGrid>

      <div className="grid gap-4 xl:grid-cols-[22rem_1fr]">
        {/* ------------------------------------------------------- alert queue */}
        <Card title="Alert queue" description="Highest score first" flush className="h-fit">
          {alerts.isLoading ? (
            <div className="p-4">
              <Skeleton rows={5} />
            </div>
          ) : scopedAlerts.length === 0 ? (
            <div className="p-4">
              <EmptyState title="No alerts" description="Re-scan the graph after seeding." />
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {scopedAlerts.map((alert) => (
                <li key={alert.id}>
                  <button
                    type="button"
                    onClick={() => setSubject(alert.subject_id)}
                    className={clsx(
                      "w-full px-4 py-3 text-left transition",
                      selected === alert.subject_id ? "bg-brand-50" : "hover:bg-surface-subtle",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] font-medium text-ink-900">
                          {alert.subject_label}
                        </span>
                        <span className="mt-0.5 block text-2xs text-ink-500">
                          {scope.nameOf(alert.entity_id)} · {alert.rule_or_model}
                        </span>
                      </span>
                      <RiskPill score={alert.score} />
                    </div>
                    <div className="mt-1.5">
                      <MiniBar
                        value={alert.score}
                        max={100}
                        tone={alert.score >= 70 ? "danger" : "warning"}
                      />
                    </div>
                    <div className="mt-1.5">
                      <StatusPill status={alert.status} />
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/* ---------------------------------------------------------- case view */}
        <div className="space-y-4">
          <Card
            title="Case file"
            description={
              selectedAlert
                ? `${selectedAlert.rule_or_model} · raised ${selectedAlert.created_at.slice(0, 10)}`
                : undefined
            }
            actions={
              selectedAlert ? (
                <div className="flex flex-wrap gap-1.5">
                  {STATUSES.map((status) => (
                    <button
                      key={status}
                      type="button"
                      className={clsx("btn btn-sm", selectedAlert.status === status && "btn-primary")}
                      disabled={setStatus.isPending || selectedAlert.status === status}
                      onClick={() => setStatus.mutate({ id: selectedAlert.id, status })}
                    >
                      {status}
                    </button>
                  ))}
                </div>
              ) : null
            }
          >
            {!selected ? (
              <EmptyState title="Select an alert" description="Pick a case from the queue." />
            ) : caseView.isLoading ? (
              <Skeleton rows={6} />
            ) : !caseView.data ? (
              <EmptyState title="No case for this subject" />
            ) : (
              <div className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h3 className="text-base font-semibold text-ink-900">
                      {caseView.data.subject.label}
                    </h3>
                    <p className="mt-0.5 text-xs text-ink-500">
                      {caseView.data.subject.kind} · KYC {caseView.data.subject.kyc_status} · first
                      seen {caseView.data.subject.first_seen}
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="label">Risk score</div>
                    <div
                      className={clsx(
                        "metric",
                        caseView.data.score >= 70 ? "text-danger-700" : "text-warning-700",
                      )}
                    >
                      {caseView.data.score}
                      <span className="text-sm font-normal text-ink-400">/100</span>
                    </div>
                  </div>
                </div>

                {/* What fired */}
                <div>
                  <h4 className="label mb-2">Why this fired</h4>
                  <ul className="space-y-2.5">
                    {caseView.data.features.map((feature) => (
                      <li key={feature.name}>
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="text-[13px] font-medium text-ink-900">
                            {FEATURE_LABEL[feature.name] ?? feature.name.replace(/_/g, " ")}
                          </span>
                          <span className="tnum shrink-0 text-xs font-medium text-warning-700">
                            +{feature.points}
                          </span>
                        </div>
                        <p className="text-xs text-ink-600">{feature.value}</p>
                        <div className="mt-1">
                          <MiniBar value={feature.points} max={30} tone="warning" />
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* The chain */}
                {caseView.data.path_labels.length > 1 ? (
                  <div>
                    <h4 className="label mb-2">Where the money went</h4>
                    <ol className="flex flex-wrap items-center gap-1.5">
                      {caseView.data.path_labels.map((label, index) => (
                        <li key={`${label}-${index}`} className="flex items-center gap-1.5">
                          {index > 0 ? (
                            <span className="text-danger-600" aria-hidden>
                              →
                            </span>
                          ) : null}
                          <span
                            className={clsx(
                              "rounded-md border px-2 py-1 text-xs",
                              index === 0
                                ? "border-danger-200 bg-danger-50 font-medium text-danger-700"
                                : "border-line bg-surface-subtle text-ink-700",
                            )}
                          >
                            {label}
                          </span>
                        </li>
                      ))}
                    </ol>
                    <p className="mt-2 text-xs text-ink-500">
                      {caseView.data.path_labels.length - 1} hop(s) from the flagged party to a
                      cash-out, found by a bounded search over the settlement feed.
                    </p>
                  </div>
                ) : null}

                {/* Neighbours */}
                <div>
                  <h4 className="label mb-2">Counterparties in the graph</h4>
                  <div className="overflow-x-auto">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Direction</th>
                          <th>Party</th>
                          <th>Edge</th>
                          <th className="text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {caseView.data.neighbours.map((neighbour, index) => (
                          <tr key={`${neighbour.node.id}-${index}`}>
                            <td>
                              <Pill tone={neighbour.direction === "in" ? "info" : "neutral"}>
                                {neighbour.direction === "in" ? "pays in" : "pays out"}
                              </Pill>
                            </td>
                            <td className="font-medium text-ink-900">{neighbour.node.label}</td>
                            <td className="text-xs">{neighbour.kind}</td>
                            <td className="num">
                              {neighbour.amount > 0 ? formatINR(neighbour.amount) : "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {selectedAlert ? (
                  <div className="notice notice-danger">
                    <span>
                      Payments to this party are refused by the release control in every company of
                      the group while this alert is open.{" "}
                      {held.length > 0
                        ? `${held.length} payment(s) worth ${formatINR(
                            held.reduce((sum, payment) => sum + payment.amount, 0),
                          )} are held.`
                        : ""}
                    </span>
                  </div>
                ) : null}
              </div>
            )}
          </Card>

          {/* --------------------------------------------------- held payments */}
          {held.length > 0 ? (
            <Card title="Payments held by controls" flush>
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Payee</th>
                      <th>Company</th>
                      <th className="text-right">Amount</th>
                      <th>Proposed by</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {held.map((payment) => (
                      <tr key={payment.id}>
                        <td className="font-medium text-ink-900">{payment.counterparty_name}</td>
                        <td className="text-xs">{scope.nameOf(payment.entityId)}</td>
                        <td className="num">{formatINR(payment.amount)}</td>
                        <td className="text-xs">{payment.created_by}</td>
                        <td>
                          <StatusPill status={payment.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : null}

          {/* ---------------------------------------------------- the graph */}
          <Card
            title="Settlement graph"
            description="Every counterparty the feed has seen, sorted by score. Click a name to open its case."
            flush
          >
            {graph.isLoading ? (
              <div className="p-4">
                <Skeleton rows={5} />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Party</th>
                      <th className="text-right">Received</th>
                      <th className="text-right">Sent on</th>
                      <th className="text-right">Payers</th>
                      <th className="text-right">Payees</th>
                      <th>KYC</th>
                      <th className="text-right">Score</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...(graph.data?.nodes ?? [])]
                      .filter((node) => node.kind !== "device")
                      .sort((a, b) => b.risk_score - a.risk_score || b.in_amount - a.in_amount)
                      .slice(0, 18)
                      .map((node) => (
                        <tr key={node.id}>
                          <td>
                            <button
                              type="button"
                              className="link text-left"
                              onClick={() => setSubject(node.id)}
                            >
                              {node.label}
                            </button>
                          </td>
                          <td className="num">
                            {node.in_amount ? formatINRShort(node.in_amount) : "—"}
                          </td>
                          <td className="num">
                            {node.out_amount ? formatINRShort(node.out_amount) : "—"}
                          </td>
                          <td className="num">{node.in_degree || "—"}</td>
                          <td className="num">{node.out_degree || "—"}</td>
                          <td className="text-xs">
                            <StatusPill status={node.kyc_status} />
                          </td>
                          <td className="num">
                            {node.risk_score >= 45 ? (
                              <RiskPill score={node.risk_score} />
                            ) : (
                              <span className="text-ink-400">—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="card-foot">
              Scores come from an explainable rule ensemble, not a black box: each feature above
              contributes a stated number of points.
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

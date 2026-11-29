"use client";

import clsx from "clsx";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { formatINR, type Task } from "@fincrew/schema";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";

export const ACTORS = [
  { id: "founder@fincrew.dev", label: "Aviral Madhvan — founder, group CFO" },
  { id: "ca@fincrew.dev", label: "Meera Iyer — chartered accountant" },
  { id: "controller@fincrew.dev", label: "Ravi Shetty — financial controller" },
  { id: "analyst@fincrew.dev", label: "Sana Khan — risk analyst" },
];

/* ------------------------------------------------------------------ layout */

export function PageHeader({
  title,
  description,
  actions,
  breadcrumbs,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  breadcrumbs?: Array<{ label: string; href?: string }>;
}) {
  return (
    <header className="mb-5">
      {breadcrumbs && breadcrumbs.length > 0 ? (
        <nav aria-label="Breadcrumb" className="mb-1.5 flex items-center gap-1.5 text-xs text-ink-500">
          {breadcrumbs.map((crumb, index) => (
            <span key={`${crumb.label}-${index}`} className="flex items-center gap-1.5">
              {index > 0 ? <span className="text-ink-300">/</span> : null}
              {crumb.href ? (
                <a href={crumb.href} className="hover:text-ink-700">
                  {crumb.label}
                </a>
              ) : (
                <span className="text-ink-700">{crumb.label}</span>
              )}
            </span>
          ))}
        </nav>
      ) : null}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-[-0.01em] text-ink-900">{title}</h1>
          {description ? <p className="mt-1 max-w-2xl text-[13px] text-ink-600">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </header>
  );
}

export function Card({
  title,
  description,
  actions,
  footer,
  children,
  className,
  bodyClassName,
  /** Tables manage their own padding. */
  flush,
}: {
  title?: string;
  description?: string;
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  flush?: boolean;
}) {
  return (
    <section className={clsx("card flex flex-col", className)}>
      {title ? (
        <div className="card-head">
          <div className="min-w-0">
            <h2 className="card-title">{title}</h2>
            {description ? <p className="card-sub">{description}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={clsx(flush ? "min-h-0 flex-1" : "card-body flex-1", bodyClassName)}>
        {children}
      </div>
      {footer ? <div className="card-foot">{footer}</div> : null}
    </section>
  );
}

export function Stat({
  label,
  value,
  delta,
  hint,
  tone = "neutral",
  footnote,
}: {
  label: string;
  value: string;
  delta?: string;
  hint?: string;
  tone?: "neutral" | "success" | "warning" | "danger";
  footnote?: string;
}) {
  const toneClass = {
    neutral: "text-ink-900",
    success: "text-success-700",
    warning: "text-warning-700",
    danger: "text-danger-700",
  }[tone];

  return (
    <div className="card px-4 py-3" title={hint}>
      <div className="label">{label}</div>
      <div className={clsx("metric mt-1.5", toneClass)}>{value}</div>
      {delta ? <div className="mt-1 text-xs text-ink-500">{delta}</div> : null}
      {footnote ? <div className="mt-1 text-2xs text-ink-400">{footnote}</div> : null}
    </div>
  );
}

export function StatGrid({ children, cols = 4 }: { children: React.ReactNode; cols?: 3 | 4 | 5 }) {
  return (
    <div
      className={clsx(
        "grid gap-3",
        cols === 3 && "sm:grid-cols-2 lg:grid-cols-3",
        cols === 4 && "sm:grid-cols-2 lg:grid-cols-4",
        cols === 5 && "sm:grid-cols-2 lg:grid-cols-5",
      )}
    >
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------- bits */

const STATUS_TONE: Record<string, string> = {
  open: "pill-info",
  blocked: "pill-danger",
  approved: "pill-success",
  posted: "pill-success",
  paid: "pill-success",
  filed: "pill-success",
  verified: "pill-success",
  eliminated: "pill-success",
  matched: "pill-success",
  done: "pill-success",
  rejected: "pill-neutral",
  dismissed: "pill-neutral",
  none: "pill-neutral",
  proposed: "pill-warning",
  scheduled: "pill-warning",
  pending: "pill-warning",
  investigating: "pill-warning",
  due: "pill-warning",
  booked: "pill-warning",
  received: "pill-neutral",
  late: "pill-danger",
  failed: "pill-danger",
  duplicate: "pill-danger",
  disputed: "pill-danger",
  confirmed: "pill-danger",
  reported: "pill-accent",
  upcoming: "pill-neutral",
};

export function Pill({
  children,
  tone = "neutral",
  title,
}: {
  children: React.ReactNode;
  tone?: "neutral" | "success" | "warning" | "danger" | "info" | "accent";
  title?: string;
}) {
  return (
    <span className={clsx("pill", `pill-${tone}`)} title={title}>
      {children}
    </span>
  );
}

export function StatusPill({ status, title }: { status: string; title?: string }) {
  return (
    <span className={clsx("pill", STATUS_TONE[status] ?? "pill-neutral")} title={title}>
      {status.replace(/_/g, " ")}
    </span>
  );
}

export function RiskPill({ score }: { score: number }) {
  const tone = score >= 85 ? "danger" : score >= 70 ? "danger" : score >= 45 ? "warning" : "neutral";
  return (
    <Pill tone={tone as "danger" | "warning" | "neutral"} title={`Risk score ${score} of 100`}>
      {score}
    </Pill>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-line-strong bg-surface-subtle px-6 py-10 text-center">
      <p className="text-[13px] font-medium text-ink-700">{title}</p>
      {description ? <p className="mt-1 max-w-sm text-xs text-ink-500">{description}</p> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-hidden>
      {Array.from({ length: rows }, (_, index) => (
        <div
          key={index}
          className="h-4 animate-pulse rounded bg-surface-muted"
          style={{ width: `${90 - index * 12}%` }}
        />
      ))}
    </div>
  );
}

export function KeyValue({ items }: { items: Array<{ label: string; value: React.ReactNode }> }) {
  return (
    <dl className="divide-y divide-line">
      {items.map((item) => (
        <div key={item.label} className="flex items-baseline justify-between gap-4 py-2">
          <dt className="text-xs text-ink-500">{item.label}</dt>
          <dd className="tnum text-right text-[13px] text-ink-900">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A horizontal bar for budget-vs-actual style comparisons inside tables. */
export function MiniBar({
  value,
  max,
  tone = "brand",
}: {
  value: number;
  max: number;
  tone?: "brand" | "success" | "warning" | "danger";
}) {
  const pct = max > 0 ? Math.min(100, Math.max(2, (value / max) * 100)) : 0;
  const bg = {
    brand: "bg-brand-600",
    success: "bg-success-600",
    warning: "bg-warning-600",
    danger: "bg-danger-600",
  }[tone];
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
      <div className={clsx("h-full rounded-full", bg)} style={{ width: `${pct}%` }} />
    </div>
  );
}

/* --------------------------------------------------------- approval card */

/**
 * The approval card: the one place money leaves the company.
 *
 * Identical in the queue, on a company page and under a chat answer — an
 * approval must look and behave the same wherever it appears, and must always
 * name who proposed it and what, if anything, is holding it.
 */
export function ApprovalCard({
  task,
  compact,
  onDecided,
}: {
  task: Task;
  compact?: boolean;
  onDecided?: (ok: boolean, message: string) => void;
}) {
  const queryClient = useQueryClient();
  const [actor, setActor] = useState(task.assignee ?? ACTORS[0]!.id);
  const [note, setNote] = useState("");
  const [result, setResult] = useState<{
    ok: boolean;
    message: string;
    guardrail: string | null;
  } | null>(null);

  const decide = useMutation({
    mutationFn: (decision: "approve" | "reject") => api.decide(task.id, decision, actor, note),
    onSuccess: (response) => {
      setResult({ ok: response.ok, message: response.message, guardrail: response.guardrail });
      onDecided?.(response.ok, response.message);
      void queryClient.invalidateQueries();
    },
    onError: (error: Error) => setResult({ ok: false, message: error.message, guardrail: null }),
  });

  const payload = task.payload as Record<string, unknown>;
  const amount = typeof payload.amount === "number" ? payload.amount : null;
  const decided = task.status !== "open" && task.status !== "blocked";

  return (
    <article className="rounded-card border border-line bg-surface shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill status={task.status} />
            <span className="text-2xs uppercase tracking-[0.06em] text-ink-400">
              {task.type.replace(/_/g, " ")}
            </span>
          </div>
          <h3 className="mt-1.5 text-[14px] font-medium leading-snug text-ink-900">{task.title}</h3>
          <p className="mt-1 text-xs text-ink-500">
            Proposed by <span className="font-medium text-ink-700">{task.maker}</span>
            {task.assignee ? ` · for ${task.assignee}` : ""} · {formatDateTime(task.created_at)}
          </p>
        </div>
        {amount ? (
          <div className="text-right">
            <div className="label">Amount</div>
            <div className="metric-sm mt-0.5">{formatINR(amount)}</div>
          </div>
        ) : null}
      </div>

      {!compact && typeof payload.reason === "string" ? (
        <p className="border-t border-line bg-surface-subtle px-4 py-2.5 text-[13px] leading-relaxed text-ink-700">
          {payload.reason}
        </p>
      ) : null}

      {!compact && typeof payload.draft_agreement === "string" ? (
        <Disclosure label="Draft agreement for CA review" body={payload.draft_agreement} />
      ) : null}
      {!compact && typeof payload.body === "string" ? (
        <Disclosure label="Draft document" body={payload.body} />
      ) : null}

      {task.status === "blocked" ? (
        <p className="border-t border-danger-200 bg-danger-50 px-4 py-2.5 text-[13px] text-danger-700">
          Held by a control. Approval will be refused until the underlying alert is cleared.
        </p>
      ) : null}

      {decided ? (
        <p className="border-t border-line px-4 py-2.5 text-xs text-ink-500">
          {task.status} by {task.decided_by ?? "—"}
          {task.decided_at ? ` · ${formatDateTime(task.decided_at)}` : ""}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5">
          <label className="sr-only" htmlFor={`actor-${task.id}`}>
            Decide as
          </label>
          <select
            id={`actor-${task.id}`}
            value={actor}
            onChange={(event) => setActor(event.target.value)}
            className="select max-w-[14rem]"
          >
            {ACTORS.map((person) => (
              <option key={person.id} value={person.id}>
                {person.label}
              </option>
            ))}
          </select>
          <input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Note for the audit trail (optional)"
            className="input min-w-[10rem] flex-1"
            aria-label="Decision note"
          />
          <button
            type="button"
            className="btn btn-primary"
            disabled={decide.isPending}
            onClick={() => decide.mutate("approve")}
          >
            Approve
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={decide.isPending}
            onClick={() => decide.mutate("reject")}
          >
            Reject
          </button>
        </div>
      )}

      {result ? (
        <p
          className={clsx(
            "border-t px-4 py-2.5 text-[13px]",
            result.ok
              ? "border-success-200 bg-success-50 text-success-700"
              : "border-danger-200 bg-danger-50 text-danger-700",
          )}
        >
          {result.guardrail ? (
            <span className="font-semibold">{result.guardrail.replace(/_/g, " ")}: </span>
          ) : null}
          {result.message}
        </p>
      ) : null}
    </article>
  );
}

function Disclosure({ label, body }: { label: string; body: string }) {
  return (
    <details className="border-t border-line px-4 py-2.5">
      <summary className="cursor-pointer text-[13px] font-medium text-brand-700">{label}</summary>
      <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-md border border-line bg-surface-subtle p-3 text-xs leading-relaxed text-ink-700">
        {body}
      </pre>
    </details>
  );
}

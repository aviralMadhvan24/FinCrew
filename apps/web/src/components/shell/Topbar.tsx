"use client";

import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { api } from "@/lib/api";
import { useMap } from "@/lib/store";
import { ThemeToggle } from "@/components/shell/ThemeToggle";

/**
 * The top bar carries the three things that are true across every screen:
 * which company you are looking at, how to find anything, and whether the
 * system behind the numbers is actually healthy.
 */
export function Topbar({ onOpenNav }: { onOpenNav: () => void }) {
  const scopeEntityId = useMap((s) => s.scopeEntityId);
  const setScopeEntity = useMap((s) => s.setScopeEntity);
  const setCommandOpen = useMap((s) => s.setCommandOpen);
  const setAskOpen = useMap((s) => s.setAskOpen);
  const connected = useMap((s) => s.connected);

  const group = useQuery({ queryKey: ["groupMap"], queryFn: api.groupMap });
  const health = useQuery({ queryKey: ["health"], queryFn: api.health, retry: 0 });
  const agentStatus = useQuery({ queryKey: ["agentStatus"], queryFn: api.agentStatus, retry: 0 });

  const entities = group.data?.entities ?? [];
  const scopeLabel =
    entities.find((node) => node.entity.id === scopeEntityId)?.entity.name ?? "All companies";

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur">
      <div className="flex h-14 items-center gap-3 px-4">
        <button
          type="button"
          onClick={onOpenNav}
          className="btn btn-ghost btn-sm lg:hidden"
          aria-label="Open navigation"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <path d="M4 6h16M4 12h16M4 18h16" strokeLinecap="round" />
          </svg>
        </button>

        {/* Company scope: one switcher, every screen follows it. */}
        <div className="flex min-w-0 items-center gap-2">
          <label className="label hidden sm:block" htmlFor="company-scope">
            Company
          </label>
          <select
            id="company-scope"
            value={scopeEntityId ?? ""}
            onChange={(event) => setScopeEntity(event.target.value || null)}
            className="select max-w-[15rem] font-medium"
            title={`Currently viewing: ${scopeLabel}`}
          >
            <option value="">All companies ({entities.length})</option>
            {entities.map((node) => (
              <option key={node.entity.id} value={node.entity.id}>
                {node.entity.name}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => setCommandOpen(true)}
          className="ml-1 hidden items-center gap-2 rounded-md border border-line-strong bg-surface-subtle px-2.5 py-1.5 text-[13px] text-ink-500 shadow-card transition hover:bg-surface md:flex"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" strokeLinecap="round" />
          </svg>
          Search companies, vendors, invoices…
          <kbd className="rounded border border-line-strong bg-surface px-1.5 py-px text-2xs text-ink-500">
            Ctrl K
          </kbd>
        </button>

        <div className="ml-auto flex items-center gap-2">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setAskOpen(true)}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M21 12a8 8 0 0 1-8 8H8l-4 3v-4.5A8 8 0 0 1 13 4a8 8 0 0 1 8 8z" strokeLinecap="round" />
            </svg>
            Ask Finance
          </button>

          <SystemStatus
            connected={connected}
            dbLabel={health.data?.db}
            today={health.data?.today}
            chainOk={health.data?.audit_chain.ok}
            contextStore={health.data?.context_store}
            agentsReachable={agentStatus.data?.reachable}
            engine={agentStatus.data?.detail?.engine}
            healthError={health.isError}
          />

          <div className="hidden sm:block">
            <ThemeToggle />
          </div>

          <div className="hidden items-center gap-2 border-l border-line pl-3 sm:flex">
            <span className="grid h-7 w-7 place-items-center rounded-full bg-brand-50 text-2xs font-semibold text-brand-700">
              AM
            </span>
            <span className="hidden text-xs leading-tight lg:block">
              <span className="block font-medium text-ink-900">Aviral Madhvan</span>
              <span className="block text-ink-500">Group CFO</span>
            </span>
          </div>
        </div>
      </div>

      {health.isError ? (
        <p className="border-t border-danger-200 bg-danger-50 px-4 py-2 text-xs text-danger-700">
          Cannot reach the API at {process.env.NEXT_PUBLIC_GATEWAY_URL ?? "http://localhost:4000"}.
          Start it with <code className="font-mono">pnpm dev</code>, and seed first with{" "}
          <code className="font-mono">pnpm seed</code>.
        </p>
      ) : health.data && !health.data.seeded ? (
        <p className="border-t border-warning-200 bg-warning-50 px-4 py-2 text-xs text-warning-700">
          The database is empty. Run <code className="font-mono">pnpm seed</code> to load the demo
          group.
        </p>
      ) : health.data && !health.data.audit_chain.ok ? (
        <p className="border-t border-danger-200 bg-danger-50 px-4 py-2 text-xs text-danger-700">
          Audit chain verification failed at row {health.data.audit_chain.broken_at}. A decision
          trace was changed after it was written.
        </p>
      ) : null}
    </header>
  );
}

/** One compact indicator, expanded on hover, rather than four scattered badges. */
function SystemStatus({
  connected,
  dbLabel,
  today,
  chainOk,
  contextStore,
  agentsReachable,
  engine,
  healthError,
}: {
  connected: boolean;
  dbLabel?: string;
  today?: string;
  chainOk?: boolean;
  contextStore?: string;
  agentsReachable?: boolean;
  engine?: string;
  healthError: boolean;
}) {
  const degraded = healthError || chainOk === false || agentsReachable === false || !connected;
  const tone = healthError || chainOk === false ? "danger" : degraded ? "warning" : "success";

  return (
    <div className="group relative">
      <button
        type="button"
        className={clsx(
          "pill cursor-default",
          tone === "success" && "pill-success",
          tone === "warning" && "pill-warning",
          tone === "danger" && "pill-danger",
        )}
        aria-describedby="system-status-detail"
      >
        <span
          className={clsx(
            "h-1.5 w-1.5 rounded-full",
            tone === "success" && "bg-success-600",
            tone === "warning" && "bg-warning-600",
            tone === "danger" && "bg-danger-600",
          )}
        />
        {healthError ? "offline" : degraded ? "degraded" : "all systems"}
      </button>

      <div
        id="system-status-detail"
        role="tooltip"
        className="pointer-events-none absolute right-0 top-full z-40 mt-2 w-72 rounded-md border border-line bg-surface p-3 opacity-0 shadow-pop transition group-hover:pointer-events-auto group-hover:opacity-100"
      >
        <dl className="space-y-1.5 text-xs">
          <Row label="Live events" value={connected ? "connected" : "disconnected"} ok={connected} />
          <Row
            label="Agent service"
            value={agentsReachable ? `up · ${engine ?? "—"}` : "not running"}
            ok={Boolean(agentsReachable)}
          />
          <Row label="Audit chain" value={chainOk ? "verified" : "unverified"} ok={Boolean(chainOk)} />
          <Row label="Context store" value={contextStore ?? "—"} ok />
          <Row label="Database" value={shortDb(dbLabel)} ok />
          <Row label="Books as of" value={today ?? "—"} ok />
        </dl>
        {agentsReachable === false ? (
          <p className="mt-2 border-t border-line pt-2 text-2xs leading-relaxed text-ink-500">
            Agent runs and Ask Finance need the agent service. Everything else works without it.
          </p>
        ) : null}
      </div>
    </div>
  );
}

function Row({ label, value, ok }: { label: string; value: string; ok: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-ink-500">{label}</dt>
      <dd className={clsx("font-medium", ok ? "text-ink-900" : "text-danger-700")}>{value}</dd>
    </div>
  );
}

function shortDb(label?: string): string {
  if (!label) return "—";
  if (label.startsWith("postgres")) return "PostgreSQL";
  return "SQLite (local)";
}

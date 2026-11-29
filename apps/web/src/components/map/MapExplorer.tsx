"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import {
  AGENT_ROLE_META,
  formatINR,
  formatINRShort,
  type AgentRole,
  type OverlayMode,
} from "@fincrew/schema";
import { api } from "@/lib/api";
import { useMap } from "@/lib/store";
import { Card, EmptyState, Pill, RiskPill, Skeleton } from "@/components/ui";
import { SceneBoundary } from "@/components/scene/SceneBoundary";
import { COLORS } from "@/lib/visual";

const Scene = dynamic(() => import("@/components/scene/Scene").then((module) => module.Scene), {
  ssr: false,
  loading: () => (
    <div className="grid h-full place-items-center text-[13px] text-ink-400">
      Preparing the scene…
    </div>
  ),
});

const OVERLAYS: Array<{ mode: OverlayMode; label: string; means: string }> = [
  { mode: "cash", label: "Cash flow", means: "Particles follow money; thickness is amount" },
  { mode: "risk", label: "Risk", means: "Flagged parties glow; mule chains are drawn in red" },
  { mode: "compliance", label: "Compliance", means: "Buildings tint by nearest filing deadline" },
  { mode: "context", label: "Shared context", means: "Which facts each company shares upward" },
];

/**
 * The group map.
 *
 * This is a presentation view, not the place work gets done — so it says what
 * it is, labels what every visual property means, and links out to the screen
 * where each thing can actually be acted on.
 */
export function MapExplorer() {
  const view = useMap((s) => s.view);
  const setView = useMap((s) => s.setView);
  const overlay = useMap((s) => s.overlay);
  const setOverlay = useMap((s) => s.setOverlay);
  const selection = useMap((s) => s.selection);
  const reset = useMap((s) => s.reset);
  const up = useMap((s) => s.up);

  const group = useQuery({ queryKey: ["groupMap"], queryFn: api.groupMap });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !useMap.getState().commandOpen && !useMap.getState().askOpen) {
        useMap.getState().up();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* ------------------------------------------------------------- toolbar */}
      <div className="flex flex-wrap items-center gap-3 border-b border-line bg-surface px-4 py-2.5 sm:px-6">
        <div className="min-w-0">
          <h1 className="text-[13px] font-semibold text-ink-900">Group map</h1>
          <p className="text-2xs text-ink-500">
            Spatial overview for walkthroughs — every figure here has a dedicated screen
          </p>
        </div>

        <Breadcrumb onReset={reset} onUp={up} />

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {OVERLAYS.map((item) => (
            <button
              key={item.mode}
              type="button"
              title={item.means}
              onClick={() => setOverlay(overlay === item.mode ? null : item.mode)}
              className={clsx("btn btn-sm", overlay === item.mode && "btn-primary")}
            >
              {item.label}
            </button>
          ))}
          <span className="mx-1 h-5 w-px bg-line" />
          <div
            className="inline-flex rounded-md border border-line bg-surface p-0.5"
            role="group"
            aria-label="View mode"
          >
            <button
              type="button"
              onClick={() => setView("3d")}
              className={clsx(
                "rounded px-2.5 py-1 text-xs font-medium",
                view === "3d" ? "bg-brand-50 text-brand-700" : "text-ink-600",
              )}
            >
              3D
            </button>
            <button
              type="button"
              onClick={() => setView("2d")}
              className={clsx(
                "rounded px-2.5 py-1 text-xs font-medium",
                view === "2d" ? "bg-brand-50 text-brand-700" : "text-ink-600",
              )}
              title="Same data as tables and bars — keyboard navigable, no WebGL"
            >
              Accessible view
            </button>
          </div>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* ---------------------------------------------------------- the stage */}
        <div className="relative min-h-[22rem] flex-1 bg-surface-inverse">
          {/* Mounted once and hidden when not in use: unmounting the canvas
              while its <Html> label portals are alive is what produces the
              "removeChild" NotFoundError. */}
          <div
            className={clsx("absolute inset-0", view === "3d" ? "block" : "hidden")}
            aria-hidden={view !== "3d"}
          >
            <SceneBoundary onFallback={() => setView("2d")}>
              <Scene />
            </SceneBoundary>
            <Legend overlay={overlay} />
            <TimeScrubber />
          </div>

          {view === "2d" ? (
            <div className="absolute inset-0 overflow-y-auto">
              <FlatMap />
            </div>
          ) : null}
        </div>

        {/* ---------------------------------------------------------- the panel */}
        <aside className="w-full shrink-0 overflow-y-auto border-t border-line bg-canvas p-4 lg:w-[24rem] lg:border-l lg:border-t-0">
          <ContextPanel selection={selection} />
        </aside>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- breadcrumb */

function Breadcrumb({ onReset, onUp }: { onReset: () => void; onUp: () => void }) {
  const selection = useMap((s) => s.selection);
  const go = useMap((s) => s.go);
  const group = useQuery({ queryKey: ["groupMap"], queryFn: api.groupMap });
  const entity = useQuery({
    queryKey: ["entityMap", selection.entityId],
    queryFn: () => api.entityMap(selection.entityId!),
    enabled: Boolean(selection.entityId),
  });

  const entityName = group.data?.entities.find((node) => node.entity.id === selection.entityId)
    ?.entity.name;
  const department = entity.data?.departments.find(
    (dept) => dept.department.id === selection.departmentId,
  );
  const agent = department?.agents.find((item) => item.agent.id === selection.agentId);

  const crumbs: Array<{ label: string; onClick: () => void }> = [
    { label: group.data?.group.name ?? "Group", onClick: onReset },
  ];
  if (entityName) {
    crumbs.push({ label: entityName, onClick: () => go({ entityId: selection.entityId }) });
  }
  if (department) {
    crumbs.push({
      label: department.department.name,
      onClick: () => go({ entityId: selection.entityId, departmentId: department.department.id }),
    });
  }
  if (agent) {
    crumbs.push({
      label: AGENT_ROLE_META[agent.role as AgentRole].title,
      onClick: () => undefined,
    });
  }

  if (crumbs.length === 1) {
    return <p className="hidden text-xs text-ink-400 md:block">Click a building to drill in</p>;
  }

  return (
    <nav aria-label="Map position" className="flex min-w-0 items-center gap-1.5 text-xs">
      {crumbs.map((crumb, index) => (
        <span key={`${crumb.label}-${index}`} className="flex items-center gap-1.5">
          {index > 0 ? <span className="text-ink-300">/</span> : null}
          <button
            type="button"
            onClick={crumb.onClick}
            className={clsx(
              "max-w-[12rem] truncate rounded px-1",
              index === crumbs.length - 1
                ? "font-medium text-ink-900"
                : "text-ink-500 hover:text-ink-900",
            )}
          >
            {crumb.label}
          </button>
        </span>
      ))}
      <button type="button" onClick={onUp} className="btn btn-sm btn-ghost" title="Back up (Esc)">
        ↑ Back
      </button>
    </nav>
  );
}

/* ------------------------------------------------------------------- legend */

function Legend({ overlay }: { overlay: OverlayMode | null }) {
  const [open, setOpen] = useState(true);
  const active = OVERLAYS.find((item) => item.mode === overlay);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="absolute left-4 top-4 rounded-md bg-surface/95 px-2.5 py-1.5 text-xs font-medium text-ink-700 shadow-raised"
      >
        What am I looking at?
      </button>
    );
  }

  return (
    <div className="absolute left-4 top-4 w-64 rounded-card border border-line bg-surface/95 p-3 shadow-raised backdrop-blur">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-[13px] font-semibold text-ink-900">What am I looking at?</h2>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="text-xs text-ink-400 hover:text-ink-700"
          aria-label="Hide legend"
        >
          Hide
        </button>
      </div>

      <ul className="mt-2 space-y-2 text-xs text-ink-600">
        <li className="flex items-start gap-2">
          <span className="mt-0.5 h-3 w-3 shrink-0 rounded-sm bg-ink-400" />
          <span>
            Each <strong className="text-ink-900">building is a company</strong>. Taller means more
            revenue.
          </span>
        </li>
        <li className="flex items-start gap-2">
          <span className="mt-0.5 flex shrink-0 gap-0.5">
            <span className="h-3 w-2 rounded-sm" style={{ background: COLORS.green }} />
            <span className="h-3 w-2 rounded-sm" style={{ background: COLORS.amber }} />
            <span className="h-3 w-2 rounded-sm" style={{ background: COLORS.red }} />
          </span>
          <span>
            Colour is <strong className="text-ink-900">cash runway</strong>: over 12 months, 6–12,
            under 6.
          </span>
        </li>
        <li className="flex items-start gap-2">
          <span className="mt-1.5 h-0.5 w-3 shrink-0" style={{ background: COLORS.cyan }} />
          <span>
            A line between buildings is <strong className="text-ink-900">money between companies</strong>;
            particles move the way it flows.
          </span>
        </li>
        <li className="flex items-start gap-2">
          <span className="mt-0.5 h-3 w-3 shrink-0 rounded-sm bg-surface-muted ring-1 ring-line-strong" />
          <span>
            Click a building to open its <strong className="text-ink-900">floors</strong> — one per
            department — then a room for a role agent.
          </span>
        </li>
      </ul>

      {active ? (
        <p className="mt-2 border-t border-line pt-2 text-xs text-brand-700">
          <strong>{active.label} overlay:</strong> {active.means}
        </p>
      ) : (
        <p className="mt-2 border-t border-line pt-2 text-2xs text-ink-400">
          Turn on an overlay to recolour the same scene by cash, risk, deadlines or context sharing.
        </p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ time scrubber */

function TimeScrubber() {
  const replayDay = useMap((s) => s.replayDay);
  const setReplayDay = useMap((s) => s.setReplayDay);
  const replaying = useMap((s) => s.replaying);
  const setReplaying = useMap((s) => s.setReplaying);
  const replay = useQuery({ queryKey: ["replay"], queryFn: api.replay });
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const days = replay.data?.days ?? [];
  const day = replayDay !== null ? days[replayDay - 1] : undefined;

  useEffect(() => {
    if (!replaying) {
      if (timer.current) clearInterval(timer.current);
      timer.current = null;
      return;
    }
    timer.current = setInterval(() => {
      const current = useMap.getState().replayDay ?? 0;
      if (current >= days.length) {
        useMap.getState().setReplaying(false);
        return;
      }
      useMap.getState().setReplayDay(current + 1);
    }, 420);
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, [replaying, days.length]);

  if (days.length === 0) return null;

  return (
    <div className="absolute bottom-4 left-4 right-4 flex flex-wrap items-center gap-3 rounded-card border border-line bg-surface/95 px-3 py-2 shadow-raised backdrop-blur">
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => {
          if (replayDay === null) setReplayDay(1);
          setReplaying(!replaying);
        }}
      >
        {replaying ? "Pause" : "Replay the last 30 days"}
      </button>

      <input
        type="range"
        min={1}
        max={days.length}
        value={replayDay ?? days.length}
        onChange={(event) => setReplayDay(Number(event.target.value))}
        className="h-1.5 min-w-[8rem] flex-1 accent-brand-600"
        aria-label="Replay day"
      />

      <div className="tnum min-w-[16rem] text-right text-xs text-ink-600">
        {day ? (
          <>
            <span className="font-medium text-ink-900">{day.date}</span> · in{" "}
            {formatINRShort(day.inflow)} · out {formatINRShort(day.outflow)}
            {day.alerts.length > 0 ? (
              <span className="ml-1.5 font-medium text-danger-700">
                {day.alerts.length} alert(s) raised
              </span>
            ) : null}
          </>
        ) : (
          <span className="text-ink-400">Live — drag to replay the month</span>
        )}
      </div>

      {replayDay !== null ? (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            setReplaying(false);
            setReplayDay(null);
          }}
        >
          Back to live
        </button>
      ) : null}
    </div>
  );
}

/* --------------------------------------------------------------- side panel */

function ContextPanel({ selection }: { selection: ReturnType<typeof useMap.getState>["selection"] }) {
  const group = useQuery({ queryKey: ["groupMap"], queryFn: api.groupMap });
  const entity = useQuery({
    queryKey: ["entityMap", selection.entityId],
    queryFn: () => api.entityMap(selection.entityId!),
    enabled: Boolean(selection.entityId),
  });
  const room = useQuery({
    queryKey: ["agentRoom", selection.agentId],
    queryFn: () => api.agentRoom(selection.agentId!),
    enabled: Boolean(selection.agentId),
  });
  const setScopeEntity = useMap((s) => s.setScopeEntity);

  /* L3 — a role agent */
  if (selection.agentId && room.data) {
    const data = room.data;
    return (
      <div className="space-y-3">
        <Card title={data.title} description={data.does}>
          <p className="text-xs text-ink-500">Human owns: {data.human_owns}</p>
          <dl className="mt-3 divide-y divide-line">
            {Object.entries(data.kpis).map(([label, value]) => (
              <div key={label} className="flex items-baseline justify-between gap-3 py-1.5">
                <dt className="text-xs text-ink-500">{label}</dt>
                <dd className="tnum text-[13px] text-ink-900">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link href="/agents" className="btn btn-sm btn-primary">
              Run this agent
            </Link>
            <Link href="/approvals" className="btn btn-sm">
              Its queue ({data.queue.length})
            </Link>
          </div>
        </Card>

        {data.traces.length > 0 ? (
          <Card title="Recent decisions">
            <ul className="divide-y divide-line">
              {data.traces.slice(0, 5).map((trace) => (
                <li key={trace.id} className="py-2 first:pt-0 last:pb-0">
                  <p className="text-xs font-medium text-ink-900">{trace.action.replace(/_/g, " ")}</p>
                  <p className="line-clamp-2 text-xs text-ink-600">{trace.reason}</p>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
      </div>
    );
  }

  /* L1/L2 — a company */
  if (selection.entityId && entity.data) {
    const data = entity.data;
    return (
      <div className="space-y-3">
        <Card
          title={data.entity.name}
          description={`GSTIN ${data.entity.gstin ?? "—"}`}
          actions={
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setScopeEntity(data.entity.id)}
            >
              Work in this company
            </button>
          }
        >
          <dl className="divide-y divide-line">
            {[
              ["Cash", formatINR(data.cash)],
              ["Revenue (posted)", formatINR(data.pnl.revenue)],
              ["Profit", formatINR(data.pnl.profit)],
              ["Open approvals", String(data.open_approvals)],
              ["Open alerts", String(data.alerts.length)],
            ].map(([label, value]) => (
              <div key={label} className="flex items-baseline justify-between gap-3 py-1.5">
                <dt className="text-xs text-ink-500">{label}</dt>
                <dd className="tnum text-[13px] text-ink-900">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link href="/payables" className="btn btn-sm">
              Payables
            </Link>
            <Link href="/treasury" className="btn btn-sm">
              Treasury
            </Link>
            <Link href="/compliance" className="btn btn-sm">
              Compliance
            </Link>
          </div>
        </Card>

        <Card title="Departments" flush>
          <ul className="divide-y divide-line">
            {data.departments.map((dept) => (
              <li
                key={dept.department.id}
                className="flex items-center justify-between gap-2 px-4 py-2"
              >
                <span className="text-[13px] text-ink-900">{dept.department.name}</span>
                <span className="flex items-center gap-1.5 text-2xs text-ink-500">
                  {dept.open_tasks > 0 ? <Pill tone="warning">{dept.open_tasks} queued</Pill> : null}
                  {dept.alerts > 0 ? <Pill tone="danger">{dept.alerts} alerts</Pill> : null}
                  <span>{dept.agents.filter((agent) => agent.enabled).length} agents</span>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    );
  }

  /* L0 — the group */
  if (!group.data) return <Skeleton rows={6} />;

  return (
    <div className="space-y-3">
      <Card title="Group position" description="Consolidated, after eliminations">
        <dl className="divide-y divide-line">
          {[
            ["Cash", formatINR(group.data.consolidated.cash)],
            ["Revenue", formatINR(group.data.consolidated.revenue)],
            ["Profit", formatINR(group.data.consolidated.profit)],
            ["Eliminated", formatINR(group.data.consolidated.eliminated)],
            ["Approvals waiting", String(group.data.consolidated.open_approvals)],
          ].map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-3 py-1.5">
              <dt className="text-xs text-ink-500">{label}</dt>
              <dd className="tnum text-[13px] text-ink-900">{value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <Card title="Companies" flush>
        <ul className="divide-y divide-line">
          {group.data.entities.map((node) => (
            <li key={node.entity.id} className="px-4 py-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <button
                  type="button"
                  className="link text-left text-[13px]"
                  onClick={() => useMap.getState().go({ entityId: node.entity.id })}
                >
                  {node.entity.name}
                </button>
                <span className="tnum text-xs text-ink-700">{formatINRShort(node.cash)}</span>
              </div>
              <p className="mt-0.5 text-2xs text-ink-500">
                {node.runway_months === null
                  ? "profitable"
                  : `${node.runway_months} months runway`}
                {node.open_alerts > 0 ? ` · ${node.open_alerts} alert(s)` : ""}
              </p>
            </li>
          ))}
        </ul>
      </Card>

      {group.data.top_risks.length > 0 ? (
        <Card title="Flagged in the graph" flush>
          <ul className="divide-y divide-line">
            {group.data.top_risks.slice(0, 4).map((alert) => (
              <li key={alert.id} className="flex items-start gap-2 px-4 py-2.5">
                <RiskPill score={alert.score} />
                <div className="min-w-0">
                  <p className="truncate text-[13px] text-ink-900">{alert.subject_label}</p>
                  <Link href={`/risk?alert=${alert.id}`} className="link text-2xs">
                    Open the case →
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

/* ---------------------------------------------------- accessible flat view */

/**
 * The same data as bars and numbers. Not a downgrade: for a laptop without
 * usable WebGL, a keyboard-only user or a screen reader, this is the map.
 */
function FlatMap() {
  const group = useQuery({ queryKey: ["groupMap"], queryFn: api.groupMap });
  const go = useMap((s) => s.go);

  if (!group.data) {
    return (
      <div className="p-6">
        <Skeleton rows={5} />
      </div>
    );
  }

  const maxRevenue = Math.max(...group.data.entities.map((node) => node.revenue), 1);

  return (
    <div className="h-full overflow-y-auto bg-canvas p-4 sm:p-6">
      <div className="grid gap-3 md:grid-cols-2">
        {group.data.entities.map((node) => {
          const tone =
            node.runway_months === null || node.runway_months >= 12
              ? COLORS.green
              : node.runway_months >= 6
                ? COLORS.amber
                : COLORS.red;
          return (
            <button
              key={node.entity.id}
              type="button"
              onClick={() => go({ entityId: node.entity.id })}
              className="card p-4 text-left transition hover:border-brand-200"
            >
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-[14px] font-semibold text-ink-900">{node.entity.name}</h3>
                <span className="tnum text-[13px] text-ink-700">{formatINR(node.cash)}</span>
              </div>
              <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${Math.max(6, (node.revenue / maxRevenue) * 100)}%`,
                    background: tone,
                  }}
                />
              </div>
              <p className="mt-1.5 text-xs text-ink-500">
                Revenue {formatINRShort(node.revenue)} ·{" "}
                {node.runway_months === null ? "profitable" : `${node.runway_months} months runway`}
              </p>
              <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
                {[
                  ["Approvals", node.open_approvals],
                  ["Alerts", node.open_alerts],
                  ["Agents on", node.agents_enabled],
                ].map(([label, value]) => (
                  <div key={String(label)}>
                    <dt className="text-ink-500">{label}</dt>
                    <dd className="tnum font-medium text-ink-900">{value}</dd>
                  </div>
                ))}
              </dl>
            </button>
          );
        })}
      </div>

      {group.data.links.length > 0 ? (
        <div className="card mt-3">
          <div className="card-head">
            <h3 className="card-title">Money between companies</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>From</th>
                  <th>To</th>
                  <th>Type</th>
                  <th className="text-right">Months</th>
                  <th className="text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {group.data.links.map((link) => (
                  <tr key={link.id}>
                    <td>
                      {group.data!.entities.find((node) => node.entity.id === link.from_entity)
                        ?.entity.name ?? link.from_entity}
                    </td>
                    <td>
                      {group.data!.entities.find((node) => node.entity.id === link.to_entity)?.entity
                        .name ?? link.to_entity}
                    </td>
                    <td>
                      <Pill>{link.type}</Pill>
                    </td>
                    <td className="num">{link.count}</td>
                    <td className="num">{formatINR(link.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="mt-3">
          <EmptyState title="No inter-company money yet" />
        </div>
      )}
    </div>
  );
}

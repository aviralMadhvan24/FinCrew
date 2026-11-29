"use client";

import { create } from "zustand";
import type { OverlayMode, RiskAlert, Task, WsEvent } from "@fincrew/schema";

/**
 * One store for where you are in the map, what you are looking through, and
 * what has just happened. The 3D scene and the 2D panels read the same state,
 * which is what keeps the accessible view honest rather than a second
 * implementation that drifts.
 */

export type Level = "group" | "entity" | "department" | "agent" | "item";

export interface Selection {
  entityId: string | null;
  departmentId: string | null;
  agentId: string | null;
  item: { kind: string; id: string } | null;
}

export interface LiveEvent {
  at: string;
  kind: WsEvent["type"];
  label: string;
  detail: string;
}

interface MapState {
  /**
   * The company the whole product is scoped to, from the switcher in the top
   * bar. null = the whole group. Every page reads this, so changing company
   * once changes every screen.
   */
  scopeEntityId: string | null;
  selection: Selection;
  overlay: OverlayMode | null;
  /** 3D or the keyboard/screen-reader friendly 2D view. */
  view: "3d" | "2d";
  /** null = live; a number = replaying that day of the 30-day window. */
  replayDay: number | null;
  replaying: boolean;
  commandOpen: boolean;
  askOpen: boolean;
  events: LiveEvent[];
  liveTasks: Task[];
  liveAlerts: RiskAlert[];
  queueCounts: Record<string, number>;
  connected: boolean;

  setScopeEntity: (entityId: string | null) => void;
  level: () => Level;
  go: (next: Partial<Selection>) => void;
  up: () => void;
  reset: () => void;
  setOverlay: (mode: OverlayMode | null) => void;
  setView: (view: "3d" | "2d") => void;
  setReplayDay: (day: number | null) => void;
  setReplaying: (on: boolean) => void;
  setCommandOpen: (open: boolean) => void;
  setAskOpen: (open: boolean) => void;
  pushEvent: (event: WsEvent) => void;
  setConnected: (connected: boolean) => void;
  clearEvents: () => void;
}

const EMPTY: Selection = { entityId: null, departmentId: null, agentId: null, item: null };

function levelOf(selection: Selection): Level {
  if (selection.item) return "item";
  if (selection.agentId) return "agent";
  if (selection.departmentId) return "department";
  if (selection.entityId) return "entity";
  return "group";
}

function describe(event: WsEvent): { label: string; detail: string } {
  switch (event.type) {
    case "alert":
      return {
        label: `Alert ${event.alert.score}/100 · ${event.alert.subject_label}`,
        detail: event.alert.detail,
      };
    case "task":
      return { label: `New approval · ${event.task.title}`, detail: `from ${event.task.maker}` };
    case "task_decided":
      return {
        label: `${event.task.status} · ${event.task.title}`,
        detail: `by ${event.task.decided_by ?? "—"}`,
      };
    case "queue":
      return { label: `Queue ${event.agent_id}`, detail: `${event.count} open` };
    case "trace":
      return { label: `Trace ${event.trace.action}`, detail: event.trace.reason };
    case "replay":
      return { label: `Replay day ${event.day.day}`, detail: event.day.date };
    case "hello":
      return { label: "Connected to the gateway", detail: event.at };
    default:
      return { label: "event", detail: "" };
  }
}

export const useMap = create<MapState>((set, get) => ({
  scopeEntityId: null,
  selection: EMPTY,
  overlay: null,
  view: "3d",
  replayDay: null,
  replaying: false,
  commandOpen: false,
  askOpen: false,
  events: [],
  liveTasks: [],
  liveAlerts: [],
  queueCounts: {},
  connected: false,

  setScopeEntity: (scopeEntityId) => set({ scopeEntityId }),
  level: () => levelOf(get().selection),

  go: (next) =>
    set((state) => {
      const selection: Selection = { ...state.selection, ...next };
      // Going up a level clears everything below it.
      if (next.entityId !== undefined && next.departmentId === undefined) {
        selection.departmentId = null;
        selection.agentId = null;
        selection.item = next.item ?? null;
      }
      if (next.departmentId !== undefined && next.agentId === undefined) {
        selection.agentId = null;
        selection.item = next.item ?? null;
      }
      if (next.agentId !== undefined && next.item === undefined) selection.item = null;
      return { selection };
    }),

  up: () =>
    set((state) => {
      const s = state.selection;
      if (s.item) return { selection: { ...s, item: null } };
      if (s.agentId) return { selection: { ...s, agentId: null } };
      if (s.departmentId) return { selection: { ...s, departmentId: null } };
      if (s.entityId) return { selection: EMPTY };
      return { selection: s };
    }),

  reset: () => set({ selection: EMPTY }),
  setOverlay: (overlay) => set({ overlay }),
  setView: (view) => set({ view }),
  setReplayDay: (replayDay) => set({ replayDay }),
  setReplaying: (replaying) => set({ replaying }),
  setCommandOpen: (commandOpen) => set({ commandOpen }),
  setAskOpen: (askOpen) => set({ askOpen }),
  setConnected: (connected) => set({ connected }),
  clearEvents: () => set({ events: [] }),

  pushEvent: (event) =>
    set((state) => {
      const { label, detail } = describe(event);
      const events: LiveEvent[] = [
        { at: new Date().toISOString(), kind: event.type, label, detail },
        ...state.events,
      ].slice(0, 40);

      const patch: Partial<MapState> = { events };
      if (event.type === "alert") {
        patch.liveAlerts = [
          event.alert,
          ...state.liveAlerts.filter((a) => a.id !== event.alert.id),
        ].slice(0, 20);
      }
      if (event.type === "task") {
        patch.liveTasks = [event.task, ...state.liveTasks.filter((t) => t.id !== event.task.id)].slice(
          0,
          20,
        );
      }
      if (event.type === "task_decided") {
        patch.liveTasks = state.liveTasks.filter((t) => t.id !== event.task.id);
      }
      if (event.type === "queue") {
        patch.queueCounts = { ...state.queueCounts, [event.agent_id]: event.count };
      }
      return patch;
    }),
}));

/** Breadcrumb path, also used for the shareable URL. */
export function pathOf(selection: Selection): string[] {
  const parts: string[] = [];
  if (selection.entityId) parts.push(selection.entityId);
  if (selection.departmentId) parts.push(selection.departmentId);
  if (selection.agentId) parts.push(selection.agentId);
  if (selection.item) parts.push(`${selection.item.kind}:${selection.item.id}`);
  return parts;
}

export function selectionFromPath(parts: string[]): Selection {
  const selection: Selection = { ...EMPTY };
  for (const part of parts) {
    if (part.startsWith("ent_")) selection.entityId = part;
    else if (part.startsWith("dep_")) selection.departmentId = part;
    else if (part.startsWith("ag_")) selection.agentId = part;
    else if (part.includes(":")) {
      const [kind, id] = part.split(":");
      if (kind && id) selection.item = { kind, id };
    }
  }
  return selection;
}

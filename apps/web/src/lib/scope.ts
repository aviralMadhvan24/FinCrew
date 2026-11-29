"use client";

import { useQuery } from "@tanstack/react-query";
import type { EntityMapNode } from "@fincrew/schema";
import { api } from "./api";
import { useMap } from "./store";

/**
 * The company scope every page shares.
 *
 * One switcher in the top bar decides whether a screen shows the whole group or
 * a single company; pages read this instead of carrying their own selector, so
 * the answer is the same everywhere.
 */
export interface Scope {
  /** null = the whole group. */
  entityId: string | null;
  entities: EntityMapNode[];
  /** The entities a screen should include: all of them, or just the scoped one. */
  inScope: EntityMapNode[];
  entityName: string;
  isGroup: boolean;
  loading: boolean;
  nameOf: (entityId: string) => string;
}

export function useScope(): Scope {
  const entityId = useMap((s) => s.scopeEntityId);
  const group = useQuery({ queryKey: ["groupMap"], queryFn: api.groupMap });

  const entities = group.data?.entities ?? [];
  const inScope = entityId ? entities.filter((node) => node.entity.id === entityId) : entities;
  const entityName = entityId
    ? (entities.find((node) => node.entity.id === entityId)?.entity.name ?? entityId)
    : (group.data?.group.name ?? "All companies");

  return {
    entityId,
    entities,
    inScope,
    entityName,
    isGroup: entityId === null,
    loading: group.isLoading,
    nameOf: (id: string) =>
      entities.find((node) => node.entity.id === id)?.entity.name ?? id,
  };
}

/** Sums a field across the entities currently in scope. */
export function sumInScope(scope: Scope, pick: (node: EntityMapNode) => number): number {
  return scope.inScope.reduce((total, node) => total + pick(node), 0);
}

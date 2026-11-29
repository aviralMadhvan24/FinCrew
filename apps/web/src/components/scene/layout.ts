import * as THREE from "three";
import type { EntityMapNode, GroupMapResponse } from "@fincrew/schema";
import { buildingHeight } from "@/lib/visual";
import type { Selection } from "@/lib/store";

/**
 * Where everything sits in the scene, in one place.
 *
 * The campus is laid out from the data (`entity.map_x` / `map_z`), floors are
 * stacked by `department.floor`, and rooms are spread along a floor by agent
 * index — so adding a company or a department needs no scene edits.
 */

export const FLOOR_HEIGHT = 1.5;
export const FLOOR_GAP_OPEN = 0.75;
export const BUILDING_WIDTH = 5.5;
export const BUILDING_DEPTH = 4.5;

export function entityPosition(entity: EntityMapNode["entity"]): THREE.Vector3 {
  return new THREE.Vector3(entity.map_x, 0, entity.map_z);
}

export function maxRevenue(group: GroupMapResponse): number {
  return Math.max(1, ...group.entities.map((e) => e.revenue));
}

export function heightOf(node: EntityMapNode, group: GroupMapResponse): number {
  return buildingHeight(node.revenue, maxRevenue(group));
}

/** Y of a floor slab's centre when the building is open. */
export function floorY(floorIndex: number, open: boolean): number {
  const pitch = FLOOR_HEIGHT + (open ? FLOOR_GAP_OPEN : 0);
  return FLOOR_HEIGHT / 2 + floorIndex * pitch;
}

/** Room positions along a floor, centred. */
export function roomPosition(index: number, count: number): THREE.Vector3 {
  const span = BUILDING_WIDTH - 1.2;
  const step = count > 1 ? span / (count - 1) : 0;
  const x = count > 1 ? -span / 2 + index * step : 0;
  return new THREE.Vector3(x, 0, 0);
}

/**
 * Flagged counterparties are not buildings — they are outside the group. They
 * ring the campus so a mule chain can be drawn as a path between them.
 */
export function satellitePosition(index: number, total: number): THREE.Vector3 {
  const radius = 20;
  const angle = (index / Math.max(1, total)) * Math.PI * 2 - Math.PI / 2;
  return new THREE.Vector3(Math.cos(angle) * radius, 1.2, Math.sin(angle) * radius + 6);
}

export interface CameraShot {
  position: THREE.Vector3;
  target: THREE.Vector3;
}

/** The fly-to for each drill-down level. */
export function shotFor(
  selection: Selection,
  group: GroupMapResponse | undefined,
  floorIndex: number | null,
  roomIndex: number | null,
  roomCount: number,
): CameraShot {
  if (!group || !selection.entityId) {
    return {
      position: new THREE.Vector3(0, 17, 30),
      target: new THREE.Vector3(0, 2, 2),
    };
  }

  const node = group.entities.find((e) => e.entity.id === selection.entityId);
  if (!node) {
    return { position: new THREE.Vector3(0, 17, 30), target: new THREE.Vector3(0, 2, 2) };
  }
  const base = entityPosition(node.entity);
  const height = heightOf(node, group);

  // L1: the whole building, opened into floors.
  if (!selection.departmentId) {
    return {
      position: new THREE.Vector3(base.x + 9, height * 0.9 + 4, base.z + 12),
      target: new THREE.Vector3(base.x, height * 0.45, base.z),
    };
  }

  const y = floorY(floorIndex ?? 0, true);

  // L2: one floor, rooms visible.
  if (!selection.agentId) {
    return {
      position: new THREE.Vector3(base.x + 4.5, y + 2.6, base.z + 7.5),
      target: new THREE.Vector3(base.x, y, base.z),
    };
  }

  // L3/L4: inside the room.
  const room = roomPosition(roomIndex ?? 0, roomCount);
  return {
    position: new THREE.Vector3(base.x + room.x + 0.4, y + 1.25, base.z + 3.9),
    target: new THREE.Vector3(base.x + room.x, y + 0.1, base.z - 0.4),
  };
}

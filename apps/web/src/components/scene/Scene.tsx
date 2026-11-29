"use client";

import { useEffect, useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls, AdaptiveDpr, Preload } from "@react-three/drei";
import { Bloom, EffectComposer } from "@react-three/postprocessing";
import * as THREE from "three";
import { useQuery } from "@tanstack/react-query";
import type { AgentRoomResponse, EntityMapResponse, GroupMapResponse } from "@fincrew/schema";
import { api } from "@/lib/api";
import { useMap } from "@/lib/store";
import { COLORS } from "@/lib/visual";
import { Building, Ground, RiskSatellite } from "./Campus";
import { AgentRoom3D } from "./AgentRoom3D";
import { Flows, type Flow } from "./Flows";
import {
  BUILDING_DEPTH,
  entityPosition,
  floorY,
  roomPosition,
  satellitePosition,
  shotFor,
} from "./layout";

/**
 * The 3D map.
 *
 * Levels are not separate scenes: the same campus is re-framed and
 * progressively opened, so a drill-down is one continuous camera move. Only the
 * focused building loads its floors, which is the level-of-detail budget — the
 * other buildings stay single boxes.
 */
export function Scene() {
  const selection = useMap((s) => s.selection);
  const overlay = useMap((s) => s.overlay);
  const up = useMap((s) => s.up);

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
  const overlayData = useQuery({
    queryKey: ["overlay", overlay],
    queryFn: () => api.overlay(overlay!),
    enabled: Boolean(overlay),
  });

  return (
    <div className="relative h-full w-full">
      <Canvas
        shadows
        dpr={[1, 1.75]}
        camera={{ position: [0, 17, 30], fov: 46, near: 0.1, far: 300 }}
        onPointerMissed={() => {
          // Clicking empty space steps back up a level.
          if (selection.entityId) up();
        }}
        gl={{ antialias: true, powerPreference: "high-performance" }}
      >
        <color attach="background" args={["#07090d"]} />
        <fog attach="fog" args={["#07090d", 38, 110]} />

        <hemisphereLight args={["#3b4a63", "#06080c", 0.55]} />
        <directionalLight
          position={[14, 22, 10]}
          intensity={1.15}
          castShadow
          shadow-mapSize={[1024, 1024]}
        />
        <directionalLight position={[-16, 10, -8]} intensity={0.3} color="#7dd3fc" />

        <Ground />

        <SceneContent
          group={group.data}
          entity={entity.data}
          room={room.data}
          overlayHeat={overlayData.data?.heat ?? {}}
          overlayFlows={overlayData.data?.flows ?? []}
          overlayActive={Boolean(overlay)}
        />

        <CameraRig group={group.data} entity={entity.data} />

        <OrbitControlsWithLevelUp />

        <EffectComposer enableNormalPass={false}>
          {/* Used sparingly: it makes alerts and money glow, nothing else. */}
          <Bloom intensity={0.45} luminanceThreshold={0.55} luminanceSmoothing={0.3} mipmapBlur />
        </EffectComposer>

        <AdaptiveDpr pixelated />
        <Preload all />
      </Canvas>

      {group.isLoading ? (
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-xs text-white/60">
          building the campus…
        </div>
      ) : null}
      {group.isError ? (
        <div className="absolute inset-0 grid place-items-center">
          <div className="stage-card max-w-sm p-4 text-xs">
            <p className="stage-strong mb-2 font-semibold">No data to draw.</p>
            <p>
              The gateway is not answering. Run <code className="font-mono">pnpm seed</code> then{" "}
              <code className="font-mono">pnpm dev</code>.
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* --------------------------------------------------------------- contents */

function SceneContent({
  group,
  entity,
  room,
  overlayHeat,
  overlayFlows,
  overlayActive,
}: {
  group?: GroupMapResponse;
  entity?: EntityMapResponse;
  room?: AgentRoomResponse;
  overlayHeat: Record<string, number>;
  overlayFlows: Array<{
    id: string;
    from: string;
    to: string;
    amount: number;
    kind: string;
    label: string;
  }>;
  overlayActive: boolean;
}) {
  const selection = useMap((s) => s.selection);
  const go = useMap((s) => s.go);
  const overlay = useMap((s) => s.overlay);

  const positions = useMemo(() => {
    const map = new Map<string, THREE.Vector3>();
    group?.entities.forEach((node) => {
      map.set(node.entity.id, entityPosition(node.entity).clone().setY(2.2));
    });
    return map;
  }, [group]);

  /** Outsiders in the risk overlay get a place to stand. */
  const satellites = useMemo(() => {
    if (overlay !== "risk" || !group) return new Map<string, { position: THREE.Vector3; score: number; label: string }>();
    const subjects = new Map<string, { position: THREE.Vector3; score: number; label: string }>();
    const ids: string[] = [];
    for (const alert of group.top_risks) {
      for (const node of alert.path) if (!ids.includes(node)) ids.push(node);
      if (!ids.includes(alert.subject_id)) ids.push(alert.subject_id);
    }
    ids.forEach((id, index) => {
      const alert = group.top_risks.find((a) => a.subject_id === id);
      subjects.set(id, {
        position: satellitePosition(index, ids.length),
        score: alert?.score ?? 60,
        label: alert?.subject_label ?? id,
      });
    });
    return subjects;
  }, [overlay, group]);

  const flows: Flow[] = useMemo(() => {
    if (!group) return [];
    // Default view: the inter-company money links from the group map.
    if (!overlayActive) {
      const links: Flow[] = [];
      for (const link of group.links) {
        const from = positions.get(link.from_entity);
        const to = positions.get(link.to_entity);
        if (!from || !to) continue;
        links.push({
          id: link.id,
          from,
          to,
          amount: link.amount,
          color: COLORS.cyan,
          label: link.type,
        });
      }
      return links;
    }

    // Overlay view: whatever the active overlay returned.
    const resolve = (id: string): THREE.Vector3 | null =>
      positions.get(id) ?? satellites.get(id)?.position ?? null;

    const resolved: Flow[] = [];
    for (const flow of overlayFlows) {
      const from = resolve(flow.from);
      const to = resolve(flow.to);
      if (!from || !to) continue;
      resolved.push({
        id: flow.id,
        from,
        to,
        amount: flow.amount || 100_000,
        color:
          flow.kind === "mule"
            ? COLORS.red
            : flow.kind === "vendor"
              ? COLORS.amber
              : flow.kind === "customer"
                ? COLORS.green
                : COLORS.cyan,
        urgent: flow.kind === "mule",
        label: flow.label,
      });
    }
    return resolved;
  }, [group, overlayActive, overlayFlows, positions, satellites]);

  if (!group) return null;

  const activeDept = entity?.departments.find(
    (d) => d.department.id === selection.departmentId,
  );
  const roomIndex = activeDept?.agents.findIndex((a) => a.agent.id === selection.agentId) ?? -1;
  const activeEntityNode = group.entities.find((e) => e.entity.id === selection.entityId);

  return (
    <group>
      {group.entities.map((node) => (
        <Building
          key={node.entity.id}
          node={node}
          group={group}
          open={selection.entityId === node.entity.id}
          detail={selection.entityId === node.entity.id ? entity : undefined}
          dimmed={Boolean(selection.entityId) && selection.entityId !== node.entity.id}
          heat={overlayHeat[node.entity.id] ?? 0}
          overlayActive={overlayActive}
        />
      ))}

      {[...satellites.entries()].map(([id, satellite]) => (
        <RiskSatellite
          key={id}
          position={satellite.position}
          label={satellite.label}
          score={satellite.score}
          onSelect={() => go({ item: { kind: "counterparty", id } })}
        />
      ))}

      <Flows flows={flows} />

      {room && activeEntityNode && roomIndex >= 0 && activeDept ? (
        <AgentRoom3D
          room={room}
          origin={entityPosition(activeEntityNode.entity)
            .clone()
            .add(roomPosition(roomIndex, activeDept.agents.length))
            .add(new THREE.Vector3(0, 0, BUILDING_DEPTH * 0.1))}
          y={floorY(activeDept.department.floor, true) + 0.12}
        />
      ) : null}
    </group>
  );
}

/* ------------------------------------------------------------- camera rig */

function CameraRig({
  group,
  entity,
}: {
  group?: GroupMapResponse;
  entity?: EntityMapResponse;
}) {
  const selection = useMap((s) => s.selection);
  const target = useRef<{ position: THREE.Vector3; target: THREE.Vector3 } | null>(null);
  const { camera, controls } = useThree();

  const activeDept = entity?.departments.find((d) => d.department.id === selection.departmentId);
  const roomIndex = activeDept?.agents.findIndex((a) => a.agent.id === selection.agentId) ?? 0;

  useEffect(() => {
    target.current = shotFor(
      selection,
      group,
      activeDept?.department.floor ?? null,
      roomIndex,
      activeDept?.agents.length ?? 1,
    );
  }, [
    selection.entityId,
    selection.departmentId,
    selection.agentId,
    group,
    activeDept?.department.floor,
    activeDept?.agents.length,
    roomIndex,
    selection,
  ]);

  useFrame((_, delta) => {
    const shot = target.current;
    if (!shot) return;
    // Exponential approach: fast at first, soft on arrival, frame-rate safe.
    const k = 1 - Math.pow(0.0015, Math.min(delta, 0.1));
    camera.position.lerp(shot.position, k);
    const orbit = controls as unknown as { target: THREE.Vector3; update: () => void } | null;
    if (orbit?.target) {
      orbit.target.lerp(shot.target, k);
      orbit.update();
    }
    if (camera.position.distanceTo(shot.position) < 0.06) target.current = null;
  });

  return null;
}

/** Zooming far out at a nested level steps up, which is the semantic zoom. */
function OrbitControlsWithLevelUp() {
  const up = useMap((s) => s.up);
  const selection = useMap((s) => s.selection);
  const { camera, controls } = useThree();
  const cooldown = useRef(0);

  useFrame(() => {
    if (cooldown.current > 0) cooldown.current -= 1;
    const orbit = controls as unknown as { target: THREE.Vector3 } | null;
    if (!orbit?.target) return;
    const distance = camera.position.distanceTo(orbit.target);
    const threshold = selection.agentId ? 9 : selection.departmentId ? 18 : 30;
    if (selection.entityId && distance > threshold && cooldown.current === 0) {
      cooldown.current = 45;
      up();
    }
  });

  return (
    <OrbitControls
      makeDefault
      enablePan
      enableDamping
      dampingFactor={0.08}
      minDistance={1.2}
      maxDistance={70}
      maxPolarAngle={Math.PI / 2.08}
    />
  );
}

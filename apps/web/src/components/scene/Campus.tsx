"use client";

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { RoundedBox, Text } from "@react-three/drei";
import * as THREE from "three";
import {
  AGENT_ROLE_META,
  formatINRShort,
  type AgentRole,
  type EntityMapResponse,
  type GroupMapResponse,
} from "@fincrew/schema";
import { COLORS, riskColor, runwayColor, runwayLabel } from "@/lib/visual";
import { useMap } from "@/lib/store";
import {
  BUILDING_DEPTH,
  BUILDING_WIDTH,
  FLOOR_HEIGHT,
  entityPosition,
  floorY,
  heightOf,
  roomPosition,
} from "./layout";

/* --------------------------------------------------------------- the ground */

export function Ground() {
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]} receiveShadow>
        <planeGeometry args={[120, 120]} />
        <meshStandardMaterial color="#0a0e15" roughness={0.95} metalness={0} />
      </mesh>
      <gridHelper args={[120, 60, "#141c28", "#0e141d"]} position={[0, 0, 0]} />
    </group>
  );
}

/* ------------------------------------------------------------- one building */

interface BuildingProps {
  node: GroupMapResponse["entities"][number];
  group: GroupMapResponse;
  /** Opened into floors when this entity is the current one. */
  open: boolean;
  /** Entity detail, loaded once the building is open. */
  detail?: EntityMapResponse;
  dimmed: boolean;
  /** 0..1 from the active overlay; recolours without changing geometry. */
  heat: number;
  overlayActive: boolean;
}

export function Building({
  node,
  group,
  open,
  detail,
  dimmed,
  heat,
  overlayActive,
}: BuildingProps) {
  const go = useMap((s) => s.go);
  const selection = useMap((s) => s.selection);
  const base = useMemo(() => entityPosition(node.entity), [node.entity]);
  const height = heightOf(node, group);
  const color = runwayColor(node.runway_months);
  const alertGlow = node.max_risk_score >= 70;

  const shell = useRef<THREE.Mesh>(null);
  useFrame((state) => {
    if (!shell.current) return;
    const material = shell.current.material as THREE.MeshStandardMaterial;
    // A company with a live high-score alert breathes; everything else is still.
    const pulse = alertGlow ? 0.25 + Math.abs(Math.sin(state.clock.elapsedTime * 1.6)) * 0.35 : 0.08;
    material.emissiveIntensity = dimmed ? pulse * 0.3 : pulse;
  });

  const departments = detail?.departments ?? [];

  return (
    <group position={base}>
      {/* Closed shell at group level; the floors replace it when open. */}
      {!open ? (
        <group
          onClick={(event) => {
            event.stopPropagation();
            go({ entityId: node.entity.id });
          }}
          onPointerOver={(event) => {
            event.stopPropagation();
            document.body.style.cursor = "pointer";
          }}
          onPointerOut={() => {
            document.body.style.cursor = "auto";
          }}
        >
          <RoundedBox
            ref={shell}
            args={[BUILDING_WIDTH, height, BUILDING_DEPTH]}
            radius={0.12}
            smoothness={3}
            position={[0, height / 2, 0]}
            castShadow
          >
            <meshStandardMaterial
              color={overlayActive ? mixHeat(color, heat) : color}
              emissive={alertGlow ? COLORS.red : color}
              emissiveIntensity={0.1}
              roughness={0.45}
              metalness={0.12}
              transparent
              opacity={dimmed ? 0.35 : 0.92}
            />
          </RoundedBox>

          {/* Window rows, so height reads as a building rather than a bar. */}
          <WindowRows height={height} />
        </group>
      ) : null}

      {open
        ? departments.map((dept, index) => (
            <Floor
              key={dept.department.id}
              entityId={node.entity.id}
              floorIndex={dept.department.floor}
              name={dept.department.name}
              agents={dept.agents}
              openTasks={dept.open_tasks}
              alerts={dept.alerts}
              active={selection.departmentId === dept.department.id}
              anyActive={Boolean(selection.departmentId)}
              onSelect={() => go({ entityId: node.entity.id, departmentId: dept.department.id })}
              onSelectAgent={(agentId) =>
                go({
                  entityId: node.entity.id,
                  departmentId: dept.department.id,
                  agentId,
                })
              }
              selectedAgentId={selection.agentId}
              index={index}
            />
          ))
        : null}

      {/* Nameplate, drawn in WebGL. The building mesh itself is the click
          target, so these labels need no DOM. */}
      <group position={[0, open ? floorY(departments.length, true) + 1.1 : height + 0.75, 0]}>
        <Text
          fontSize={0.46}
          anchorX="center"
          anchorY="bottom"
          color="#ffffff"
          outlineWidth={0.012}
          outlineColor="#06080c"
        >
          {node.entity.name}
        </Text>
        <Text
          position={[0, -0.42, 0]}
          fontSize={0.3}
          anchorX="center"
          anchorY="bottom"
          color={color}
          outlineWidth={0.01}
          outlineColor="#06080c"
        >
          {`${formatINRShort(node.cash)}  ·  ${runwayLabel(node.runway_months)}`}
        </Text>
        {node.open_approvals > 0 || node.open_alerts > 0 ? (
          <Text
            position={[0, -0.8, 0]}
            fontSize={0.24}
            anchorX="center"
            anchorY="bottom"
            color={node.open_alerts > 0 ? COLORS.red : COLORS.amber}
            outlineWidth={0.01}
            outlineColor="#06080c"
          >
            {[
              node.open_approvals > 0 ? `${node.open_approvals} to approve` : "",
              node.open_alerts > 0 ? `${node.open_alerts} alert${node.open_alerts > 1 ? "s" : ""}` : "",
            ]
              .filter(Boolean)
              .join("   ")}
          </Text>
        ) : null}
      </group>

    </group>
  );
}

function mixHeat(baseColor: string, heat: number): string {
  const base = new THREE.Color(baseColor);
  const hot = new THREE.Color(COLORS.red);
  return `#${base.lerp(hot, Math.min(1, Math.max(0, heat)) * 0.65).getHexString()}`;
}

function WindowRows({ height }: { height: number }) {
  const rows = Math.max(2, Math.floor(height / 1.1));
  return (
    <group>
      {Array.from({ length: rows }, (_, row) => (
        <mesh
          key={row}
          position={[0, 0.8 + row * 1.1, BUILDING_DEPTH / 2 + 0.01]}
        >
          <planeGeometry args={[BUILDING_WIDTH * 0.82, 0.14]} />
          <meshBasicMaterial color="#9fd8ff" transparent opacity={0.18} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

/* ----------------------------------------------------------------- a floor */

interface FloorProps {
  entityId: string;
  floorIndex: number;
  name: string;
  agents: Array<{
    agent: { id: string };
    role: AgentRole;
    title: string;
    queue: number;
    alerts: number;
    enabled: boolean;
    mvp: string;
  }>;
  openTasks: number;
  alerts: number;
  active: boolean;
  anyActive: boolean;
  selectedAgentId: string | null;
  index: number;
  onSelect: () => void;
  onSelectAgent: (agentId: string) => void;
}

function Floor({
  floorIndex,
  name,
  agents,
  openTasks,
  alerts,
  active,
  anyActive,
  selectedAgentId,
  onSelect,
  onSelectAgent,
}: FloorProps) {
  const y = floorY(floorIndex, true);
  const dim = anyActive && !active;

  return (
    <group position={[0, y, 0]}>
      <mesh
        onClick={(event) => {
          event.stopPropagation();
          onSelect();
        }}
        onPointerOver={(event) => {
          event.stopPropagation();
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          document.body.style.cursor = "auto";
        }}
        receiveShadow
      >
        <boxGeometry args={[BUILDING_WIDTH, FLOOR_HEIGHT * 0.12, BUILDING_DEPTH]} />
        <meshStandardMaterial
          color={active ? "#223049" : "#161d29"}
          emissive={alerts > 0 ? COLORS.red : COLORS.cyan}
          emissiveIntensity={alerts > 0 ? 0.18 : active ? 0.12 : 0.03}
          roughness={0.6}
          transparent
          opacity={dim ? 0.3 : 1}
        />
      </mesh>

      <Text
        position={[-BUILDING_WIDTH / 2 - 0.25, 0.1, BUILDING_DEPTH / 2]}
        fontSize={0.26}
        anchorX="right"
        anchorY="middle"
        color={dim ? "#44506a" : active ? "#e2e8f0" : "#8595ab"}
      >
        {name}
      </Text>

      {openTasks > 0 && !active ? (
        <Text
          position={[BUILDING_WIDTH / 2 + 0.3, 0.1, BUILDING_DEPTH / 2]}
          fontSize={0.22}
          anchorX="left"
          anchorY="middle"
          color={COLORS.amber}
        >
          {`${openTasks}`}
        </Text>
      ) : null}

      {/* Rooms appear once you are on this floor. */}
      {active
        ? agents.map((agent, index) => (
            <Room
              key={agent.agent.id}
              position={roomPosition(index, agents.length)}
              role={agent.role}
              queue={agent.queue}
              alerts={agent.alerts}
              enabled={agent.enabled}
              selected={selectedAgentId === agent.agent.id}
              onSelect={() => onSelectAgent(agent.agent.id)}
            />
          ))
        : null}
    </group>
  );
}

/* ------------------------------------------------------------------ a room */

function Room({
  position,
  role,
  queue,
  alerts,
  enabled,
  selected,
  onSelect,
}: {
  position: THREE.Vector3;
  role: AgentRole;
  queue: number;
  alerts: number;
  enabled: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  const mesh = useRef<THREE.Mesh>(null);
  const meta = AGENT_ROLE_META[role];

  useFrame((state) => {
    if (!mesh.current) return;
    const material = mesh.current.material as THREE.MeshStandardMaterial;
    // A room with alerts pulses red; a busy queue glows steadily.
    if (alerts > 0) {
      material.emissiveIntensity = 0.3 + Math.abs(Math.sin(state.clock.elapsedTime * 2.4)) * 0.5;
    } else {
      material.emissiveIntensity = queue > 0 ? 0.22 : 0.05;
    }
  });

  const color = !enabled ? "#232a36" : alerts > 0 ? COLORS.red : queue > 0 ? COLORS.amber : COLORS.cyan;

  return (
    <group position={[position.x, 0.52, position.z]}>
      <mesh
        ref={mesh}
        onClick={(event) => {
          event.stopPropagation();
          onSelect();
        }}
        onPointerOver={(event) => {
          event.stopPropagation();
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          document.body.style.cursor = "auto";
        }}
        castShadow
      >
        <boxGeometry args={[0.72, 0.78, 0.72]} />
        <meshStandardMaterial
          color={selected ? "#e2e8f0" : "#1b2330"}
          emissive={color}
          emissiveIntensity={0.1}
          roughness={0.5}
          metalness={0.1}
          transparent
          opacity={enabled ? 0.95 : 0.55}
        />
      </mesh>

      <Text
        position={[0, 0.72, 0]}
        fontSize={0.15}
        anchorX="center"
        anchorY="bottom"
        color={enabled ? "#ffffff" : "#8a93a2"}
        outlineWidth={0.006}
        outlineColor="#06080c"
      >
        {`${role.toUpperCase()}${queue > 0 ? `  ${queue}` : ""}${alerts > 0 ? `  !${alerts}` : ""}`}
      </Text>
    </group>
  );
}

/* ---------------------------------------- flagged outsiders (risk overlay) */

export function RiskSatellite({
  position,
  label,
  score,
  onSelect,
}: {
  position: THREE.Vector3;
  label: string;
  score: number;
  onSelect: () => void;
}) {
  const mesh = useRef<THREE.Mesh>(null);
  useFrame((state) => {
    if (!mesh.current) return;
    const material = mesh.current.material as THREE.MeshStandardMaterial;
    material.emissiveIntensity = 0.4 + Math.abs(Math.sin(state.clock.elapsedTime * 2 + position.x)) * 0.6;
  });

  return (
    <group position={position}>
      <mesh
        ref={mesh}
        onClick={(event) => {
          event.stopPropagation();
          onSelect();
        }}
        onPointerOver={(event) => {
          event.stopPropagation();
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          document.body.style.cursor = "auto";
        }}
      >
        <octahedronGeometry args={[score >= 85 ? 0.85 : 0.6, 0]} />
        <meshStandardMaterial
          color="#1b2330"
          emissive={riskColor(score)}
          emissiveIntensity={0.5}
          roughness={0.4}
        />
      </mesh>
      <Text
        position={[0, 1.15, 0]}
        fontSize={0.3}
        anchorX="center"
        anchorY="bottom"
        color={riskColor(score)}
        outlineWidth={0.01}
        outlineColor="#06080c"
      >
        {`${label}  ${score}`}
      </Text>
    </group>
  );
}

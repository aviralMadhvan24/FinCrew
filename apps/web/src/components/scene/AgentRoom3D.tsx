"use client";

import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Line, Text } from "@react-three/drei";
import * as THREE from "three";
import { formatINRShort, type AgentRoomResponse } from "@fincrew/schema";
import { COLORS, riskColor, statusColor } from "@/lib/visual";
import { useMap } from "@/lib/store";

/**
 * Inside a role agent's room (L3).
 *
 *  - the work queue as stacked cards you can click into (L4)
 *  - recent decisions on the back wall, newest on top
 *  - linked vendors and customers as nodes, sized by exposure, coloured by risk
 */
export function AgentRoom3D({
  room,
  origin,
  y,
}: {
  room: AgentRoomResponse;
  origin: THREE.Vector3;
  y: number;
}) {
  const go = useMap((s) => s.go);

  return (
    <group position={[origin.x, y, origin.z]}>
      {/* Floor plate and back wall give the cards somewhere to live. */}
      <mesh position={[0, 0, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[3.4, 3]} />
        <meshStandardMaterial color="#101723" roughness={0.9} />
      </mesh>
      <mesh position={[0, 0.85, -1.5]}>
        <planeGeometry args={[3.4, 1.7]} />
        <meshStandardMaterial color="#0d131d" roughness={0.95} />
      </mesh>

      <Text
        position={[-1.6, 1.55, -1.48]}
        fontSize={0.12}
        anchorX="left"
        color="#8595ab"
      >
        {`${room.title.toUpperCase()}  ·  DECISION TRACE`}
      </Text>

      {/* Decision wall: the audit trail, physically on the wall. */}
      {room.traces.slice(0, 6).map((trace, index) => (
        <Text
          key={trace.id}
          position={[-1.55, 1.34 - index * 0.2, -1.46]}
          fontSize={0.075}
          maxWidth={3.1}
          anchorX="left"
          anchorY="middle"
          color="#c6cedb"
        >
          {`${trace.action}  ·  ${trace.reason.slice(0, 74)}`}
        </Text>
      ))}

      {/* Queue: one card per open task, stacked. */}
      {room.queue.slice(0, 7).map((task, index) => (
        <QueueCard
          key={task.id}
          index={index}
          status={task.status}
          onSelect={() => go({ item: { kind: taskItemKind(task.type), id: taskItemId(task) } })}
          label={task.title}
        />
      ))}

      {room.queue.length === 0 ? (
        <Text position={[0, 0.5, 0.2]} fontSize={0.1} anchorX="center" color="#8a93a2">
          queue empty
        </Text>
      ) : null}

      {/* Counterparty nodes, with a line back to the agent. */}
      {room.nodes.slice(0, 6).map((node, index) => {
        const angle = (index / Math.max(1, Math.min(6, room.nodes.length))) * Math.PI - Math.PI / 2;
        const position = new THREE.Vector3(Math.cos(angle) * 1.35, 0.3, Math.sin(angle) * 0.9 + 0.9);
        const maxExposure = Math.max(...room.nodes.map((n) => n.exposure), 1);
        const size = 0.07 + (node.exposure / maxExposure) * 0.11;
        return (
          <group key={node.counterparty.id}>
            <Line
              points={[
                [0, 0.05, 0],
                [position.x, position.y, position.z],
              ]}
              color={node.risk_score >= 45 ? COLORS.red : "#2b3545"}
              lineWidth={1}
              transparent
              opacity={0.5}
            />
            <CounterpartyNode
              position={position}
              size={size}
              risk={node.risk_score}
              label={node.counterparty.name}
              exposure={node.exposure}
            />
          </group>
        );
      })}
    </group>
  );
}

function taskItemKind(type: string): string {
  if (type === "approve_payment") return "payment";
  if (type === "approve_journal_entry") return "entry";
  if (type === "investigate_alert") return "alert";
  return "task";
}

function taskItemId(task: { payload: Record<string, unknown>; id: string }): string {
  return String(
    task.payload.payment_id ?? task.payload.entry_id ?? task.payload.alert_id ?? task.id,
  );
}

function QueueCard({
  index,
  label,
  status,
  onSelect,
}: {
  index: number;
  label: string;
  status: string;
  onSelect: () => void;
}) {
  const mesh = useRef<THREE.Mesh>(null);
  useFrame((state) => {
    if (!mesh.current) return;
    // Cards hover slightly out of phase, so a stack reads as a queue.
    mesh.current.position.y = 0.12 + index * 0.1 + Math.sin(state.clock.elapsedTime + index) * 0.01;
  });

  return (
    <group position={[-1.05, 0, 0.75]}>
      <mesh
        ref={mesh}
        rotation={[-Math.PI / 2.6, 0, 0]}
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
        <boxGeometry args={[1.25, 0.6, 0.02]} />
        <meshStandardMaterial
          color="#141b26"
          emissive={statusColor(status)}
          emissiveIntensity={0.25}
          roughness={0.5}
        />
      </mesh>
      <Text
        position={[0, 0.2 + index * 0.1, 0.36]}
        rotation={[-Math.PI / 2.6, 0, 0]}
        fontSize={0.058}
        maxWidth={1.18}
        anchorX="center"
        anchorY="middle"
        color="#e6ebf2"
      >
        {label.length > 54 ? `${label.slice(0, 54)}…` : label}
      </Text>
    </group>
  );
}

function CounterpartyNode({
  position,
  size,
  risk,
  label,
  exposure,
}: {
  position: THREE.Vector3;
  size: number;
  risk: number;
  label: string;
  exposure: number;
}) {
  return (
    <group position={position}>
      <mesh>
        <sphereGeometry args={[size, 16, 16]} />
        <meshStandardMaterial
          color="#1b2330"
          emissive={riskColor(risk)}
          emissiveIntensity={risk >= 45 ? 0.6 : 0.15}
          roughness={0.45}
        />
      </mesh>
      <Text
        position={[0, size + 0.14, 0]}
        fontSize={0.052}
        anchorX="center"
        anchorY="bottom"
        color={risk >= 45 ? riskColor(risk) : "#aab3c0"}
      >
        {`${label}  ${formatINRShort(exposure)}${risk >= 45 ? `  risk ${risk}` : ""}`}
      </Text>
    </group>
  );
}

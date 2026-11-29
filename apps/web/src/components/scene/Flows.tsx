"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Line } from "@react-three/drei";
import * as THREE from "three";

/**
 * Money as motion.
 *
 * One instanced mesh carries every particle on the screen regardless of how
 * many flows there are, so thousands of transactions cost one draw call. The
 * particle count per flow scales with amount, and direction is literally the
 * direction of travel — the link between Motors and Scooter moves one way.
 */

export interface Flow {
  id: string;
  from: THREE.Vector3;
  to: THREE.Vector3;
  amount: number;
  color: string;
  label?: string;
  /** Mule paths are drawn as a dashed red line with faster particles. */
  urgent?: boolean;
}

const MAX_PARTICLES = 1200;

function particleCountFor(amount: number, max: number): number {
  const ratio = max > 0 ? amount / max : 0.3;
  return Math.max(4, Math.round(4 + ratio * 26));
}

/** A gentle arc so two-way links do not overlap into one straight line. */
function arcPoint(from: THREE.Vector3, to: THREE.Vector3, t: number, lift: number): THREE.Vector3 {
  const point = from.clone().lerp(to, t);
  point.y += Math.sin(t * Math.PI) * lift;
  return point;
}

export function Flows({ flows, speed = 0.22 }: { flows: Flow[]; speed?: number }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  const particles = useMemo(() => {
    const max = Math.max(1, ...flows.map((f) => f.amount));
    const out: Array<{ flow: number; offset: number; scale: number }> = [];
    flows.forEach((flow, flowIndex) => {
      const count = particleCountFor(flow.amount, max);
      for (let i = 0; i < count && out.length < MAX_PARTICLES; i++) {
        out.push({
          flow: flowIndex,
          offset: i / count,
          scale: flow.urgent ? 0.14 : 0.1,
        });
      }
    });
    return out;
  }, [flows]);

  // Per-instance colour via setColorAt, so one mesh can carry cash (cyan),
  // vendor outflow (amber) and mule paths (red) at once.
  useLayoutEffect(() => {
    if (!mesh.current || particles.length === 0) return;
    const color = new THREE.Color();
    particles.forEach((particle, i) => {
      color.set(flows[particle.flow]?.color ?? "#ffffff");
      mesh.current!.setColorAt(i, color);
    });
    if (mesh.current.instanceColor) mesh.current.instanceColor.needsUpdate = true;
  }, [particles, flows]);

  useFrame((state) => {
    if (!mesh.current || particles.length === 0) return;
    const time = state.clock.getElapsedTime();
    particles.forEach((particle, i) => {
      const flow = flows[particle.flow];
      if (!flow) return;
      const rate = flow.urgent ? speed * 2 : speed;
      const t = (particle.offset + time * rate) % 1;
      const lift = flow.urgent ? 1.2 : 2.2;
      const position = arcPoint(flow.from, flow.to, t, lift);
      dummy.position.copy(position);
      // Fade in and out at the ends so particles do not pop.
      const fade = Math.sin(t * Math.PI);
      const scale = particle.scale * (0.5 + fade * 0.8);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      mesh.current!.setMatrixAt(i, dummy.matrix);
    });
    mesh.current.instanceMatrix.needsUpdate = true;
  });

  if (flows.length === 0) return null;

  return (
    <group>
      {flows.map((flow) => {
        const points = Array.from({ length: 24 }, (_, i) =>
          arcPoint(flow.from, flow.to, i / 23, flow.urgent ? 1.2 : 2.2),
        );
        return (
          <Line
            key={flow.id}
            points={points}
            color={flow.color}
            lineWidth={flow.urgent ? 2 : 1}
            transparent
            opacity={flow.urgent ? 0.75 : 0.35}
            dashed={flow.urgent}
            dashSize={0.45}
            gapSize={0.3}
          />
        );
      })}

      <instancedMesh
        key={particles.length}
        ref={mesh}
        args={[undefined, undefined, Math.max(1, particles.length)]}
        frustumCulled={false}
      >
        <sphereGeometry args={[1, 8, 8]} />
        <meshBasicMaterial toneMapped={false} transparent opacity={0.95} />
      </instancedMesh>
    </group>
  );
}

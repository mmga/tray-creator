"use client";

import { useEffect, useMemo, useRef, type ComponentRef } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { RENDER_CONFIG } from "@/lib/config";

const MODEL_ROTATION = new THREE.Euler(-Math.PI / 2, 0, 0);
const MODEL_ROTATION_MATRIX = new THREE.Matrix4().makeRotationFromEuler(MODEL_ROTATION);

export interface PreviewPart {
  id: string;
  geometry: THREE.BufferGeometry;
  position?: [number, number, number];
  color?: string;
}

interface PreviewProps {
  parts: PreviewPart[];
  minimumDistance?: number;
  storage?: boolean;
  /** 只在更换模型、预览模式或提起托盘时重新定位，拖动爆炸间距保留视角。 */
  viewKey: string;
}

function PartMesh({ geometry, color = RENDER_CONFIG.modelColor, position }: PreviewPart) {
  const edges = useMemo(
    () => new THREE.EdgesGeometry(geometry, RENDER_CONFIG.edgeThreshold),
    [geometry],
  );
  useEffect(() => () => edges.dispose(), [edges]);

  return (
    <group rotation={MODEL_ROTATION} position={position}>
      <mesh geometry={geometry} castShadow receiveShadow>
        <meshStandardMaterial color={color} metalness={0.15} roughness={0.75} side={THREE.DoubleSide} />
      </mesh>
      <lineSegments geometry={edges}>
        <lineBasicMaterial color="#3a342b" transparent opacity={0.75} />
      </lineSegments>
    </group>
  );
}

function CameraAutoFit({ parts, minimumDistance = 0, storage }: Omit<PreviewProps, "viewKey">) {
  const { camera, controls, invalidate } = useThree();
  const fitted = useRef(false);

  useEffect(() => {
    if (fitted.current || !controls) return;
    const sceneBox = new THREE.Box3();
    for (const { geometry, position } of parts) {
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      if (!geometry.boundingBox) continue;
      const box = geometry.boundingBox.clone().applyMatrix4(MODEL_ROTATION_MATRIX);
      if (position) box.translate(new THREE.Vector3(...position));
      sceneBox.union(box);
    }
    if (sceneBox.isEmpty()) return;

    const { center, radius } = sceneBox.getBoundingSphere(new THREE.Sphere());
    const halfAngle = ((camera as THREE.PerspectiveCamera).fov * Math.PI) / 360;
    const distance = Math.max(radius / Math.sin(halfAngle) * (storage ? 0.85 : 0.8), minimumDistance);
    const offset = distance * Math.SQRT1_2;
    camera.position.set(center.x + offset, center.y + offset, center.z + offset);
    const orbit = controls as ComponentRef<typeof OrbitControls>;
    orbit.target.copy(center);
    orbit.update();
    fitted.current = true;
    invalidate();
  }, [camera, controls, invalidate, parts, minimumDistance, storage]);

  return null;
}

function configureRenderer({ gl }: { gl: THREE.WebGLRenderer }) {
  gl.setClearColor("#3d3b38");
  gl.toneMapping = THREE.ACESFilmicToneMapping;
  gl.toneMappingExposure = 1.2;
}

function ContextRecovery() {
  const { gl, invalidate } = useThree();
  useEffect(() => {
    const canvas = gl.domElement;
    const lost = (event: Event) => event.preventDefault();
    const restored = () => {
      // Three.js 重建上下文时会重置背景色，按需渲染还需要主动请求一帧。
      configureRenderer({ gl });
      invalidate();
    };
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", restored);
    return () => {
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
    };
  }, [gl, invalidate]);

  return null;
}

export function ModelPreviewCanvas({ parts, viewKey, minimumDistance, storage }: PreviewProps) {
  const fitKey = [viewKey, ...parts.map((part) => part.geometry.uuid)].join(":");
  return (
    <Canvas
      frameloop="demand"
      camera={{
        position: RENDER_CONFIG.camera.position as [number, number, number],
        fov: RENDER_CONFIG.camera.fov,
        near: 0.1,
        far: storage ? 3000 : 2000,
      }}
      gl={{ antialias: true, alpha: false, powerPreference: "default", failIfMajorPerformanceCaveat: false }}
      onCreated={configureRenderer}
    >
      <ContextRecovery />
      <ambientLight intensity={storage ? 0.28 : 0.25} color="#ffeecc" />
      <directionalLight position={[40, 120, 60]} intensity={1.5} color="#fff8f0" castShadow />
      <directionalLight position={[-60, 60, 20]} intensity={0.6} color="#ffeedd" />
      <directionalLight position={[0, -20, 80]} intensity={storage ? 0.35 : 0.4} color="#ffe8cc" />
      <directionalLight position={[-20, 20, -60]} intensity={0.2} color="#ccddff" />
      {parts.map((part) => <PartMesh key={part.id} {...part} />)}
      {parts.length > 0 && (
        <CameraAutoFit key={fitKey} parts={parts} minimumDistance={minimumDistance} storage={storage} />
      )}
      <OrbitControls
        makeDefault
        enableDamping
        dampingFactor={0.1}
        mouseButtons={{ LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN }}
        minDistance={10}
        maxDistance={storage ? 1200 : 900}
        maxPolarAngle={Math.PI / 1.5}
      />
    </Canvas>
  );
}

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

// 预览换型会新建几何，切换视图只复用坐标，每次挂载独立管理显卡资源。
const edgePositions = new WeakMap<THREE.BufferGeometry, THREE.BufferAttribute["array"]>();

function createPreviewEdges(geometry: THREE.BufferGeometry) {
  const positions = edgePositions.get(geometry);
  if (positions) return new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const edges = new THREE.EdgesGeometry(geometry, RENDER_CONFIG.edgeThreshold);
  edgePositions.set(geometry, edges.getAttribute("position").array);
  return edges;
}

function PartMesh({ geometry, color = RENDER_CONFIG.modelColor, position }: PreviewPart) {
  const [surface, edges] = useMemo(() => {
    // 模型缓存可能先于画布换帧释放。共享顶点数据，让显示几何随画布卸载。
    const surface = new THREE.BufferGeometry().setIndex(geometry.index);
    surface.attributes = geometry.attributes;
    surface.drawRange = geometry.drawRange;
    return [surface, createPreviewEdges(geometry)];
  }, [geometry]);
  useEffect(() => () => {
    surface.dispose();
    edges.dispose();
  }, [surface, edges]);

  return (
    <group rotation={MODEL_ROTATION} position={position}>
      <mesh geometry={surface} castShadow receiveShadow>
        <meshStandardMaterial color={color} metalness={0.15} roughness={0.75} side={THREE.DoubleSide} />
      </mesh>
      <lineSegments geometry={edges}>
        <lineBasicMaterial color="#3a342b" transparent opacity={0.75} />
      </lineSegments>
    </group>
  );
}

function CameraAutoFit({ parts, minimumDistance = 0, storage }: Omit<PreviewProps, "viewKey">) {
  const { get, controls, size, invalidate } = useThree();
  const fitted = useRef<{ aspect: number; distance: number } | null>(null);
  const aspect = Math.min(1, size.width / size.height);

  useEffect(() => {
    const scene = get();
    if (!controls || scene.controls !== controls || !(aspect > 0) || fitted.current?.aspect === aspect) return;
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
    const lens = scene.camera as THREE.PerspectiveCamera;
    // 竖屏由水平视角限制，包围球在较窄的方向上也要留出旋转余量。
    const halfAngle = Math.atan(Math.tan(lens.fov * Math.PI / 360) * aspect);
    const distance = Math.max(radius * 1.05 / Math.sin(halfAngle), minimumDistance * Math.sqrt(1.5));
    const orbit = scene.controls as ComponentRef<typeof OrbitControls>;
    orbit.maxDistance = Math.max(storage ? 1200 : 900, distance * 1.5);
    lens.far = Math.max(storage ? 3000 : 2000, orbit.maxDistance + radius * 1.1);
    lens.near = Math.min(5, Math.max(0.1, distance / 1000));
    lens.updateProjectionMatrix();

    if (fitted.current) {
      // 跨越横竖屏时保留平移目标、观察方向和用户相对缩放。
      lens.position.sub(orbit.target).multiplyScalar(distance / fitted.current.distance).add(orbit.target);
    } else {
      const offset = distance / Math.sqrt(3);
      lens.position.set(center.x + offset, center.y + offset, center.z + offset);
      orbit.target.copy(center);
    }
    orbit.update();
    fitted.current = { aspect, distance };
    invalidate();
  }, [aspect, get, controls, invalidate, parts, minimumDistance, storage]);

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

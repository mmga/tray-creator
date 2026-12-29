import { geometries, measurements } from "@jscad/modeling";
import type { Geom3, Poly3 } from "@jscad/modeling/src/geometries/types";
import { layerMeshStep, triangulateJscad } from "./jscad-triangulation";
import stlSerializer from "@jscad/stl-serializer";
import { serializeBinary } from "@jscad/stl-serializer/CSGToStlb";
import type { STLExportResult } from "./model-ports";
import { findInserts, openEdges, type Vertex } from "./mesh-junctions";

type Face = [Vertex, Vertex, Vertex];

const HEADER_BYTES = 84;
const FACE_BYTES = 50;
const JOIN_TOLERANCE = 0.003;

function faceNormal([a, b, c]: Face): Vertex {
  const u = b[0] - a[0], v = b[1] - a[1], w = b[2] - a[2];
  const x = c[0] - a[0], y = c[1] - a[1], z = c[2] - a[2];
  return [v * z - w * y, w * x - u * z, u * y - v * x];
}

function readVertex(input: DataView, offset: number): Vertex {
  return [input.getFloat32(offset, true), input.getFloat32(offset + 4, true), input.getFloat32(offset + 8, true)];
}

// 每个三角面与原点围成的有向体积相加，封闭内腔按负值抵消。
function hasPositiveVolume(faces: readonly Face[]) {
  let total = 0;
  for (const [a, b, c] of faces) {
    total += a[0] * (b[1] * c[2] - b[2] * c[1]) +
      a[1] * (b[2] * c[0] - b[0] * c[2]) +
      a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  return total > 0;
}

/** 只去掉零面积面并拆分量化造成的 T 形接缝。无法确认闭合或朝向时交由调用者处理。 */
export async function closeStlMesh(blob: Blob): Promise<Blob | null> {
  const buffer = await blob.arrayBuffer();
  const data = new DataView(buffer);
  if (data.byteLength < HEADER_BYTES) return null;
  const count = data.getUint32(80, true);
  if (!count || data.byteLength !== HEADER_BYTES + count * FACE_BYTES) return null;
  const faces: Face[] = [];
  const source: number[] = [];
  for (let i = 0; i < count; i++) {
    const start = HEADER_BYTES + i * FACE_BYTES + 12;
    const face: Face = [readVertex(data, start), readVertex(data, start + 12), readVertex(data, start + 24)];
    if (face.some(vertex => !vertex.every(Number.isFinite))) return null;
    if (!faceNormal(face).some(Boolean)) continue;
    faces.push(face);
    source.push(i);
  }
  if (!faces.length) return null;
  const open = openEdges(faces);
  if (!open) return null;
  if (!open.length && faces.length === count) return hasPositiveVolume(faces) ? blob : null;

  const { inserts, complete } = findInserts(open, JOIN_TOLERANCE);
  if (!complete) return null;

  const repaired = faces.flatMap((face, index): { face: Face; index: number }[] => {
    const boundary = face.flatMap((point, edge) => [point, ...(inserts.get(index * 3 + edge) ?? [])]);
    if (boundary.length === 3) return [{ face, index }];
    const center: Vertex = [0, 1, 2].map((i) => Math.fround((face[0][i] + face[1][i] + face[2][i]) / 3)) as Vertex;
    return boundary.map((vertex, i) => ({ face: [center, vertex, boundary[(i + 1) % boundary.length]], index }));
  });
  const result = repaired.map(({ face }) => face);
  if (openEdges(result)?.length !== 0 || !hasPositiveVolume(result)) return null;
  const output = new Uint8Array(HEADER_BYTES + repaired.length * FACE_BYTES);
  output.set(new Uint8Array(buffer, 0, HEADER_BYTES));
  const view = new DataView(output.buffer);
  view.setUint32(80, repaired.length, true);
  for (let i = 0; i < repaired.length; i++) {
    const { face, index } = repaired[i];
    const offset = HEADER_BYTES + i * FACE_BYTES;
    const start = HEADER_BYTES + source[index] * FACE_BYTES;
    if (face === faces[index]) {
      output.set(new Uint8Array(buffer, start, FACE_BYTES), offset);
      continue;
    }
    const n = faceNormal(face), original = faceNormal(faces[index]);
    if (n[0] * original[0] + n[1] * original[1] + n[2] * original[2] <= 0) return null;
    const length = Math.hypot(...n);
    n.forEach((v, k) => view.setFloat32(offset + 4 * k, v / length, true));
    face.forEach((vertex, j) => vertex.forEach((value, k) => view.setFloat32(offset + 12 + j * 12 + k * 4, value, true)));
    view.setUint16(offset + 48, data.getUint16(start + 48, true), true);
  }
  return new Blob([output], { type: blob.type });
}

export function serializeStlTriangles(triangles: Poly3[]): Blob {
  const mesh = geometries.geom3.create(triangles);
  return new Blob(serializeBinary([mesh], {}), { type: "application/sla" });
}

export async function exportStl(geometry: Geom3, filename: string, verifyClosed = false): Promise<STLExportResult> {
  const epsilon = measurements.measureEpsilon(geometry);
  // 超大模型先限制步长。过细的网格写入单精度时反而可能形成翻面薄片。
  const start = layerMeshStep(geometry) ?? (epsilon > JOIN_TOLERANCE ? 0.001 : epsilon);
  let raw: Blob | undefined;
  for (const step of [start, 1e-5]) {
    const binary = serializeStlTriangles(triangulateJscad(geometry, step));
    if (binary.size <= HEADER_BYTES) continue;
    raw ??= binary;
    const blob = await closeStlMesh(binary);
    if (blob) return { blob, filename };
  }

  // 只有原序列化器的默认步长足够细时才回退，避免粗网格将超差缺口直接抹平。
  if (epsilon <= JOIN_TOLERANCE) {
    const legacy = new Blob(stlSerializer.serialize({ binary: true }, geometry), { type: "application/sla" });
    const checked = await closeStlMesh(legacy);
    if (checked) return { blob: checked, filename };
    if (legacy.size > HEADER_BYTES) raw = legacy;
  }
  if (!raw) throw new Error(`零件 ${filename} 没有可导出的三角面`);
  if (verifyClosed) throw new Error(`零件 ${filename} 的 STL 网格未闭合或整体朝向异常，请检查底座轮廓或分割线后重试`);
  return { blob: raw, filename, meshWarning: true };
}

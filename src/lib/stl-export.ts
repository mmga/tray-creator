import { geometries, measurements } from "@jscad/modeling";
import type { Geom3 } from "@jscad/modeling/src/geometries/types";
import snapPolygons from "@jscad/modeling/src/operations/modifiers/snapPolygons";
import insertTjunctions from "@jscad/modeling/src/operations/modifiers/insertTjunctions";
import triangulatePolygons from "@jscad/modeling/src/operations/modifiers/triangulatePolygons";
import stlSerializer from "@jscad/stl-serializer";
import { serializeBinary } from "@jscad/stl-serializer/CSGToStlb";
import type { STLExportResult } from "./model-ports";

type Vertex = [number, number, number];
type Face = [Vertex, Vertex, Vertex];
type OpenEdge = { index: number; from: Vertex; to: Vertex };

const HEADER_BYTES = 84;
const FACE_BYTES = 50;
const JOIN_TOLERANCE = 0.003;

function faceNormal([a, b, c]: Face): Vertex {
  const u = b[0] - a[0], v = b[1] - a[1], w = b[2] - a[2];
  const x = c[0] - a[0], y = c[1] - a[1], z = c[2] - a[2];
  return [v * z - w * y, w * x - u * z, u * y - v * x];
}

function openEdges(faces: Face[]) {
  // STL 没有顶点索引。按原坐标去重后用索引配对，避免反复格式化长坐标字符串。
  const layers = new Map<number, Map<number, Map<number, number>>>();
  const points: Vertex[] = [];
  function vertexId(point: Vertex) {
    const [x, y, z] = point;
    let layer = layers.get(z);
    if (!layer) layers.set(z, layer = new Map());
    let row = layer.get(y);
    if (!row) layer.set(y, row = new Map());
    let id = row.get(x);
    if (id === undefined) {
      id = points.length;
      row.set(x, id);
      points.push(point);
    }
    return id;
  }
  const stride = faces.length * 3;
  if (!Number.isSafeInteger(stride * stride)) return null;
  const edges = new Map<number, number>();
  for (let face = 0; face < faces.length; face++) {
    const vertices = faces[face];
    const ids = [vertexId(vertices[0]), vertexId(vertices[1]), vertexId(vertices[2])];
    for (let edge = 0; edge < 3; edge++) {
      const a = ids[edge], b = ids[(edge + 1) % 3];
      if (a === b) return null;
      const key = Math.min(a, b) * stride + Math.max(a, b);
      const previous = edges.get(key);
      // 正负号表示边的方向，0 表示已配对，第三次出现或同向重合均不合法。
      if (previous === undefined) edges.set(key, (a < b ? 1 : -1) * (face * 3 + edge + 1));
      else if (previous !== 0 && (previous > 0) !== (a < b)) edges.set(key, 0);
      else return null;
    }
  }
  const open: OpenEdge[] = [];
  edges.forEach((value, key) => {
    if (!value) return;
    const a = points[Math.floor(key / stride)], b = points[key % stride];
    open.push({ index: Math.abs(value) - 1, from: value > 0 ? a : b, to: value > 0 ? b : a });
  });
  return open;
}

function readVertex(input: DataView, offset: number): Vertex {
  return [input.getFloat32(offset, true), input.getFloat32(offset + 4, true), input.getFloat32(offset + 8, true)];
}

function interiorRatio(point: Vertex, from: Vertex, to: Vertex) {
  const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
  const x = point[0] - from[0], y = point[1] - from[1], z = point[2] - from[2];
  const t = (dx * x + dy * y + dz * z) / (dx * dx + dy * dy + dz * dz);
  if (t <= 0 || t >= 1) return null;
  const error2 = (t * dx - x) ** 2 + (t * dy - y) ** 2 + (t * dz - z) ** 2;
  return error2 <= JOIN_TOLERANCE ** 2 ? t : null;
}

function findInserts(open: OpenEdge[]) {
  // T 形接缝从共享端点向里配对，只有反向邻边的端点才可能是待插入点。
  type Segment = { from: Vertex; to: Vertex; source: OpenEdge };
  const incoming = new Map<Vertex, Set<Segment>>();
  const outgoing = new Map<Vertex, Set<Segment>>();
  const pending: Vertex[] = [];
  const inserts = new Map<number, { point: Vertex; ratio: number }[]>();
  function add(table: Map<Vertex, Set<Segment>>, point: Vertex, segment: Segment) {
    let edges = table.get(point);
    if (!edges) table.set(point, edges = new Set());
    edges.add(segment);
    pending.push(point);
  }
  function connect(from: Vertex, to: Vertex, source: OpenEdge) {
    const segment = { from, to, source };
    add(outgoing, from, segment);
    add(incoming, to, segment);
  }
  function remove(s: Segment) {
    outgoing.get(s.from)!.delete(s);
    incoming.get(s.to)!.delete(s);
  }
  function split(long: Segment, short: Segment, point: Vertex) {
    const { source } = long;
    const ratio = interiorRatio(point, source.from, source.to);
    if (ratio === null || interiorRatio(point, long.from, long.to) === null) return false;
    const key = source.index;
    let list = inserts.get(key);
    if (!list) inserts.set(key, list = []);
    list.push({ point, ratio });
    remove(long);
    remove(short);
    if (point === short.from) connect(point, long.to, source);
    else connect(long.from, point, source);
    return true;
  }
  for (const edge of open) connect(edge.from, edge.to, edge);
  while (pending.length) {
    const key = pending.pop()!;
    for (const left of incoming.get(key) ?? []) {
      for (const right of outgoing.get(key) ?? []) {
        if (left.from === right.to) {
          remove(left);
          remove(right);
          break;
        }
        if (split(left, right, right.to) || split(right, left, left.from)) break;
      }
    }
  }
  for (const edges of incoming.values()) if (edges.size) return null;
  const result = new Map<number, Vertex[]>();
  for (const [key, list] of inserts) result.set(key, list.sort((a, b) => a.ratio - b.ratio).map(item => item.point));
  return result;
}

/** 只去掉零面积面并拆分量化造成的 T 形接缝。无法确认闭合时交由调用者处理。 */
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
  if (!open.length && faces.length === count) return blob;

  const inserts = findInserts(open);
  if (!inserts) return null;

  const repaired = faces.flatMap((face, index): { face: Face; index: number }[] => {
    const boundary = face.flatMap((point, edge) => [point, ...(inserts.get(index * 3 + edge) ?? [])]);
    if (boundary.length === 3) return [{ face, index }];
    const center: Vertex = [0, 1, 2].map((i) => Math.fround((face[0][i] + face[1][i] + face[2][i]) / 3)) as Vertex;
    return boundary.map((vertex, i) => ({ face: [center, vertex, boundary[(i + 1) % boundary.length]], index }));
  });
  if (openEdges(repaired.map(({ face }) => face))?.length !== 0) return null;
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

export async function exportStl(geometry: Geom3, filename: string, verifyClosed = false): Promise<STLExportResult> {
  const raw = new Blob(stlSerializer.serialize({ binary: true }, geometry), { type: "application/sla" });
  if (raw.size <= HEADER_BYTES) throw new Error(`零件 ${filename} 没有可导出的三角面`);
  const checked = await closeStlMesh(raw);
  if (checked) return { blob: checked, filename };
  // 大模型的默认步长可能超过接缝容差，而过细的网格又会在写入单精度时产生薄片。
  const steps = measurements.measureEpsilon(geometry) > JOIN_TOLERANCE ? [0.001, 1e-5] : [1e-5];
  for (const step of steps) {
    const polygons = snapPolygons(step, geometries.geom3.toPolygons(geometry));
    // 中心点也要沿用同一精度，否则三角化时会再次按外形尺寸粗化。
    const mesh = geometries.geom3.create(triangulatePolygons(step, insertTjunctions(polygons)));
    const blob = await closeStlMesh(new Blob(serializeBinary([mesh], {}), { type: raw.type }));
    if (blob) return { blob, filename };
  }
  if (verifyClosed) throw new Error(`零件 ${filename} 的 STL 网格未闭合，请检查底座轮廓或分割线后重试`);
  return { blob: raw, filename, meshWarning: true };
}

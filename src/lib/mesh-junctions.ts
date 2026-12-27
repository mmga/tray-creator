export type Vertex = [number, number, number];
type OpenEdge = { index: number; from: Vertex; to: Vertex };

/** 记录每条有向边在所有面中的连续编号。重复同向边或一条边被三个面共享时拒绝配对。 */
export function openEdges(faces: Vertex[][]) {
  // 按原坐标去重后用索引配对，避免反复格式化长坐标字符串。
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
  const stride = faces.reduce((count, face) => count + face.length, 0);
  if (!Number.isSafeInteger(stride * stride)) return null;
  const edges = new Map<number, number>();
  let index = 0;
  for (const vertices of faces) {
    const ids = vertices.map(vertexId);
    for (let edge = 0; edge < ids.length; edge++, index++) {
      const a = ids[edge], b = ids[(edge + 1) % ids.length];
      if (a === b) return null;
      const key = Math.min(a, b) * stride + Math.max(a, b);
      const previous = edges.get(key);
      // 正负号表示边的方向，0 表示已配对，第三次出现或同向重合均不合法。
      if (previous === undefined) edges.set(key, (a < b ? 1 : -1) * (index + 1));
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

function interiorRatio(point: Vertex, from: Vertex, to: Vertex, tolerance: number) {
  const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
  const x = point[0] - from[0], y = point[1] - from[1], z = point[2] - from[2];
  const t = (dx * x + dy * y + dz * z) / (dx * dx + dy * dy + dz * dz);
  if (t <= 0 || t >= 1) return null;
  const error2 = (t * dx - x) ** 2 + (t * dy - y) ** 2 + (t * dz - z) ** 2;
  return error2 <= tolerance ** 2 ? t : null;
}

/** 三角化之前可以只拆分确定的接缝，STL 验收则必须消除全部开边。 */
export function findInserts(open: OpenEdge[], tolerance: number) {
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
    const ratio = interiorRatio(point, source.from, source.to, tolerance);
    if (ratio === null || interiorRatio(point, long.from, long.to, tolerance) === null) return false;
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
  const complete = Array.from(incoming.values()).every(edges => edges.size === 0);
  const result = new Map<number, Vertex[]>();
  for (const [key, list] of inserts) result.set(key, list.sort((a, b) => a.ratio - b.ratio).map(item => item.point));
  return { inserts: result, complete };
}

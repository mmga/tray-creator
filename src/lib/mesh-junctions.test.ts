import { geometries, primitives } from "@jscad/modeling";
import { expect, it } from "vitest";
import { triangulateJscad } from "./jscad-triangulation";
import { findInserts, openEdges, type Vertex } from "./mesh-junctions";

it("混合三角和多边形的边连续编号，按同一长边的行进方向补入多个点", () => {
  const faces = geometries.geom3.toPoints(primitives.cuboid({ size: [6, 6, 6] }));
  const [a, b, c, d] = faces.pop()!;
  const p = a.map((v, i) => v + (b[i] - v) / 3) as Vertex;
  const q = b.map((v, i) => v + (a[i] - v) / 3) as Vertex;
  faces.unshift([a, p, d], [p, q, d], [q, b, c, d]);

  const edges = openEdges(faces)!;
  const { inserts, complete } = findInserts(edges, 1e-5);
  expect(complete).toBe(true);
  expect(inserts.size).toBe(1);
  expect(inserts.get(edges.find(edge => edge.from === b && edge.to === a)!.index)).toEqual([q, p]);

  const triangles = triangulateJscad(geometries.geom3.fromPoints(faces));
  expect(openEdges(triangles.map(face => face.vertices))).toEqual([]);
});

it.each([0, 1, 2].flatMap((shift) => [0, 1e-5].map((gap) => ({ shift, gap }))))(
  "三角面旋转 $shift 次后补入偏差 $gap 的接缝点，不留下共线或倒置薄片",
  ({ shift, gap }) => {
    const a: Vertex = [0, 0, 0], b: Vertex = [2, 0, 0], c: Vertex = [0, 2, 0];
    const d: Vertex = [0, 0, -2], p: Vertex = [1, gap, 0];
    const top = [a, b, c, a, b].slice(shift, shift + 3);
    const tetrahedron = geometries.geom3.fromPoints([top, [b, p, d], [p, a, d], [b, d, c], [c, d, a]]);
    const triangles = triangulateJscad(tetrahedron);
    const floor = triangles.filter(({ vertices }) => vertices.every((v) => v[2] === 0));
    expect(floor).toHaveLength(2);
    for (const face of floor) expect(geometries.poly3.plane(face)[2]).toBeCloseTo(1);
    expect(openEdges(triangles.map((face) => face.vertices))).toEqual([]);
  },
);

it.each([0, 1, 2])("同一接缝点落在相邻两边时不生成折返面，角点偏移 %i", (shift) => {
  const a: Vertex = [-1, 0, 0], b: Vertex = [-0.4, -1, 0], d: Vertex = [-0.5, -0.2, -1];
  // 同一孔口顶点在布尔切削后落在舍入分界线两侧。
  const p: Vertex = [0.0000049, 0, 0], q: Vertex = [0.0000051, 0, 0];
  const top = [a, b, q, a, b].slice(shift, shift + 3);
  const model = geometries.geom3.fromPoints([top, [b, a, d], [p, b, d], [a, p, d]]);
  const triangles = triangulateJscad(model);
  expect(triangles).toHaveLength(4);
  expect(openEdges(triangles.map(face => face.vertices))).toEqual([]);
  const floor = triangles.find(face => face.vertices.every(v => v[2] === 0))!;
  expect(geometries.poly3.plane(floor)[2]).toBeCloseTo(1);
});

it("已有的可补接缝不应掩盖另一处开边，同向或三面共边均不接受", () => {
  const a: Vertex = [0, 0, 0], b: Vertex = [2, 0, 0], c: Vertex = [0, 1, 0];
  const d: Vertex = [0, -1, 0], p: Vertex = [1, 0.0004, 0];
  const edges = openEdges([[a, b, c], [b, p, d], [p, a, d]])!;
  expect(findInserts(edges, 1e-5).inserts.size).toBe(0);
  const { inserts, complete } = findInserts(edges, 0.003);
  expect(inserts.get(0)).toEqual([p]);
  expect(complete).toBe(false);
  expect(openEdges([[a, b, c], [a, b, d]])).toBeNull();
  expect(openEdges([[a, b, c], [b, a, d], [a, b, p]])).toBeNull();
});

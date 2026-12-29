import { extrusions, geometries, measurements, primitives } from "@jscad/modeling";
import type { Geom2, Poly3 } from "@jscad/modeling/src/geometries/types";
import type { Vec2, Vec3 } from "@jscad/modeling/src/maths/types";
import type { TrayParams } from "@/types/tray";
import type { planGridTrayConstruction } from "./flat-tray-construction";
import { RENDER_CONFIG } from "./config";
import { getGridSlotPitchAxes } from "./grid-layout-math";
import { assertBaseHolePlan, createBaseOutline, profileEdges } from "./model-utils";
import { circleFitsMaterialEdges } from "./slot-profile-geometry";
import { planTrayBodyProfiles } from "./tray-body-profiles";

const { geom2, geom3, poly3 } = geometries;
const { slice } = extrusions;
const scale = RENDER_CONFIG.steppedGridScale;
const margin = 2 / scale;

function circle(x: number, y: number, radius: number) {
  // 先对齐孔圈再三角化。反过来做会让不同孔径间的窄三角面翻面。
  const ring = primitives.circle({ center: [x, y], radius, segments: RENDER_CONFIG.cylinderSegments });
  return geom2.fromPoints(geom2.toSides(ring).map(([[u, v]]) =>
    [Math.round(u * scale) / scale, Math.round(v * scale) / scale] as Vec2));
}

function convex(points: Vec2[], cx = 0, cy = 0) {
  const angle = ([x, y]: Vec2) => Math.atan2(y - cy, x - cx);
  return geom2.fromPoints(points.sort((a, b) => angle(a) - angle(b)));
}

function addWalls(faces: Poly3[], profile: Geom2, from: number, to: number) {
  for (const [a, b] of geom2.toSides(profile)) {
    faces.push(poly3.create([[...a, from], [...b, from], [...b, to], [...a, to]]));
  }
}

function addCap(faces: Poly3[], profile: Geom2, z: number, holes: Geom2[] = [], up = true) {
  const sides = geom2.toSides(profile);
  if (!holes.length) {
    const points = sides.map<Vec3>(([a]) => [...a, z]);
    faces.push(poly3.create(up ? points : points.reverse()));
    return;
  }
  const section = slice.fromSides([...sides, ...holes.flatMap(h => geom2.toSides(geom2.reverse(h)))]);
  const triangles = slice.toPolygons(section);
  const area = measurements.measureArea(profile) - holes.reduce((sum, h) => sum + measurements.measureArea(h), 0);
  const actual = triangles.reduce((sum, t) => sum + poly3.measureArea(t), 0);
  if (!(area > 0 && Math.abs(area - actual) < 1e-6)) throw new Error("网格水平面与槽孔轮廓不符，请检查间距和孔位");
  for (const t of triangles) faces.push(poly3.create(t.vertices.map<Vec3>(([x, y]) => [x, y, z])));
}

/** 独立直壁槽共用槽底、孔口和孔壁边界。接触或越过圆角的槽仍需实体切削。 */
export function tryBuildGridTrayMesh(params: TrayParams, plan: ReturnType<typeof planGridTrayConstruction>) {
  const { width, depth, height, grooves, baseHoles } = plan;
  if (plan.halfAxis || params.sideBevelWidth || plan.box.enabled) return null;
  // 旧中心孔可直接开在无槽底板上，保留原切削路径。
  if (baseHoles.structure === "magnet-post-hole" && !params.magnetPostHoles) return null;
  assertBaseHolePlan(baseHoles);
  const { columns } = params;
  const [profile] = planTrayBodyProfiles(width, depth, height, params.cornerRadius, 0);
  const outline = createBaseOutline(profile);
  const first = grooves[0];
  if (first) {
    const { pitchX, pitchY } = getGridSlotPitchAxes(params);
    if (pitchX - first.width < margin || pitchY - first.height < margin) return null;
    const edges = profileEdges(outline);
    const fits = first.shape === "circle"
      ? circleFitsMaterialEdges(edges, first.cx, first.cy, first.width / 2 + margin)
      : circleFitsMaterialEdges(edges, first.cx - first.width / 2, first.cy - first.height / 2, margin);
    if (!fits) return null;
  }

  const faces: Poly3[] = [];
  const openings = new Map<string, { ring: Geom2; x: number; y: number; radius: number }[]>();
  for (const hole of baseHoles.instructions) {
    if (hole.bottom < margin) return null;
    const ring = circle(hole.x, hole.y, hole.diameter / 2);
    addWalls(faces, ring, hole.top, hole.bottom);
    addCap(faces, ring, hole.bottom);
    if (hole.kind === "magnetic-base-hole") {
      addCap(faces, ring, hole.top, [], false);
    } else {
      const group = openings.get(hole.slotId) ?? [];
      group.push({ ring, x: hole.x, y: hole.y, radius: hole.diameter / 2 });
      openings.set(hole.slotId, group);
    }
  }

  // 按相邻槽的中线分块，窄隔墙上没有跨槽长边。外壁与底面也在同一位置分边。
  const w = width / 2, d = depth / 2;
  const xs = grooves.slice(1, columns).map((g, i) => (g.cx + grooves[i].cx) / 2);
  const ys = grooves.filter((_, i) => i % columns === 0).slice(1).map((g, i) => (g.cy + grooves[i * columns].cy) / 2);
  if ((xs.length && xs[0] + w <= profile.radius + margin) || (ys.length && ys[0] + d <= profile.radius + margin)) return null;
  const corners = geom2.toSides(outline).map(([point]) => point);
  const rim = convex([...corners, ...xs.flatMap<Vec2>(x => [[x, d], [x, -d]]), ...ys.flatMap<Vec2>(y => [[w, y], [-w, y]])]);
  addWalls(faces, rim, 0, height);
  addCap(faces, rim, 0, [], false);
  if (!grooves.length) addCap(faces, rim, height);

  const xEdges = [-w, ...xs, w], yEdges = [-d, ...ys, d];
  for (const [i, g] of grooves.entries()) {
    const row = Math.floor(i / columns), col = i % columns;
    const points: Vec2[] = [];
    for (const x of [xEdges[col], xEdges[col + 1]]) {
      for (const y of [yEdges[row], yEdges[row + 1]]) {
        if (Math.abs(x) === w && Math.abs(y) === d) points.push(...corners.filter(([a, b]) => a * x > 0 && b * y > 0));
        else points.push([x, y]);
      }
    }
    const slot = g.shape === "circle" ? circle(g.cx, g.cy, g.width / 2)
      : primitives.rectangle({ center: [g.cx, g.cy], size: [g.width, g.height] });
    const id = `grid-${row}-${col}`;
    const holes = openings.get(id);
    if (holes) {
      const edges = profileEdges(slot);
      if (holes.some(h => !circleFitsMaterialEdges(edges, h.x, h.y, h.radius + margin))) return null;
      openings.delete(id);
    }
    addCap(faces, convex(points, g.cx, g.cy), height, [slot]);
    addWalls(faces, slot, height, g.bottom);
    addCap(faces, slot, g.bottom, holes?.map(h => h.ring));
  }
  if (openings.size) throw new Error("磁铁桩孔未对应到网格槽位，请检查孔位");
  return Object.assign(geom3.create(faces), { isLayerMesh: true });
}

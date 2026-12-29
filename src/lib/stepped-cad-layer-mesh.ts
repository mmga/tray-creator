import { extrusions, geometries, measurements, modifiers } from "@jscad/modeling";
import type { Geom2, Poly3 } from "@jscad/modeling/src/geometries/types";
import { areaPaths, difference, FillRule, intersect, union, type Paths64 } from "clipper2-ts";
import { RENDER_CONFIG } from "@/lib/config";
import { footprintFromPaths, footprintPaths } from "@/lib/footprint-boolean";

const { geom2, geom3, poly3 } = geometries;
const { slice } = extrusions;
// JSCAD 运行时导出函数，类型声明把它标作同名模块。
const generalize = modifiers.generalize as unknown as typeof modifiers.generalize.generalize;
const SCALE = RENDER_CONFIG.steppedGridScale;
const RULE = FillRule.NonZero;

export interface CadLayer {
  fromHeight: number;
  toHeight: number;
  footprint: Geom2;
}

function prepare({ fromHeight, toHeight, footprint }: CadLayer) {
  // 高度差计算中的浮点尾数不能产生新的高度带。
  return { from: +fromHeight.toFixed(8), to: +toHeight.toFixed(8), paths: footprintPaths(footprint) };
}

type Band = ReturnType<typeof prepare>;
type Section = { bodies: Band[]; cuts: Band[] };

function material(bodies: Band[], cuts: Band[]): Paths64 {
  if (!bodies.length) return [];
  const subject = bodies.flatMap(band => band.paths);
  return cuts.length ? difference(subject, cuts.flatMap(band => band.paths), RULE) : union(subject, RULE);
}

// 从同一批原始轮廓求台阶面。先合并上下截面再相减会对同一交点舍入两次。
function exposed(here: Section, other: Section) {
  const ending = here.bodies.filter(band => !other.bodies.includes(band));
  // 合并分组的榫头已取过并集，台阶面使用相同的分组边界。
  const ledge = ending.length
    ? difference(material(ending, []), [...other.bodies, ...here.cuts].flatMap(band => band.paths), RULE)
    : [];
  const cuts = other.cuts.filter(band => !here.cuts.includes(band));
  if (!cuts.length || !here.bodies.length) return ledge;
  const floor = intersect(material(here.bodies, here.cuts), cuts.flatMap(band => band.paths), RULE);
  return ledge.length ? union([...ledge, ...floor], RULE) : floor;
}

function addCap(polygons: Poly3[], paths: Paths64, z: number, upward: boolean) {
  if (!paths.length) return;
  const section = slice.fromSides(geom2.toSides(footprintFromPaths(paths)));
  const triangles = slice.toPolygons(section);
  const area = areaPaths(paths) / (SCALE * SCALE);
  const merged = generalize({ simplify: true }, geom3.create(triangles)).polygons;
  // 合并共面三角形有时会漏掉凹角。底面位于 Z=0，单靠体积无法发现缺面。
  const matches = (faces: Poly3[]) => Math.abs(faces.reduce((sum, face) =>
    sum + poly3.measureArea(face), 0) - area) < 1e-6;
  const faces = matches(merged) ? merged : triangles;
  if (faces === triangles && !matches(faces)) throw new Error("阶梯水平面与截面不符，请检查轮廓和孔位");
  for (const face of faces) {
    const vertices = face.vertices.map<[number, number, number]>(([x, y]) => [x, y, z]);
    polygons.push(poly3.create(upward ? vertices : vertices.reverse()));
  }
}

/** 每个高度带只生成外壁和孔壁。交界处只封住材料发生变化的区域。 */
export function buildLayerMesh(
  bodies: readonly CadLayer[],
  cuts: readonly CadLayer[],
  checkMaterial?: (bottom: number, top: number, paths: Paths64) => void,
) {
  const stock = bodies.map(prepare);
  const tools = cuts.map(prepare);
  const heights = [...new Set([...stock, ...tools].flatMap(band => [band.from, band.to]))].sort((a, b) => a - b);
  const polygons: Poly3[] = [];
  let below: Section = { bodies: [], cuts: [] };
  let volume = 0;
  for (const [index, z] of heights.entries()) {
    const active = (band: Band) => band.from <= z && z < band.to;
    const above = { bodies: stock.filter(active), cuts: tools.filter(active) };
    addCap(polygons, exposed(below, above), z, true);
    addCap(polygons, exposed(above, below), z, false);
    below = above;

    const paths = material(above.bodies, above.cuts);
    if (!paths.length) continue;
    const top = heights[index + 1];
    checkMaterial?.(z, top, paths);
    volume += areaPaths(paths) * (top - z) / (SCALE * SCALE);
    for (const [a, b] of geom2.toSides(footprintFromPaths(paths))) {
      polygons.push(poly3.create([[...a, z], [...b, z], [...b, top], [...a, top]]));
    }
  }
  if (!polygons.length) return null;
  const geometry = geom3.create(polygons);
  const actual = measurements.measureVolume(geometry);
  if (!Number.isFinite(volume) || !Number.isFinite(actual) || actual <= 0 ||
      Math.abs(actual - volume) > Math.max(0.001, volume * 1e-5)) {
    throw new Error("阶梯实体体积与分层截面不符，请检查轮廓、装配槽和孔位");
  }
  return Object.assign(geometry, { isLayerMesh: true });
}

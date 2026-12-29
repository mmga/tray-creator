import { geometries } from "@jscad/modeling";
import type { Geom2 } from "@jscad/modeling/src/geometries/types";
import { difference, FillRule, intersect, union, type Path64 } from "clipper2-ts";
import { RENDER_CONFIG } from "@/lib/config";

// 共边的交、差、并必须使用同一坐标网格，否则装配槽边沿可能留下成串的薄片。
const SCALE = RENDER_CONFIG.steppedGridScale;

export function footprintOutlines(shape: Geom2) {
  const { geom2 } = geometries;
  const sides = geom2.toSides(shape);
  if (!sides.length) return [];

  // 仅连续闭合且不共顶点的单环可以跳过 JSCAD 的字符串配对和寻边。
  let previous = sides[sides.length - 1][1];
  const seen = new Map<number, Set<number>>();
  for (const [[x, y], end] of sides) {
    const ys = seen.get(x);
    if (previous[0] !== x || previous[1] !== y || ys?.has(y)) return geom2.toOutlines(shape);
    if (ys) ys.add(y);
    else seen.set(x, new Set([y]));
    previous = end;
  }
  // 与 toOutlines 一致，首边起点排在最后。
  const ring = sides.map(([, end]) => end);
  ring[ring.length - 1] = sides[0][0];
  return [ring];
}

export function footprintPaths(shape: Geom2, scale: number = SCALE): Path64[] {
  return footprintOutlines(shape).map(ring => ring.map(([x, y]) => ({
    x: Math.round(x * scale), y: Math.round(y * scale),
  })));
}

export function footprintFromPaths(rings: Path64[], scale: number = SCALE): Geom2 {
  return geometries.geom2.create(rings.flatMap(path => path.map<[[number, number], [number, number]]>((a, i) => {
    const b = path[(i + 1) % path.length];
    return [[a.x / scale, a.y / scale], [b.x / scale, b.y / scale]];
  })));
}

export function unionGeom2Parts(parts: readonly Geom2[], scale: number = SCALE) {
  if (parts.length === 1) return parts[0];
  const paths = parts.flatMap(part => footprintPaths(part, scale));
  return footprintFromPaths(union(paths, FillRule.NonZero), scale);
}

export function intersectFootprints(a: Geom2, b: Geom2) {
  return footprintFromPaths(intersect(footprintPaths(a), footprintPaths(b), FillRule.NonZero));
}

export function subtractFootprints(a: Geom2, b: Geom2) {
  return footprintFromPaths(difference(footprintPaths(a), footprintPaths(b), FillRule.NonZero));
}

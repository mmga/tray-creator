import { geometries } from "@jscad/modeling";
import type { Geom2 } from "@jscad/modeling/src/geometries/types";
import { difference, FillRule, intersect, union, type Path64 } from "clipper2-ts";

// 共边的交、差、并必须使用同一坐标网格，否则装配槽边沿可能留下成串的薄片。
const SCALE = 100_000;

function paths(shape: Geom2): Path64[] {
  return geometries.geom2.toOutlines(shape).map(ring => ring.map(([x, y]) => ({
    x: Math.round(x * SCALE), y: Math.round(y * SCALE),
  })));
}

export function footprintFromPaths(rings: Path64[], scale = SCALE): Geom2 {
  return geometries.geom2.create(rings.flatMap(path => path.map<[[number, number], [number, number]]>((a, i) => {
    const b = path[(i + 1) % path.length];
    return [[a.x / scale, a.y / scale], [b.x / scale, b.y / scale]];
  })));
}

export function unionGeom2Parts(parts: readonly Geom2[]) {
  return parts.length === 1 ? parts[0] : footprintFromPaths(union(parts.flatMap(paths), FillRule.NonZero));
}

export function intersectFootprints(a: Geom2, b: Geom2) {
  return footprintFromPaths(intersect(paths(a), paths(b), FillRule.NonZero));
}

export function subtractFootprints(a: Geom2, b: Geom2) {
  return footprintFromPaths(difference(paths(a), paths(b), FillRule.NonZero));
}

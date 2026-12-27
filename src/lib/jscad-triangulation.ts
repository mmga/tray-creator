import { geom3 } from "@jscad/modeling/src/geometries";
import type { Geom3, Poly3 } from "@jscad/modeling/src/geometries/types";
import snapPolygons from "@jscad/modeling/src/operations/modifiers/snapPolygons";
import insertTjunctions from "@jscad/modeling/src/operations/modifiers/insertTjunctions";
import triangulatePolygons from "@jscad/modeling/src/operations/modifiers/triangulatePolygons";
import { findInserts, openEdges, type Vertex } from "./mesh-junctions";

const JUNCTION_TOLERANCE = 1e-5;

/** 沿相邻开边寻找已有顶点，避免 JSCAD 在每次补边时重新展开整个待处理列表。 */
function splitJunctions(polygons: Poly3[]): Poly3[] {
  const open = openEdges(polygons.map(polygon => polygon.vertices));
  if (!open) return insertTjunctions(polygons);
  if (!open.length) return polygons;
  const { inserts } = findInserts(open, JUNCTION_TOLERANCE);
  if (!inserts.size) return polygons;

  let index = 0;
  return polygons.map(polygon => {
    const { vertices } = polygon;
    let split: Vertex[] | undefined;
    for (let i = 0; i < vertices.length; i++, index++) {
      split?.push(vertices[i]);
      const points = inserts.get(index);
      if (!points) continue;
      split ??= vertices.slice(0, i + 1);
      split.push(...points);
    }
    return split ? { vertices: split, color: polygon.color } : polygon;
  });
}

/** 先按接缝精度消除布尔运算的浮点尾差，三角化新增的中心点也沿用这份精度。 */
export function triangulateJscad(geometry: Geom3, step = JUNCTION_TOLERANCE) {
  const polygons = snapPolygons(step, geom3.toPolygons(geometry));
  return triangulatePolygons(step, splitJunctions(polygons));
}

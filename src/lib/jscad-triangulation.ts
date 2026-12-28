import { geom3 } from "@jscad/modeling/src/geometries";
import type { Geom3, Poly3 } from "@jscad/modeling/src/geometries/types";
import snapPolygons from "@jscad/modeling/src/operations/modifiers/snapPolygons";
import insertTjunctions from "@jscad/modeling/src/operations/modifiers/insertTjunctions";
import triangulatePolygons from "@jscad/modeling/src/operations/modifiers/triangulatePolygons";
import { findInserts, openEdges, type Vertex } from "./mesh-junctions";
import { RENDER_CONFIG } from "./config";

const JUNCTION_TOLERANCE = 1e-5;

/** 分层网格已有共用交点，预览和 STL 都沿用构造步长。 */
export function layerMeshStep(geometry: Geom3) {
  return "isLayerMesh" in geometry && geometry.isLayerMesh === true
    ? 1 / RENDER_CONFIG.steppedGridScale
    : undefined;
}

/** 沿相邻开边寻找已有顶点，避免 JSCAD 在每次补边时重新展开整个待处理列表。 */
function splitJunctions(polygons: Poly3[], tolerance: number): Poly3[] {
  const open = openEdges(polygons.map(polygon => polygon.vertices));
  if (!open) return insertTjunctions(polygons);
  if (!open.length) return polygons;
  const { inserts } = findInserts(open, tolerance);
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
    // JSCAD 固定连接四边形的第 0、2 点。让补点连向对角，避免同一边的三点形成反向薄片。
    if (split?.length === 4 && vertices.length === 3 && vertices.includes(split[2])) {
      split = [split[1], split[2], split[3], split[0]];
    }
    return split ? { vertices: split, color: polygon.color } : polygon;
  });
}

/** 先按接缝精度消除布尔运算的浮点尾差，三角化新增的中心点也沿用这份精度。 */
export function triangulateJscad(geometry: Geom3, step = layerMeshStep(geometry) ?? JUNCTION_TOLERANCE) {
  const polygons = snapPolygons(step, geom3.toPolygons(geometry));
  // 分层交点取整的误差不超过一格，先拆分接缝再三角化，预览和导出使用同一份面。
  return triangulatePolygons(step, splitJunctions(polygons, layerMeshStep(geometry) ?? JUNCTION_TOLERANCE));
}

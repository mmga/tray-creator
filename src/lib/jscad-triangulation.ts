import { geom3 } from "@jscad/modeling/src/geometries";
import type { Geom3 } from "@jscad/modeling/src/geometries/types";
import snapPolygons from "@jscad/modeling/src/operations/modifiers/snapPolygons";
import insertTjunctions from "@jscad/modeling/src/operations/modifiers/insertTjunctions";
import triangulatePolygons from "@jscad/modeling/src/operations/modifiers/triangulatePolygons";

/** 先按接缝精度消除布尔运算的浮点尾差，三角化新增的中心点也沿用这份精度。 */
export function triangulateJscad(geometry: Geom3, step = 1e-5) {
  const polygons = snapPolygons(step, geom3.toPolygons(geometry));
  return triangulatePolygons(step, insertTjunctions(polygons));
}

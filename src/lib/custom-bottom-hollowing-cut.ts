import { booleans, extrusions, geometries, primitives, transforms } from "@jscad/modeling";
import type { Geom2, Geom3 } from "@jscad/modeling/src/geometries/types";
import { RENDER_CONFIG } from "@/lib/config";
import {
  HOLLOWING_CUT_OVERSHOOT,
  convexSignedDistance,
  polygonSignedArea,
  type CustomBottomHollowingLayout,
  type HollowingMagnetHole,
  type HollowingPoint,
  type HollowingSlotGeometry,
} from "@/lib/custom-bottom-hollowing";

const { geom2 } = geometries;
const { subtract, union } = booleans;
const { extrudeLinear } = extrusions;
const { translate } = transforms;
const { cylinder } = primitives;

/**
 * 底部镂空的二维切削轮廓：与 JSCAD（预览/STL）和 OpenCascade（STEP）共享同一份
 * 模型坐标多边形，避免两个后端各自近似。
 */
export interface HollowingRegion {
  /** 模型坐标外环 */
  outer: HollowingPoint[];
  /** 模型坐标内环（孔洞） */
  holes: HollowingPoint[][];
}

const DEG_TO_RAD = Math.PI / 180;

function polygonToGeom2(points: readonly HollowingPoint[]): Geom2 {
  return geom2.fromPoints(points.map((point): [number, number] => [point.x, point.y]));
}

function transformPolygon(
  slot: HollowingSlotGeometry,
  points: readonly HollowingPoint[],
): HollowingPoint[] {
  const radians = slot.rotation * DEG_TO_RAD;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return points.map((point) => ({
    x: slot.centerX + point.x * cos - point.y * sin,
    y: slot.centerY + point.x * sin + point.y * cos,
  }));
}

function circlePoints(
  center: HollowingPoint,
  radius: number,
  segments = RENDER_CONFIG.cylinderSegments,
): HollowingPoint[] {
  return Array.from({ length: segments }, (_, index) => {
    const angle = (index / segments) * Math.PI * 2;
    return {
      x: center.x + radius * Math.cos(angle),
      y: center.y + radius * Math.sin(angle),
    };
  });
}

function unionGeom2(shapes: Geom2[]): Geom2 | null {
  if (shapes.length === 0) return null;
  return shapes.length === 1 ? shapes[0] : union(shapes[0], ...shapes.slice(1));
}

function outlinesOf(shape: Geom2): HollowingPoint[][] {
  return geom2.toOutlines(shape)
    .map((ring) => ring.map(([x, y]): HollowingPoint => ({ x, y })))
    .filter((ring) => ring.length >= 3 && Math.abs(polygonSignedArea(ring)) > 1e-4);
}

interface SlotShapes {
  /** 磁铁座与外壁可融合的承托圈：轮廓减去等距内缩区域 */
  rim: Geom2;
  seats: Geom2[];
  ribs: Geom2[];
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
}

function buildSlotShapes(slot: HollowingSlotGeometry): SlotShapes {
  const outline = transformPolygon(slot, slot.outline);
  const outline2d = polygonToGeom2(outline);
  const seats = slot.seats.map((seat) => {
    const center = transformPolygon(slot, [{ x: seat.x, y: seat.y }])[0];
    return polygonToGeom2(circlePoints(center, seat.radius));
  });
  const ribs = slot.ribs.map((rib) => polygonToGeom2(transformPolygon(slot, rib)));
  const inset = slot.inset
    ? polygonToGeom2(transformPolygon(slot, slot.inset))
    : null;
  return {
    rim: inset ? subtract(outline2d, inset) : outline2d,
    seats,
    ribs,
    bounds: {
      minX: Math.min(...outline.map((point) => point.x)),
      maxX: Math.max(...outline.map((point) => point.x)),
      minY: Math.min(...outline.map((point) => point.y)),
      maxY: Math.max(...outline.map((point) => point.y)),
    },
  };
}

function boundsOverlap(
  left: SlotShapes["bounds"],
  right: SlotShapes["bounds"],
): boolean {
  return left.minX < right.maxX && right.minX < left.maxX &&
    left.minY < right.maxY && right.minY < left.maxY;
}

/**
 * 生成最终镂空区域：各槽镂空轮廓的并集；仅在槽位轮廓实际重叠时才再减去
 * 所有槽位的保留结构，避免相邻切体切坏另一槽的筋或磁铁座。
 * 该保护不会让原本非法的槽位重叠布局变合法，现有布局校验仍执行。
 */
export function buildHollowingRegions(
  layout: CustomBottomHollowingLayout,
): HollowingRegion[] {
  const shapesBySlot = layout.slots.map(buildSlotShapes);
  const hollows: Geom2[] = [];
  layout.slots.forEach((slot, index) => {
    const shapes = shapesBySlot[index];
    const inset = slot.inset ? polygonToGeom2(transformPolygon(slot, slot.inset)) : null;
    if (!inset) return;
    const hollow = subtract(inset, ...shapes.seats, ...shapes.ribs);
    if (geom2.toOutlines(hollow).length > 0) hollows.push(hollow);
  });
  if (hollows.length === 0) return [];

  let combined = unionGeom2(hollows);
  if (!combined) return [];
  const hasSlotOverlap = shapesBySlot.some((left, leftIndex) =>
    shapesBySlot.some((right, rightIndex) =>
      rightIndex > leftIndex && boundsOverlap(left.bounds, right.bounds)));
  if (hasSlotOverlap) {
    const protectedUnion = unionGeom2(shapesBySlot.flatMap((shapes) => [
      shapes.rim,
      ...shapes.seats,
      ...shapes.ribs,
    ]));
    if (protectedUnion) combined = subtract(combined, protectedUnion);
  }
  const rings = outlinesOf(combined);
  const outers = rings.filter((ring) => polygonSignedArea(ring) > 0);
  const holes = rings.filter((ring) => polygonSignedArea(ring) < 0);
  return outers.map((outer) => ({
    outer,
    holes: holes.filter((hole) => convexSignedDistance(hole[0], outer) > 0),
  }));
}

/** 贯通镂空切体：覆盖底板高度并上下略超出，避免共面残膜。 */
export function realizeHollowingCutters(
  regions: readonly HollowingRegion[],
  baseThickness: number,
): Geom3[] {
  return regions.map((region) => {
    let shape = polygonToGeom2(region.outer);
    if (region.holes.length > 0) {
      shape = subtract(shape, ...region.holes.map(polygonToGeom2));
    }
    return translate(
      [0, 0, -HOLLOWING_CUT_OVERSHOOT],
      extrudeLinear(
        { height: baseThickness + HOLLOWING_CUT_OVERSHOOT * 2 },
        shape,
      ),
    );
  });
}

/** 磁铁盲孔切体：从凹槽面向下，只向上增加切削余量。 */
export function realizeMagnetHoleCutters(
  holes: readonly HollowingMagnetHole[],
): Geom3[] {
  return holes.map((hole) => {
    const height = hole.top - hole.bottom + HOLLOWING_CUT_OVERSHOOT * 2;
    // cylinder 以自身中心为原点，先下移半个高度再放到孔底。
    return translate(
      [hole.x, hole.y, hole.bottom - HOLLOWING_CUT_OVERSHOOT + height / 2],
      cylinder({
        radius: hole.radius,
        height,
        segments: RENDER_CONFIG.cylinderSegments,
      }),
    );
  });
}
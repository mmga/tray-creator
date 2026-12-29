/**
 * Contoured Footprint Construction（共用贴合轮廓构造）
 *
 * 从 Mode Adapter 提供的计划批量派生权威托盘编辑坐标 Geom2，并集中提供二维预览、
 * 三维构造、尺寸、Contour Body Count、底孔校验和诊断所需的所有派生结果。
 */
import {
  geometries,
  measurements,
  primitives,
  transforms,
} from "@jscad/modeling";
import type { Geom2 } from "@jscad/modeling/src/geometries/types";
import { RENDER_CONFIG } from "@/lib/config";
import { SPLIT_EPSILON, splitPathsIntersect, type SplitPoint } from "@/lib/manual-split-geometry";
import { footprintOutlines, intersectFootprints, unionGeom2Parts } from "@/lib/footprint-boolean";
import { createPolygonalFootprint } from "@/lib/polygonal-footprint";
import { createTangentFootprint } from "@/lib/tangent-footprint";
import {
  generateOutlineGeom2,
  type OutlineCircle,
} from "@/lib/outline-geometry";
import { closeProfileContour } from "@/lib/profile-contour-closing";
import { circleFitsMaterialEdges, ringEdges, sampleSlotProfilePoints } from "@/lib/slot-profile-geometry";
import {
  clusterConnectivityCircles,
  getConnectivityRadius,
  getEffectiveBridgeGap,
  type ConnectivityCircle,
} from "@/lib/stepped-connectivity";
import type { FreeSlot, PolygonalCornerStyle } from "@/types/custom-tray";

const { geom2 } = geometries;
const { measureArea, measureBoundingBox } = measurements;
const { circle } = primitives;
const { rotateZ, translate } = transforms;
const DEG_TO_RAD = Math.PI / 180;
const CONTOURED_PROFILE_SEGMENTS = RENDER_CONFIG.contouredProfileSegments;

export interface ContouredFootprintSlot {
  id: string;
  cx: number;
  cy: number;
  rotation: number;
  shape: FreeSlot["shape"];
  profile: {
    width: number;
    height: number;
    outerOffset: number;
    profileExponent?: number;
  };
}

export interface ContouredFootprintRequest {
  key: string;
  constructionStyle?: "contoured" | "polygonal";
  cornerRadius?: number;
  polygonCornerStyle?: PolygonalCornerStyle;
  slots: readonly ContouredFootprintSlot[];
  slotSpacing: number;
  boundarySpacing: number;
  smoothingRadius: number;
  disconnectDistance: number;
}

export interface ContouredFootprintPlan {
  requests: readonly ContouredFootprintRequest[];
}

export interface ContouredFootprintPoint {
  x: number;
  y: number;
}

export interface ContouredFootprintBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface ContouredFootprintDiagnostic {
  code: "smoothing-fallback" | "touching-bodies";
  requestKey: string;
  slotIds: readonly string[];
  message: string;
}

export interface ContouredFootprintBody {
  readonly geometry: Geom2;
  readonly outlines: readonly (readonly ContouredFootprintPoint[])[];
  readonly outerOutline: readonly ContouredFootprintPoint[];
  readonly bounds: ContouredFootprintBounds;
  readonly area: number;
  readonly slotIds: readonly string[];
}

export interface ConstructedContouredFootprint {
  readonly key: string;
  readonly bodies: readonly ContouredFootprintBody[];
  readonly bodyCount: number;
  /** 手调方式取圆角前有效边数；相切方式计真实直边，不计曲线采样边。 */
  readonly polygonSideCount?: number;
  /** 每个有效折角的显示位置；圆角处取圆弧中点，不包含圆弧采样点。 */
  readonly polygonCornerMarkers?: readonly ContouredFootprintPoint[];
  readonly bounds: ContouredFootprintBounds | null;
  readonly area: number;
  readonly diagnostics: readonly ContouredFootprintDiagnostic[];
  containsExpandedCircle: (x: number, y: number, radius: number) => boolean;
}

export interface ContouredFootprintConstructionResult {
  readonly footprints: readonly ConstructedContouredFootprint[];
  readonly diagnostics: readonly ContouredFootprintDiagnostic[];
}

export type ContouredFootprintConstructionErrorCode =
  | "invalid-plan"
  | "duplicate-request-key"
  | "invalid-slot-geometry-snapshot"
  | "invalid-contour-parameters"
  | "cluster-construction-failed";

export interface ContouredFootprintConstructionError {
  code: ContouredFootprintConstructionErrorCode;
  message: string;
  requestKey?: string;
  slotIds?: readonly string[];
  cause?: unknown;
}

export type ContouredFootprintConstructionOutcome =
  | { ok: true; value: ContouredFootprintConstructionResult }
  | { ok: false; error: ContouredFootprintConstructionError };

interface ClusterConstruction {
  geometry: Geom2;
  usedSmoothingFallback: boolean;
}

function createOffsetProfileShape(
  slot: ContouredFootprintSlot,
  offset: number,
): Geom2 {
  const points = sampleSlotProfilePoints(
    slot.profile.width,
    slot.profile.height,
    slot.shape,
    offset,
    CONTOURED_PROFILE_SEGMENTS,
    slot.profile.profileExponent,
  ).map((point): [number, number] => [point.x, point.y]);
  return geom2.fromPoints(points);
}

function buildProfileClusterFootprint(
  cluster: readonly ConnectivityCircle[],
  slotsById: ReadonlyMap<string, ContouredFootprintSlot>,
  boundarySpacing: number,
  smoothingRadius: number,
): ClusterConstruction | null {
  const clampedSmoothing = Math.max(0, smoothingRadius);
  const buildParts = (extraOffset: number) => cluster
    .map((connectivity) => slotsById.get(connectivity.id))
    .filter((item): item is ContouredFootprintSlot => Boolean(item))
    .map((item) => {
      const profile = createOffsetProfileShape(
        item,
        item.profile.outerOffset + boundarySpacing + extraOffset,
      );
      return translate(
        [item.cx, item.cy],
        rotateZ(item.rotation * DEG_TO_RAD, profile),
      ) as Geom2;
    });

  if (cluster.length === 1) {
    const geometry = buildParts(0)[0];
    return geometry ? { geometry, usedSmoothingFallback: false } : null;
  }

  if (clampedSmoothing > 0) {
    const slots = cluster.map(({ id }) => slotsById.get(id)!);
    const geometry = closeProfileContour(slots, boundarySpacing, clampedSmoothing);
    if (!geometry) throw new Error("弧形贴合轮廓存在折返或无法保留槽边距");
    return { geometry, usedSmoothingFallback: false };
  }
  const parts = buildParts(0);
  if (!parts.length) return null;
  return { geometry: unionGeom2Parts(parts), usedSmoothingFallback: false };
}

function buildCircularClusterFootprint(
  cluster: readonly ConnectivityCircle[],
  slotsById: ReadonlyMap<string, ContouredFootprintSlot>,
  boundarySpacing: number,
  smoothingRadius: number,
): ClusterConstruction | null {
  const outlineCircles = cluster
    .map((item) => {
      const slot = slotsById.get(item.id);
      return slot
        ? {
            cx: item.cx,
            cy: item.cy,
            rOuter: Math.max(slot.profile.width, slot.profile.height) / 2 +
              slot.profile.outerOffset + boundarySpacing,
          }
        : null;
    })
    .filter((item): item is OutlineCircle => item !== null);
  if (outlineCircles.length !== cluster.length) return null;

  if (cluster.length === 1) {
    const item = outlineCircles[0];
    return {
      geometry: translate(
        [item.cx, item.cy],
        circle({
          radius: item.rOuter,
          segments: CONTOURED_PROFILE_SEGMENTS,
        }),
      ) as Geom2,
      usedSmoothingFallback: false,
    };
  }

  const outline = generateOutlineGeom2(
    outlineCircles,
    smoothingRadius,
    RENDER_CONFIG.cylinderSegments,
  );
  if (outline) {
    return { geometry: outline, usedSmoothingFallback: false };
  }

  const parts = outlineCircles.map((item) =>
    translate(
      [item.cx, item.cy],
      circle({
        radius: item.rOuter,
        segments: CONTOURED_PROFILE_SEGMENTS,
      }),
    ) as Geom2,
  );
  if (parts.length === 0) return null;
  return {
    geometry: unionGeom2Parts(parts),
    usedSmoothingFallback: smoothingRadius > 0,
  };
}

function constructCluster(
  cluster: readonly ConnectivityCircle[],
  slotsById: ReadonlyMap<string, ContouredFootprintSlot>,
  boundarySpacing: number,
  smoothingRadius: number,
): ClusterConstruction | null {
  const containsEllipse = cluster.some(
    (item) => slotsById.get(item.id)?.shape === "ellipse",
  );
  return containsEllipse
    ? buildProfileClusterFootprint(
        cluster,
        slotsById,
        boundarySpacing,
        smoothingRadius,
      )
    : buildCircularClusterFootprint(
        cluster,
        slotsById,
        boundarySpacing,
        smoothingRadius,
      );
}

function boundsFromGeometry(geometry: Geom2): ContouredFootprintBounds {
  const [min, max] = measureBoundingBox(geometry);
  return { minX: min[0], maxX: max[0], minY: min[1], maxY: max[1] };
}

function touchingBodies(bodies: readonly ContouredFootprintBody[]) {
  const closed = (ring: readonly ContouredFootprintPoint[]) =>
    [...ring, ring[0]].map<SplitPoint>(({ x, y }) => [x, y]);
  for (let i = 0; i < bodies.length; i++) {
    const a = bodies[i].bounds;
    for (let j = i + 1; j < bodies.length; j++) {
      const b = bodies[j].bounds;
      if (a.minX > b.maxX + SPLIT_EPSILON || b.minX > a.maxX + SPLIT_EPSILON ||
          a.minY > b.maxY + SPLIT_EPSILON || b.minY > a.maxY + SPLIT_EPSILON) continue;
      if (bodies[i].outlines.some(left => bodies[j].outlines.some(right =>
        splitPathsIntersect(closed(left), closed(right))))) {
        return [...bodies[i].slotIds, ...bodies[j].slotIds];
      }
    }
  }
}

function unionBounds(
  bodies: readonly ContouredFootprintBody[],
): ContouredFootprintBounds | null {
  if (bodies.length === 0) return null;
  return {
    minX: Math.min(...bodies.map((body) => body.bounds.minX)),
    maxX: Math.max(...bodies.map((body) => body.bounds.maxX)),
    minY: Math.min(...bodies.map((body) => body.bounds.minY)),
    maxY: Math.max(...bodies.map((body) => body.bounds.maxY)),
  };
}

function pointInRing(
  x: number,
  y: number,
  ring: readonly ContouredFootprintPoint[],
): boolean {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const currentPoint = ring[index];
    const previousPoint = ring[previous];
    const crosses = (currentPoint.y > y) !== (previousPoint.y > y) &&
      x < ((previousPoint.x - currentPoint.x) * (y - currentPoint.y)) /
        (previousPoint.y - currentPoint.y) + currentPoint.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

function ringArea(ring: readonly ContouredFootprintPoint[]) {
  let area = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const next = ring[(index + 1) % ring.length];
    area += ring[index].x * next.y - next.x * ring[index].y;
  }
  return area / 2;
}

function createCircleContainmentCheck(bodies: readonly ContouredFootprintBody[]) {
  // 只在校验孔位时展开边。逐段检查外缘和内环，避免漏掉采样角之间的薄壁。
  let edges: ReturnType<typeof ringEdges>[] | undefined;
  return (x: number, y: number, radius: number) => {
    edges ??= bodies.map(body => body.outlines.flatMap(ringEdges));
    return edges.some(body => circleFitsMaterialEdges(body, x, y, radius));
  };
}

function invalidNumber(value: number) {
  return !Number.isFinite(value);
}

function validatePlan(
  plan: ContouredFootprintPlan,
): ContouredFootprintConstructionError | null {
  if (!plan || !Array.isArray(plan.requests)) {
    return { code: "invalid-plan", message: "轮廓派生计划无效" };
  }
  const requestKeys = new Set<string>();
  for (const request of plan.requests) {
    if (!request || typeof request.key !== "string" || request.key.length === 0) {
      return { code: "invalid-plan", message: "轮廓请求缺少稳定 key" };
    }
    if (requestKeys.has(request.key)) {
      return {
        code: "duplicate-request-key",
        requestKey: request.key,
        message: `轮廓请求 key 重复: ${request.key}`,
      };
    }
    requestKeys.add(request.key);
    if (request.constructionStyle !== undefined && request.constructionStyle !== "contoured"
      && request.constructionStyle !== "polygonal") {
      return { code: "invalid-plan", requestKey: request.key, message: "未知轮廓构造策略" };
    }
    if (request.polygonCornerStyle !== undefined && request.polygonCornerStyle !== "manual"
      && request.polygonCornerStyle !== "tangent") {
      return { code: "invalid-plan", requestKey: request.key, message: "未知直边转角方式" };
    }
    for (const [field, value] of [
      ["slotSpacing", request.slotSpacing],
      ["boundarySpacing", request.boundarySpacing],
      ["smoothingRadius", request.smoothingRadius],
      ["disconnectDistance", request.disconnectDistance],
      ...(request.constructionStyle === "polygonal" ? [["cornerRadius", request.cornerRadius ?? 0] as const] : []),
    ] as const) {
      if (invalidNumber(value) || value < 0) {
        return {
          code: "invalid-contour-parameters",
          requestKey: request.key,
          message: `${field} 必须是非负有限数值`,
        };
      }
    }
    if (!Array.isArray(request.slots)) {
      return {
        code: "invalid-plan",
        requestKey: request.key,
        message: "轮廓请求 slots 无效",
      };
    }
    const slotIds = new Set<string>();
    for (const slot of request.slots) {
      const invalid = !slot || typeof slot.id !== "string" || !slot.id ||
        slotIds.has(slot.id) ||
        (slot.shape !== "circle" && slot.shape !== "ellipse") ||
        [slot.cx, slot.cy, slot.rotation, slot.profile?.width,
          slot.profile?.height, slot.profile?.outerOffset]
          .some((value) => typeof value !== "number" || invalidNumber(value)) ||
        slot.profile.width <= 0 || slot.profile.height <= 0 ||
        slot.profile.outerOffset < 0 ||
        (slot.profile.profileExponent !== undefined &&
          (invalidNumber(slot.profile.profileExponent) || slot.profile.profileExponent <= 0));
      if (invalid) {
        return {
          code: "invalid-slot-geometry-snapshot",
          requestKey: request.key,
          slotIds: slot?.id ? [slot.id] : undefined,
          message: `请求 ${request.key} 包含无效 Slot Geometry Snapshot`,
        };
      }
      slotIds.add(slot.id);
    }
  }
  return null;
}

function constructRequest(
  request: ContouredFootprintRequest,
): ConstructedContouredFootprint | ContouredFootprintConstructionError {
  if (request.slots.length === 0) {
    return {
      key: request.key,
      bodies: [],
      bodyCount: 0,
      ...(request.constructionStyle === "polygonal" ? { polygonSideCount: 0, polygonCornerMarkers: [] } : {}),
      bounds: null,
      area: 0,
      diagnostics: [],
      containsExpandedCircle: () => false,
    };
  }

  const slots = [...request.slots].sort((left, right) => left.id.localeCompare(right.id));
  const slotsById = new Map(slots.map((slot) => [slot.id, slot]));
  const connectivityCircles: ConnectivityCircle[] = slots.map((slot) => ({
    id: slot.id,
    cx: slot.cx,
    cy: slot.cy,
    rOuter: getConnectivityRadius(
      slot.profile.width,
      slot.profile.height,
      request.slotSpacing,
      slot.profile.outerOffset * 2,
      slot.profile.outerOffset * 2,
    ),
  }));
  const isPolygonal = request.constructionStyle === "polygonal";
  let polygonal: ReturnType<typeof createPolygonalFootprint> | undefined;
  const clusters = (isPolygonal ? [connectivityCircles] : clusterConnectivityCircles(
    connectivityCircles,
    getEffectiveBridgeGap(request.smoothingRadius, request.disconnectDistance),
  )).map((cluster) => [...cluster].sort((left, right) => left.id.localeCompare(right.id)));

  const diagnostics: ContouredFootprintDiagnostic[] = [];
  const bodies: ContouredFootprintBody[] = [];
  for (const cluster of clusters) {
    const slotIds = cluster.map((item) => item.id);
    let construction: ClusterConstruction | null;
    try {
      if (isPolygonal) polygonal = request.polygonCornerStyle === "tangent"
        ? createTangentFootprint(slots, request.boundarySpacing)
        : createPolygonalFootprint(slots, request.boundarySpacing, request.cornerRadius);
      construction = polygonal ? { geometry: polygonal.geometry, usedSmoothingFallback: false } : constructCluster(
        cluster,
        slotsById,
        request.boundarySpacing,
        request.smoothingRadius,
      );
      if (construction && bodies.length) {
        // 独立边距可能让不同槽群的底板相交，先消除内部重叠，再交给各导出格式。
        const shape = construction.geometry;
        const box = boundsFromGeometry(shape);
        const overlaps = bodies.filter(({ bounds, geometry }) =>
          bounds.minX < box.maxX && box.minX < bounds.maxX &&
          bounds.minY < box.maxY && box.minY < bounds.maxY &&
          geom2.toSides(intersectFootprints(shape, geometry)).length > 0);
        if (overlaps.length) {
          construction.geometry = unionGeom2Parts([shape, ...overlaps.map(body => body.geometry)]);
          for (const body of overlaps) {
            slotIds.push(...body.slotIds);
            bodies.splice(bodies.indexOf(body), 1);
          }
          slotIds.sort((a, b) => a.localeCompare(b));
        }
      }
    } catch (cause) {
      return {
        code: "cluster-construction-failed",
        requestKey: request.key,
        slotIds,
        cause,
        message: `槽群 ${slotIds.join(", ")} 的轮廓构造失败${cause instanceof Error ? `：${cause.message}` : ""}`,
      };
    }
    if (!construction) {
      return {
        code: "cluster-construction-failed",
        requestKey: request.key,
        slotIds,
        message: `槽群 ${slotIds.join(", ")} 未生成有效轮廓`,
      };
    }
    const outlines = footprintOutlines(construction.geometry).map((ring) =>
      ring.map(([x, y]) => ({ x, y })),
    );
    if (outlines.length === 0 || outlines.some((ring) => ring.length < 3)) {
      return {
        code: "cluster-construction-failed",
        requestKey: request.key,
        slotIds,
        message: `槽群 ${slotIds.join(", ")} 生成了退化轮廓`,
      };
    }
    const outerRings = outlines.filter(ring => ringArea(ring) > 0)
      .sort((a, b) => ringArea(a) - ringArea(b));
    const components = outerRings.length > 1
      ? outerRings.map(outer => [outer, ...outlines.filter(ring => {
        if (ringArea(ring) >= 0) return false;
        const { x, y } = ring[0];
        return outerRings.find(candidate => pointInRing(x, y, candidate)) === outer;
      })])
      : [outlines];
    for (const rings of components) {
      const geometry = components.length === 1 ? construction.geometry :
        geom2.create(rings.flatMap(ring => ring.map<[[number, number], [number, number]]>(({ x, y }, i) => {
          const next = ring[(i + 1) % ring.length];
          return [[x, y], [next.x, next.y]];
        })));
      bodies.push({
        geometry,
        outlines: rings,
        outerOutline: rings.reduce((largest, ring) =>
          Math.abs(ringArea(ring)) > Math.abs(ringArea(largest)) ? ring : largest, rings[0]),
        bounds: boundsFromGeometry(geometry),
        area: Math.abs(measureArea(geometry)),
        slotIds: components.length === 1 ? slotIds : slotIds.filter(id => {
          const { cx, cy } = slotsById.get(id)!;
          return rings.filter(ring => pointInRing(cx, cy, ring)).length % 2 === 1;
        }),
      });
    }
    if (construction.usedSmoothingFallback) {
      diagnostics.push({
        code: "smoothing-fallback",
        requestKey: request.key,
        slotIds,
        message: "平滑轮廓构造失败，已退回未平滑轮廓",
      });
    }
  }

  bodies.sort((left, right) => (left.slotIds[0] ?? "").localeCompare(right.slotIds[0] ?? ""));
  // 仅在平滑、合并后仍分属两块的轮廓间检查，共点挤出会造成多面共边。
  const touching = touchingBodies(bodies);
  if (touching) diagnostics.push({
    code: "touching-bodies",
    requestKey: request.key,
    slotIds: touching,
    message: "底板外缘相接，STL 可能无法闭合。请拉开槽位或调整边距。",
  });
  const bounds = unionBounds(bodies);
  return {
    key: request.key,
    bodies,
    bodyCount: bodies.length,
    ...(polygonal ? { polygonSideCount: polygonal.sideCount, polygonCornerMarkers: polygonal.cornerMarkers } : {}),
    bounds,
    area: bodies.reduce((sum, body) => sum + body.area, 0),
    diagnostics,
    containsExpandedCircle: polygonal?.containsExpandedCircle ?? createCircleContainmentCheck(bodies),
  };
}

export function constructContouredFootprints(
  plan: ContouredFootprintPlan,
): ContouredFootprintConstructionOutcome {
  const validationError = validatePlan(plan);
  if (validationError) return { ok: false, error: validationError };

  const footprints: ConstructedContouredFootprint[] = [];
  for (const request of plan.requests) {
    const constructed = constructRequest(request);
    if ("code" in constructed) {
      return { ok: false, error: constructed };
    }
    footprints.push(constructed);
  }
  return {
    ok: true,
    value: {
      footprints,
      diagnostics: footprints.flatMap((footprint) => footprint.diagnostics),
    },
  };
}

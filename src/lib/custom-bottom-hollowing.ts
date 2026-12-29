import type {
  CustomBottomHollowingParams,
  CustomLayoutParams,
  CustomMagnetPlacement,
  FreeSlot,
} from "@/types/custom-tray";
import {
  CUSTOM_BOTTOM_HOLLOWING_DEFAULTS,
  createDefaultBottomHollowingParams,
} from "@/lib/custom-config";
import { MAGNET_POST_HOLE_BOTTOM_WALL } from "@/lib/base-hole-config";
import { RENDER_CONFIG } from "@/lib/config";
import type { IdFactory } from "@/lib/model-ports";
import { getFreeSlotProfileGeometry } from "@/lib/slot-definitions";
import { sampleSlotProfilePoints } from "@/lib/slot-profile-geometry";
import { getMagnetPatternForTarget, resolveMagnetPatternHoles, validateMagnetHoleLayout } from "@/lib/magnet-post-hole-layout";

/**
 * 自定义托盘底部镂空：参数编排、单槽二维结构与校验。
 *
 * 本模块不引用 JSCAD / OpenCascade，供参数归一化、二维界面与两个建模后端共用；
 * 镂空区域的二维布尔合并见 `custom-bottom-hollowing-cut.ts`。
 *
 * 二维约定：槽位局部坐标的原点在槽位中心、未旋转；模型坐标 = 槽位中心（模型坐标）
 * 加上绕 Z 轴逆时针旋转后的局部坐标。
 */

/** 轮廓采样段数，与凹槽实际建模保持一致。 */
export const HOLLOWING_PROFILE_SEGMENTS = RENDER_CONFIG.cylinderSegments;
export const HOLLOWING_CUT_OVERSHOOT = 0.02;
export const HOLLOWING_EPSILON = 1e-6;

export interface HollowingPoint {
  x: number;
  y: number;
}

export interface HollowingSeat {
  magnetId: string;
  x: number;
  y: number;
  radius: number;
  holeRadius?: number;
  holeDepth?: number;
}

export interface HollowingMagnetHole {
  slotId: string;
  magnetId: string;
  /** 模型坐标 */
  x: number;
  y: number;
  radius: number;
  /** 盲孔底部高度 (mm) */
  bottom: number;
  /** 盲孔顶部高度 (mm) */
  top: number;
}

export interface HollowingSlotGeometry {
  slotId: string;
  index: number;
  /** 槽位中心，模型坐标 */
  centerX: number;
  centerY: number;
  /** 旋转角度（度） */
  rotation: number;
  /** 实际成品槽轮廓，局部坐标，逆时针 */
  outline: HollowingPoint[];
  /** 承托圈内边界：outline 的等距内缩；内缩区域消失时为 null */
  inset: HollowingPoint[] | null;
  /** 每个磁铁（或无磁铁时的中心十字筋）的横纵筋，局部坐标 */
  ribs: HollowingPoint[][];
  /** 磁铁座，局部坐标 */
  seats: HollowingSeat[];
}

export type HollowingErrorCode =
  | "invalid-params"
  | "bottom-wall"
  | "slot-outside-bottom-outline"
  | "magnet-seat-outside-slot"
  | "hole-intrudes-rim"
  | "hole-spacing"
  | "support-disconnected";

export interface HollowingViolation {
  code: HollowingErrorCode;
  message: string;
  slotIds: string[];
  magnetIds?: string[];
  /** bottom-wall 错误时建议显式设置的底板厚度 */
  suggestedBaseThickness?: number;
}

export interface CustomBottomHollowingLayout {
  enabled: boolean;
  config: CustomBottomHollowingParams;
  baseThickness: number;
  magnetDepth: number;
  slots: HollowingSlotGeometry[];
  holes: HollowingMagnetHole[];
  magnetCount: number;
  /** 是否存在可实际生成的镂空开口 */
  hasOpenableArea: boolean;
  violations: HollowingViolation[];
  notices: string[];
  blocked: boolean;
}

const DEG_TO_RAD = Math.PI / 180;

/** 只读取已持久化的配置；缺失时返回默认关闭。 */
export function getBottomHollowingConfig(
  params: Pick<CustomLayoutParams, "bottomHollowing">,
): CustomBottomHollowingParams {
  return params.bottomHollowing ?? CUSTOM_BOTTOM_HOLLOWING_DEFAULTS;
}

export function isBottomHollowingEnabled(
  params: Pick<CustomLayoutParams, "bottomHollowing">,
): boolean {
  return getBottomHollowingConfig(params).enabled === true;
}

/** 缺键返回合成中心孔；存在键（包括空数组）按用户数据返回。 */
export function resolveSlotMagnetPlacements(
  config: CustomBottomHollowingParams,
  slotId: string,
): CustomMagnetPlacement[] {
  if (hasExplicitMagnetPlacements(config, slotId)) return config.magnetsBySlotId[slotId];
  return [{ id: `pending-center:${slotId}`, offsetX: 0, offsetY: 0 }];
}

export function hasExplicitMagnetPlacements(
  config: CustomBottomHollowingParams,
  slotId: string,
): boolean {
  return Object.hasOwn(config.magnetsBySlotId, slotId) &&
    Array.isArray(config.magnetsBySlotId[slotId]);
}

export function cloneBottomHollowingConfig(
  config: CustomBottomHollowingParams,
): CustomBottomHollowingParams {
  // 槽位 ID 来自参数文件，任何字符串都要能直接写成自有键。
  const magnetsBySlotId: Record<string, CustomMagnetPlacement[]> = Object.create(null);
  for (const [slotId, placements] of Object.entries(config.magnetsBySlotId)) {
    magnetsBySlotId[slotId] = placements.map((placement) => ({ ...placement }));
  }
  return { ...config, magnetsBySlotId };
}

export function withBottomHollowing(
  params: CustomLayoutParams,
  config: CustomBottomHollowingParams,
): CustomLayoutParams {
  return { ...params, bottomHollowing: config };
}

// ── 二维多边形工具（槽位轮廓均为凸形） ──────────────────────────

export function polygonSignedArea(points: readonly HollowingPoint[]): number {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    area += current.x * next.y - next.x * current.y;
  }
  return area / 2;
}

function toCounterClockwise(
  points: readonly HollowingPoint[],
): HollowingPoint[] {
  return polygonSignedArea(points) < 0 ? [...points].reverse() : [...points];
}

/** 点到凸多边形边界的最近有向距离；点在内部时为正。 */
export function convexSignedDistance(
  point: HollowingPoint,
  polygon: readonly HollowingPoint[],
): number {
  let minimum = Infinity;
  for (let index = 0; index < polygon.length; index += 1) {
    const from = polygon[index];
    const to = polygon[(index + 1) % polygon.length];
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    if (length < HOLLOWING_EPSILON) continue;
    const distance = ((-dy * (point.x - from.x)) + dx * (point.y - from.y)) / length;
    minimum = Math.min(minimum, distance);
  }
  return minimum;
}

export function convexContains(
  polygon: readonly HollowingPoint[],
  point: HollowingPoint,
  tolerance = HOLLOWING_EPSILON,
): boolean {
  return convexSignedDistance(point, polygon) >= -tolerance;
}

function clipConvexByHalfPlane(
  points: readonly HollowingPoint[],
  normalX: number,
  normalY: number,
  minimum: number,
): HollowingPoint[] {
  const result: HollowingPoint[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    const currentOffset = normalX * current.x + normalY * current.y - minimum;
    const nextOffset = normalX * next.x + normalY * next.y - minimum;
    if (currentOffset >= -HOLLOWING_EPSILON) result.push(current);
    if (
      (currentOffset > HOLLOWING_EPSILON && nextOffset < -HOLLOWING_EPSILON) ||
      (currentOffset < -HOLLOWING_EPSILON && nextOffset > HOLLOWING_EPSILON)
    ) {
      const ratio = currentOffset / (currentOffset - nextOffset);
      result.push({
        x: current.x + (next.x - current.x) * ratio,
        y: current.y + (next.y - current.y) * ratio,
      });
    }
  }
  return result;
}

/**
 * 凸多边形等距内缩（半平面偏移的交集）。
 * 圆、椭圆与超椭圆槽不再分别按长短轴缩放，统一使用真实等距内缩。
 */
export function insetConvexPolygon(
  polygon: readonly HollowingPoint[],
  distance: number,
): HollowingPoint[] | null {
  if (!(distance > 0) || polygon.length < 3) {
    return polygonSignedArea(polygon) > 0 ? toCounterClockwise(polygon) : null;
  }
  let result = toCounterClockwise(polygon);
  // 必须按原始边的半平面逐次裁剪；边本身在裁剪后会偏移，不能用于后续迭代。
  const edges = toCounterClockwise(polygon);
  for (let index = 0; index < edges.length; index += 1) {
    const from = edges[index];
    const to = edges[(index + 1) % edges.length];
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    if (length < HOLLOWING_EPSILON) continue;
    const normalX = -dy / length;
    const normalY = dx / length;
    result = clipConvexByHalfPlane(
      result,
      normalX,
      normalY,
      normalX * from.x + normalY * from.y + distance,
    );
    if (result.length < 3) return null;
  }
  if (result.length < 3 || polygonSignedArea(result) <= HOLLOWING_EPSILON) {
    return null;
  }
  return result;
}

/** 用凸裁剪多边形裁剪任意凸多边形（Sutherland–Hodgman）。 */
function clipPolygonByConvex(
  subject: readonly HollowingPoint[],
  clipPolygon: readonly HollowingPoint[],
): HollowingPoint[] {
  let result = toCounterClockwise(subject);
  for (let index = 0; index < clipPolygon.length; index += 1) {
    const from = clipPolygon[index];
    const to = clipPolygon[(index + 1) % clipPolygon.length];
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    if (length < HOLLOWING_EPSILON) continue;
    const normalX = -dy / length;
    const normalY = dx / length;
    result = clipConvexByHalfPlane(
      result,
      normalX,
      normalY,
      normalX * from.x + normalY * from.y,
    );
    if (result.length < 3) return [];
  }
  return result;
}

function rectanglePolygon(
  centerX: number,
  centerY: number,
  halfWidth: number,
  halfHeight: number,
): HollowingPoint[] {
  return [
    { x: centerX - halfWidth, y: centerY - halfHeight },
    { x: centerX + halfWidth, y: centerY - halfHeight },
    { x: centerX + halfWidth, y: centerY + halfHeight },
    { x: centerX - halfWidth, y: centerY + halfHeight },
  ];
}

export function localPointToModel(
  slot: HollowingSlotGeometry,
  point: HollowingPoint,
): HollowingPoint {
  const radians = slot.rotation * DEG_TO_RAD;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return {
    x: slot.centerX + point.x * cos - point.y * sin,
    y: slot.centerY + point.x * sin + point.y * cos,
  };
}

export function modelPointToLocal(
  slot: HollowingSlotGeometry,
  point: HollowingPoint,
): HollowingPoint {
  const radians = slot.rotation * DEG_TO_RAD;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const dx = point.x - slot.centerX;
  const dy = point.y - slot.centerY;
  return {
    x: dx * cos + dy * sin,
    y: -dx * sin + dy * cos,
  };
}

export function projectPolygonToModel(
  slot: HollowingSlotGeometry,
  polygon: readonly HollowingPoint[],
): HollowingPoint[] {
  return polygon.map((point) => localPointToModel(slot, point));
}

// ── 结构规划 ──────────────────────────────────────────────

function isPositiveFinite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function readSlotOutline(slot: FreeSlot): HollowingPoint[] | null {
  const profile = getFreeSlotProfileGeometry(slot);
  if (!isPositiveFinite(profile.width) || !isPositiveFinite(profile.height)) {
    return null;
  }
  const points = sampleSlotProfilePoints(
    profile.width,
    profile.height,
    slot.shape,
    profile.outerOffset,
    HOLLOWING_PROFILE_SEGMENTS,
    profile.profileExponent,
  );
  return points.length >= 3
    ? points.map((point) => ({ x: point.x, y: point.y }))
    : null;
}

/** 沿局部轴方向到凸轮廓边界的距离；无交点时返回 Infinity。 */
function rayDistanceToBoundary(
  origin: HollowingPoint,
  direction: HollowingPoint,
  polygon: readonly HollowingPoint[],
): number {
  let nearest = Infinity;
  for (let index = 0; index < polygon.length; index += 1) {
    const from = polygon[index];
    const to = polygon[(index + 1) % polygon.length];
    const edgeX = to.x - from.x;
    const edgeY = to.y - from.y;
    const denominator = direction.x * edgeY - direction.y * edgeX;
    if (Math.abs(denominator) < HOLLOWING_EPSILON) continue;
    const deltaX = from.x - origin.x;
    const deltaY = from.y - origin.y;
    const alongRay = (deltaX * edgeY - deltaY * edgeX) / denominator;
    const alongEdge = (deltaX * direction.y - deltaY * direction.x) / denominator;
    if (alongRay > HOLLOWING_EPSILON && alongEdge >= -HOLLOWING_EPSILON && alongEdge <= 1 + HOLLOWING_EPSILON) {
      nearest = Math.min(nearest, alongRay);
    }
  }
  return nearest;
}

function buildSlotRibs(
  outline: readonly HollowingPoint[],
  placements: readonly CustomMagnetPlacement[],
  ribWidth: number,
): HollowingPoint[][] {
  const span = outline.reduce(
    (maximum, point) => Math.max(maximum, Math.abs(point.x), Math.abs(point.y)),
    0,
  );
  const halfLength = span + 2;
  const halfWidth = ribWidth / 2;
  const centers = placements.length > 0
    ? placements.map((placement) => ({ x: placement.offsetX, y: placement.offsetY }))
    : [{ x: 0, y: 0 }];
  const ribs: HollowingPoint[][] = [];
  for (const center of centers) {
    for (const rectangle of [
      rectanglePolygon(0, center.y, halfLength, halfWidth),
      rectanglePolygon(center.x, 0, halfWidth, halfLength),
    ]) {
      const clipped = clipPolygonByConvex(rectangle, outline);
      if (clipped.length >= 3 && Math.abs(polygonSignedArea(clipped)) > 0.05) {
        ribs.push(clipped);
      }
    }
  }
  return ribs;
}

/** 两个圆盘之间是否保留统一的磁铁座侧壁厚度。 */
function holesKeepWallThickness(
  left: { x: number; y: number; radius: number },
  right: { x: number; y: number; radius: number },
  wallThickness: number,
): boolean {
  return Math.hypot(left.x - right.x, left.y - right.y) >=
    left.radius + right.radius + wallThickness - 1e-6;
}

/**
 * 判断外部磁铁孔是否在承磁层横断该磁铁的某条筋。
 * 孔在筋全宽上贯通即视为切断该方向的材料路径。
 */
function holeSeversRibArm(input: {
  origin: HollowingPoint;
  direction: HollowingPoint;
  armStart: number;
  armEnd: number;
  ribHalfWidth: number;
  hole: { x: number; y: number; radius: number };
}): boolean {
  const { origin, direction, armStart, armEnd, ribHalfWidth, hole } = input;
  const deltaX = hole.x - origin.x;
  const deltaY = hole.y - origin.y;
  const longitudinal = deltaX * direction.x + deltaY * direction.y;
  const perpendicular = Math.abs(-deltaX * direction.y + deltaY * direction.x);
  const coverageRadius = hole.radius - (perpendicular + ribHalfWidth);
  if (coverageRadius <= 0) return false;
  const halfSpan = Math.sqrt(coverageRadius * coverageRadius);
  return longitudinal + halfSpan > armStart && longitudinal - halfSpan < armEnd;
}

function buildHollowingSlotGeometry(input: {
  slot: FreeSlot;
  index: number;
  centerX: number;
  centerY: number;
  config: CustomBottomHollowingParams;
}): { geometry: HollowingSlotGeometry | null; violation: HollowingViolation | null } {
  const { slot, index, centerX, centerY, config } = input;
  const outline = readSlotOutline(slot);
  if (!outline) {
    return {
      geometry: null,
      violation: {
        code: "invalid-params",
        message: "无法构造槽位轮廓，请检查槽位尺寸",
        slotIds: [slot.id],
      },
    };
  }
  const inset = insetConvexPolygon(outline, config.rimWidth);
  const placements = config.magnetPostHoles
    ? resolveMagnetPatternHoles(getMagnetPatternForTarget(config.magnetPostHoles, slot.id))
    : resolveSlotMagnetPlacements(config, slot.id).map((hole) => ({
      ...hole, diameter: config.magnetDiameter, depth: config.magnetDepth,
    }));
  const geometry: HollowingSlotGeometry = {
    slotId: slot.id,
    index,
    centerX,
    centerY,
    rotation: slot.rotation || 0,
    outline,
    inset,
    ribs: buildSlotRibs(outline, placements, config.ribWidth),
    seats: placements.map((placement) => ({
      magnetId: placement.id,
      x: placement.offsetX,
      y: placement.offsetY,
      radius: placement.diameter / 2 + config.magnetWallThickness,
      holeRadius: placement.diameter / 2,
      holeDepth: placement.depth,
    })),
  };
  return { geometry, violation: null };
}

function estimateHollowableArea(
  geometry: HollowingSlotGeometry,
  ribWidth: number,
): boolean {
  if (!geometry.inset) return false;
  const insetArea = Math.abs(polygonSignedArea(geometry.inset));
  // 磁铁座与筋互相重叠会被重复计入，因此该值只作为"必然存在开口"的快速判据；
  // 覆盖面积不足时无需逐点采样，超过时才做小网格检查。
  let coverage = 0;
  for (const seat of geometry.seats) coverage += Math.PI * seat.radius * seat.radius;
  for (const rib of geometry.ribs) coverage += Math.abs(polygonSignedArea(rib));
  if (coverage < insetArea - HOLLOWING_EPSILON) return true;
  return gridHasOpenPoint(geometry, ribWidth);
}

function gridHasOpenPoint(
  geometry: HollowingSlotGeometry,
  ribWidth: number,
): boolean {
  const inset = geometry.inset;
  if (!inset) return false;
  const minX = Math.min(...inset.map((point) => point.x));
  const maxX = Math.max(...inset.map((point) => point.x));
  const minY = Math.min(...inset.map((point) => point.y));
  const maxY = Math.max(...inset.map((point) => point.y));
  const step = Math.max(0.5, ribWidth / 4);
  for (let x = minX + step / 2; x < maxX; x += step) {
    for (let y = minY + step / 2; y < maxY; y += step) {
      const point = { x, y };
      if (convexSignedDistance(point, inset) < 0) continue;
      if (geometry.seats.some((seat) =>
        Math.hypot(point.x - seat.x, point.y - seat.y) <= seat.radius)) continue;
      if (geometry.ribs.some((rib) => convexContains(rib, point, 0))) continue;
      return true;
    }
  }
  return false;
}

function validateSlotMagnetFits(input: {
  geometry: HollowingSlotGeometry;
  config: CustomBottomHollowingParams;
  violations: HollowingViolation[];
}): void {
  const { geometry, config, violations } = input;
  for (const seat of geometry.seats) {
    const holeRadius = seat.holeRadius ?? config.magnetDiameter / 2;
    const seatDistance = convexSignedDistance(
      { x: seat.x, y: seat.y },
      geometry.outline,
    );
    if (seatDistance < seat.radius - 1e-6) {
      violations.push({
        code: "magnet-seat-outside-slot",
        message: `磁铁座超出槽位轮廓 ${(seat.radius - seatDistance).toFixed(2)}mm`,
        slotIds: [geometry.slotId],
        magnetIds: [seat.magnetId],
      });
      continue;
    }
    if (!geometry.inset) {
      violations.push({
        code: "hole-intrudes-rim",
        message: "承托圈已占满槽内区域，磁铁孔无法避让承托圈",
        slotIds: [geometry.slotId],
        magnetIds: [seat.magnetId],
      });
      continue;
    }
    const holeDistance = convexSignedDistance(
      { x: seat.x, y: seat.y },
      geometry.inset,
    );
    if (holeDistance < holeRadius - 1e-6) {
      violations.push({
        code: "hole-intrudes-rim",
        message: `磁铁孔侵入承托圈 ${(holeRadius - holeDistance).toFixed(2)}mm`,
        slotIds: [geometry.slotId],
        magnetIds: [seat.magnetId],
      });
    }
  }
}

function validateHoleSpacing(input: {
  layoutSlots: readonly HollowingSlotGeometry[];
  config: CustomBottomHollowingParams;
  violations: HollowingViolation[];
}): void {
  const { layoutSlots, config, violations } = input;
  const holes = layoutSlots.flatMap((geometry) =>
    geometry.seats.map((seat) => {
      const center = localPointToModel(geometry, { x: seat.x, y: seat.y });
      return {
        slotId: geometry.slotId,
        magnetId: seat.magnetId,
        center,
        radius: seat.holeRadius ?? config.magnetDiameter / 2,
      };
    }),
  );
  for (let leftIndex = 0; leftIndex < holes.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < holes.length; rightIndex += 1) {
      const left = holes[leftIndex];
      const right = holes[rightIndex];
      if (
        holesKeepWallThickness(
          { ...left.center, radius: left.radius },
          { ...right.center, radius: right.radius },
          config.magnetWallThickness,
        )
      ) {
        continue;
      }
      violations.push({
        code: "hole-spacing",
        message: `相邻磁铁孔之间无法保留 ${config.magnetWallThickness}mm 隔墙`,
        slotIds: [left.slotId, right.slotId],
        magnetIds: [left.magnetId, right.magnetId],
      });
    }
  }
}

function validateMagnetSupport(input: {
  layoutSlots: readonly HollowingSlotGeometry[];
  config: CustomBottomHollowingParams;
  violations: HollowingViolation[];
}): void {
  const { layoutSlots, config, violations } = input;
  const ribHalfWidth = config.ribWidth / 2;
  // 磁铁孔在承磁层会切掉筋的上部；至少保留一条未被其它磁铁孔横断的横纵筋。
  for (const geometry of layoutSlots) {
    if (geometry.seats.length === 0 || !geometry.inset) continue;
    for (const seat of geometry.seats) {
      const seatRadius = seat.radius;
      const arms = [
        { direction: { x: 1, y: 0 } },
        { direction: { x: -1, y: 0 } },
        { direction: { x: 0, y: 1 } },
        { direction: { x: 0, y: -1 } },
      ];
      const connected = arms.some(({ direction }) => {
        const boundary = rayDistanceToBoundary(
          { x: seat.x, y: seat.y },
          direction,
          geometry.outline,
        );
        const armEnd = boundary - HOLLOWING_EPSILON;
        if (!Number.isFinite(armEnd) || armEnd <= seatRadius) return false;
        return !layoutSlots.some((other) =>
          other.seats.some((otherSeat) => {
            if (other.slotId === geometry.slotId && otherSeat.magnetId === seat.magnetId) {
              return false;
            }
            const holeCenter = modelPointToLocal(
              geometry,
              localPointToModel(other, { x: otherSeat.x, y: otherSeat.y }),
            );
            return holeSeversRibArm({
              origin: { x: seat.x, y: seat.y },
              direction,
              armStart: seatRadius,
              armEnd,
              ribHalfWidth,
              hole: { ...holeCenter, radius: otherSeat.holeRadius ?? config.magnetDiameter / 2 },
            });
          }));
      });
      if (!connected) {
        violations.push({
          code: "support-disconnected",
          message: "磁铁孔切断了该磁铁座与承托圈的全部连接路径",
          slotIds: [geometry.slotId],
          magnetIds: [seat.magnetId],
        });
      }
    }
  }
}

function validateStructureParams(
  config: CustomBottomHollowingParams,
  violations: HollowingViolation[],
): void {
  const fields: [keyof CustomBottomHollowingParams, string][] = [
    ["rimWidth", "承托圈宽度"],
    ["ribWidth", "连接筋宽度"],
    ["magnetWallThickness", "磁铁座侧壁厚度"],
    ["magnetDiameter", "磁铁孔径"],
    ["magnetDepth", "磁铁孔深"],
  ];
  for (const [key, label] of fields) {
    if (config.magnetPostHoles && (key === "magnetDiameter" || key === "magnetDepth")) continue;
    if (!isPositiveFinite(config[key] as number)) {
      violations.push({
        code: "invalid-params",
        message: `${label}必须为有限正数`,
        slotIds: [],
      });
    }
  }
  if (config.magnetPostHoles && validateMagnetHoleLayout(config.magnetPostHoles)) {
    violations.push({ code: "invalid-params", message: "镂空磁铁桩孔布局无效", slotIds: [] });
  }
}

export interface CustomBottomHollowingDisplay {
  enabled: boolean;
  slots: HollowingSlotGeometry[];
  magnetHoleRadius?: number;
}

/**
 * 二维界面用的轻量结构：只计算槽位轮廓/内缩/筋/座，不做全量校验；
 * 拖动等高频刷新只更新必要二维结构，完整校验仍使用 planCustomBottomHollowing。
 */
export function buildCustomBottomHollowingDisplay(input: {
  params: CustomLayoutParams;
  centerX: number;
  centerY: number;
}): CustomBottomHollowingDisplay {
  const { params, centerX, centerY } = input;
  const config = getBottomHollowingConfig(params);
  if (!config.enabled || !isPositiveFinite(config.rimWidth) ||
      !isPositiveFinite(config.ribWidth) || !isPositiveFinite(config.magnetWallThickness) ||
      (config.magnetPostHoles ? validateMagnetHoleLayout(config.magnetPostHoles) !== undefined
        : !isPositiveFinite(config.magnetDiameter))) {
    return { enabled: config.enabled === true, slots: [] };
  }
  const slots: HollowingSlotGeometry[] = [];
  for (let index = 0; index < params.slots.length; index += 1) {
    const slot = params.slots[index];
    const result = buildHollowingSlotGeometry({
      slot,
      index,
      centerX: slot.x - centerX,
      centerY: slot.y - centerY,
      config,
    });
    if (result.geometry) slots.push(result.geometry);
  }
  return { enabled: true, slots, magnetHoleRadius: config.magnetDiameter / 2 };
}

export interface CustomBottomHollowingPlanInput {
  params: CustomLayoutParams;
  /** 托盘构造中心（用户坐标）；与 planCustomTrayConstruction 的模型中心一致。 */
  centerX: number;
  centerY: number;
  /** 矩形托盘底板的最窄截面，模型坐标，逆时针。 */
  baseOutline?: readonly HollowingPoint[];
}

/**
 * 统一结构规划：槽位关联、局部/模型坐标、保留结构、盲孔指令和带稳定错误码的校验。
 * 参数归一化、二维界面、JSCAD 与 OpenCascade 都必须消费同一份结果。
 */
export function planCustomBottomHollowing(
  input: CustomBottomHollowingPlanInput,
): CustomBottomHollowingLayout {
  const { params, centerX, centerY, baseOutline } = input;
  const config = getBottomHollowingConfig(params);
  const empty: CustomBottomHollowingLayout = {
    enabled: config.enabled === true,
    config,
    baseThickness: params.baseThickness,
    magnetDepth: config.magnetDepth,
    slots: [],
    holes: [],
    magnetCount: 0,
    hasOpenableArea: false,
    violations: [],
    notices: [],
    blocked: false,
  };
  if (!empty.enabled) return empty;

  const violations: HollowingViolation[] = [];
  validateStructureParams(config, violations);
  if (violations.length > 0) {
    return { ...empty, violations, blocked: true };
  }

  const slots: HollowingSlotGeometry[] = [];
  for (let index = 0; index < params.slots.length; index += 1) {
    const slot = params.slots[index];
    const result = buildHollowingSlotGeometry({
      slot,
      index,
      centerX: slot.x - centerX,
      centerY: slot.y - centerY,
      config,
    });
    if (result.violation) {
      violations.push(result.violation);
      continue;
    }
    if (result.geometry) slots.push(result.geometry);
  }

  const holes: HollowingMagnetHole[] = slots.flatMap((geometry) =>
    geometry.seats.map((seat) => {
      const center = localPointToModel(geometry, { x: seat.x, y: seat.y });
      return {
        slotId: geometry.slotId,
        magnetId: seat.magnetId,
        x: center.x,
        y: center.y,
        radius: seat.holeRadius ?? config.magnetDiameter / 2,
        bottom: params.baseThickness - (seat.holeDepth ?? config.magnetDepth),
        top: params.baseThickness,
      };
    }),
  );
  const magnetCount = holes.length;

  if (magnetCount > 0) {
    for (const hole of holes) {
      const bottomWall = hole.bottom;
      const suggested = hole.top - hole.bottom + MAGNET_POST_HOLE_BOTTOM_WALL;
      if (bottomWall < MAGNET_POST_HOLE_BOTTOM_WALL - 1e-6) {
        violations.push({
          code: "bottom-wall",
          message: `底板厚度至少需要孔深 + ${MAGNET_POST_HOLE_BOTTOM_WALL}mm（当前 ${params.baseThickness}mm，需要 ${suggested}mm）`,
          slotIds: [hole.slotId],
          magnetIds: [hole.magnetId],
          suggestedBaseThickness: suggested,
        });
      }
    }
  }

  for (const geometry of slots) {
    if (baseOutline && !projectPolygonToModel(geometry, geometry.outline)
      .every((point) => convexContains(baseOutline, point))) {
      violations.push({
        code: "slot-outside-bottom-outline",
        message: `槽位 ${geometry.index + 1} 超出底板边界，承托圈或连接筋会被截断`,
        slotIds: [geometry.slotId],
      });
    }
    validateSlotMagnetFits({ geometry, config, violations });
  }
  validateHoleSpacing({ layoutSlots: slots, config, violations });
  validateMagnetSupport({ layoutSlots: slots, config, violations });

  const notices: string[] = [];
  const hasOpenableArea = slots.some((geometry) =>
    estimateHollowableArea(geometry, config.ribWidth));
  if (!hasOpenableArea) {
    notices.push("当前尺寸无可镂空区域，已保留完整底板结构");
  }
  if (magnetCount === 0) {
    notices.push("当前没有磁铁槽，保留基础十字筋");
  }

  return {
    enabled: true,
    config,
    baseThickness: params.baseThickness,
    magnetDepth: holes.reduce((max, hole) => Math.max(max, hole.top - hole.bottom), 0),
    slots,
    holes,
    magnetCount,
    hasOpenableArea,
    violations,
    notices,
    blocked: violations.length > 0,
  };
}

export function getBottomHollowingBlockingReason(
  layout: CustomBottomHollowingLayout,
): string | null {
  if (!layout.blocked || layout.violations.length === 0) return null;
  const remaining = layout.violations.length - 1;
  return `${layout.violations[0].message}${remaining > 0 ? `（另有 ${remaining} 项）` : ""}`;
}

// ── 编辑命令（纯函数，供自定义布局操作与 Hook 使用） ──────────────

function magnetPlacement(id: string, offsetX: number, offsetY: number): CustomMagnetPlacement {
  return { id, offsetX, offsetY };
}

/** 首次开启、再次开启与收纳槽位初始化只补齐缺少键的槽位。 */
export function initializeBottomHollowingSlots(
  params: CustomLayoutParams,
  idFactory: IdFactory,
): CustomLayoutParams {
  if (params.bottomHollowing?.magnetPostHoles) return params;
  const config = cloneBottomHollowingConfig(getBottomHollowingConfig(params));
  let changed = false;
  for (const slot of params.slots) {
    if (config.magnetsBySlotId[slot.id]) continue;
    config.magnetsBySlotId[slot.id] = [magnetPlacement(idFactory.createId(), 0, 0)];
    changed = true;
  }
  return changed ? withBottomHollowing(params, config) : params;
}

export function setBottomHollowingEnabled(
  params: CustomLayoutParams,
  enabled: boolean,
  idFactory: IdFactory,
): CustomLayoutParams {
  const config = cloneBottomHollowingConfig(getBottomHollowingConfig(params));
  // 已保存的镂空孔位（包括明确的零孔）优先，只有首次开启才复制普通布局。
  if (enabled && !config.enabled && !config.magnetPostHoles && params.magnetPostHoles &&
      !Object.keys(config.magnetsBySlotId).length &&
      config.magnetDiameter === CUSTOM_BOTTOM_HOLLOWING_DEFAULTS.magnetDiameter &&
      config.magnetDepth === CUSTOM_BOTTOM_HOLLOWING_DEFAULTS.magnetDepth) {
    config.magnetPostHoles = structuredClone(params.magnetPostHoles);
  }
  config.enabled = enabled;
  const next = withBottomHollowing(params, config);
  return enabled ? initializeBottomHollowingSlots(next, idFactory) : next;
}

/** 删除槽位时清理关联编排；关闭功能不删除数据。 */
export function removeBottomHollowingSlot(
  params: CustomLayoutParams,
  slotId: string,
): CustomLayoutParams {
  const config = getBottomHollowingConfig(params);
  if (!hasExplicitMagnetPlacements(config, slotId)) return params;
  const next = cloneBottomHollowingConfig(config);
  delete next.magnetsBySlotId[slotId];
  return withBottomHollowing(params, next);
}

/** 清理引用已不存在槽位的孤立映射。 */
export function pruneBottomHollowingSlots(
  params: CustomLayoutParams,
): CustomLayoutParams {
  const config = getBottomHollowingConfig(params);
  const slotIds = new Set(params.slots.map((slot) => slot.id));
  const orphanIds = Object.keys(config.magnetsBySlotId).filter((slotId) =>
    !slotIds.has(slotId));
  if (orphanIds.length === 0) return params;
  const next = cloneBottomHollowingConfig(config);
  for (const slotId of orphanIds) delete next.magnetsBySlotId[slotId];
  return withBottomHollowing(params, next);
}

function ensureSlotMagnets(
  config: CustomBottomHollowingParams,
  slotId: string,
): CustomMagnetPlacement[] {
  const explicit = config.magnetsBySlotId[slotId];
  if (explicit) return explicit;
  const synthesized = [{ id: `pending-center:${slotId}`, offsetX: 0, offsetY: 0 }];
  config.magnetsBySlotId[slotId] = synthesized;
  return synthesized;
}

export interface AddBottomHollowingMagnetResult {
  params: CustomLayoutParams;
  magnetId?: string;
  reason?: string;
}

/**
 * 新磁铁槽优先放中心；已有孔时沿槽位局部轴按最小隔墙步进搜索，
 * 找不到满足边距的位置时返回原因，不叠放同心孔。
 */
export function addBottomHollowingMagnet(
  params: CustomLayoutParams,
  slotId: string,
  idFactory: IdFactory,
): AddBottomHollowingMagnetResult {
  const slot = params.slots.find((candidate) => candidate.id === slotId);
  if (!slot) return { params, reason: "槽位不存在" };
  const config = cloneBottomHollowingConfig(getBottomHollowingConfig(params));
  const existing = config.magnetsBySlotId[slotId] ?? [];
  const step = config.magnetDiameter + config.magnetWallThickness;
  const candidates: HollowingPoint[] = existing.length === 0
    ? [{ x: 0, y: 0 }]
    : buildMagnetCandidates(existing, step);
  for (const candidate of candidates) {
    const trialConfig = cloneBottomHollowingConfig(config);
    const trialPlacements = trialConfig.magnetsBySlotId[slotId] ?? [];
    trialPlacements.push(magnetPlacement("trial-candidate", candidate.x, candidate.y));
    trialConfig.magnetsBySlotId[slotId] = trialPlacements;
    const trial: CustomLayoutParams = {
      ...withBottomHollowing(params, trialConfig),
      bottomHollowing: { ...trialConfig, enabled: true },
    };
    const layout = planCustomBottomHollowing({
      params: trial,
      centerX: 0,
      centerY: 0,
    });
    const ownViolation = layout.violations.some((violation) =>
      violation.magnetIds?.includes("trial-candidate"));
    if (!ownViolation) {
      const committed = cloneBottomHollowingConfig(getBottomHollowingConfig(params));
      const placements = committed.magnetsBySlotId[slotId] ?? [];
      const magnetId = idFactory.createId();
      placements.push(magnetPlacement(magnetId, candidate.x, candidate.y));
      committed.magnetsBySlotId[slotId] = placements;
      return { params: withBottomHollowing(params, committed), magnetId };
    }
  }
  return {
    params,
    reason: `槽内没有满足磁铁座边距和孔间隔墙的可用位置`,
  };
}

function buildMagnetCandidates(
  existing: readonly CustomMagnetPlacement[],
  step: number,
): HollowingPoint[] {
  const safeStep = Math.max(step, 0.5);
  const limit = Math.max(4, Math.ceil(200 / safeStep));
  const candidates: HollowingPoint[] = [];
  const occupied = (candidate: HollowingPoint) => existing.some((placement) =>
    Math.hypot(placement.offsetX - candidate.x, placement.offsetY - candidate.y) < 1e-6);
  if (!occupied({ x: 0, y: 0 })) candidates.push({ x: 0, y: 0 });
  for (let index = 1; index <= limit; index += 1) {
    const distance = index * safeStep;
    for (const candidate of [
      { x: distance, y: 0 },
      { x: -distance, y: 0 },
      { x: 0, y: distance },
      { x: 0, y: -distance },
    ]) {
      if (!occupied(candidate)) candidates.push(candidate);
    }
  }
  return candidates;
}

export function removeBottomHollowingMagnet(
  params: CustomLayoutParams,
  slotId: string,
  magnetId: string,
): CustomLayoutParams {
  const config = cloneBottomHollowingConfig(getBottomHollowingConfig(params));
  const placements = ensureSlotMagnets(config, slotId);
  const next = placements.filter((placement) => placement.id !== magnetId);
  if (next.length === placements.length) return params;
  config.magnetsBySlotId[slotId] = next;
  return withBottomHollowing(params, config);
}

export function updateBottomHollowingMagnetOffset(
  params: CustomLayoutParams,
  slotId: string,
  magnetId: string,
  offsetX: number,
  offsetY: number,
): CustomLayoutParams {
  if (!Number.isFinite(offsetX) || !Number.isFinite(offsetY)) return params;
  const config = cloneBottomHollowingConfig(getBottomHollowingConfig(params));
  const placements = ensureSlotMagnets(config, slotId);
  const target = placements.find((placement) => placement.id === magnetId);
  if (!target) return params;
  if (target.offsetX === offsetX && target.offsetY === offsetY) return params;
  config.magnetsBySlotId[slotId] = placements.map((placement) =>
    placement.id === magnetId ? { ...placement, offsetX, offsetY } : placement);
  return withBottomHollowing(params, config);
}

/** 复制槽位：深复制磁铁编排，替换槽位键与磁铁 ID；显式空数组照常复制。 */
export function copyBottomHollowingSlotMagnets(
  params: CustomLayoutParams,
  sourceSlotId: string,
  targetSlotId: string,
  idFactory: IdFactory,
  placements: readonly CustomMagnetPlacement[] = resolveSlotMagnetPlacements(
    getBottomHollowingConfig(params),
    sourceSlotId,
  ),
): CustomLayoutParams {
  const config = cloneBottomHollowingConfig(getBottomHollowingConfig(params));
  config.magnetsBySlotId[targetSlotId] = placements.map((placement) =>
    magnetPlacement(idFactory.createId(), placement.offsetX, placement.offsetY));
  return withBottomHollowing(params, config);
}

/**
 * 镜像槽位：先变换磁铁世界坐标，再用镜像后槽位的中心与角度反算局部偏移。
 * 公式兼容现有镜像角度约定，也能覆盖圆槽上的不对称磁铁布局。
 */
export function mirrorMagnetPlacements(input: {
  source: Pick<FreeSlot, "x" | "y" | "rotation">;
  target: Pick<FreeSlot, "x" | "y" | "rotation">;
  placements: readonly CustomMagnetPlacement[];
  mode: "mirror-x" | "mirror-y";
  axisValue: number;
  idFactory: IdFactory;
}): CustomMagnetPlacement[] {
  const { source, target, placements, mode, axisValue, idFactory } = input;
  const sourceRadians = (source.rotation || 0) * DEG_TO_RAD;
  const targetRadians = (target.rotation || 0) * DEG_TO_RAD;
  const sourceCos = Math.cos(sourceRadians);
  const sourceSin = Math.sin(sourceRadians);
  const targetCos = Math.cos(targetRadians);
  const targetSin = Math.sin(targetRadians);
  return placements.map((placement) => {
    const worldX = source.x + placement.offsetX * sourceCos - placement.offsetY * sourceSin;
    const worldY = source.y + placement.offsetX * sourceSin + placement.offsetY * sourceCos;
    const mirroredX = mode === "mirror-x" ? 2 * axisValue - worldX : worldX;
    const mirroredY = mode === "mirror-y" ? 2 * axisValue - worldY : worldY;
    const deltaX = mirroredX - target.x;
    const deltaY = mirroredY - target.y;
    return magnetPlacement(
      idFactory.createId(),
      deltaX * targetCos + deltaY * targetSin,
      -deltaX * targetSin + deltaY * targetCos,
    );
  });
}

/** 原地镜像：槽位 ID 不变，用旧世界坐标与新槽位位姿重算局部偏移。 */
export function applyMirroredMagnetOffsets(
  params: CustomLayoutParams,
  source: Pick<FreeSlot, "id" | "x" | "y" | "rotation">,
  target: Pick<FreeSlot, "x" | "y" | "rotation">,
  mode: "mirror-x" | "mirror-y",
  axisValue: number,
): CustomLayoutParams {
  const config = getBottomHollowingConfig(params);
  if (!hasExplicitMagnetPlacements(config, source.id)) return params;
  const placements = mirrorMagnetPlacements({
    source,
    target,
    placements: config.magnetsBySlotId[source.id],
    mode,
    axisValue,
    idFactory: { createId: () => "" },
  }).map((placement, index) => ({
    id: config.magnetsBySlotId[source.id][index].id,
    offsetX: placement.offsetX,
    offsetY: placement.offsetY,
  }));
  const next = cloneBottomHollowingConfig(config);
  next.magnetsBySlotId[source.id] = placements;
  return withBottomHollowing(params, next);
}

/** 新建/复制槽位产生的默认配置；供动作层避免重复实现。 */
export function createBottomHollowingConfigWithSlot(
  config: CustomBottomHollowingParams,
  slotId: string,
  idFactory: IdFactory,
): CustomBottomHollowingParams {
  const next = cloneBottomHollowingConfig(config);
  next.magnetsBySlotId[slotId] = [magnetPlacement(idFactory.createId(), 0, 0)];
  return next;
}

export function createDefaultBottomHollowingConfig(): CustomBottomHollowingParams {
  return createDefaultBottomHollowingParams();
}

/** 镂空结构摘要：折叠标题与参数目录共用。 */
export function getBottomHollowingSectionSummary(
  layout: CustomBottomHollowingLayout,
  enabled: boolean,
): string {
  if (!enabled) return "关闭";
  if (layout.blocked) return "镂空结构待修正";
  return `全盘 ${layout.magnetCount} 个镂空磁孔 · 圈 ${layout.config.rimWidth} / 筋 ${layout.config.ribWidth}`;
}


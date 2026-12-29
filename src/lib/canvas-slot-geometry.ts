import { RENDER_CONFIG, getSlotOuterOffset } from "@/lib/config";
import { getSampledProfileBounds } from "@/lib/slot-profile-geometry";
import { getFreeSlotProfileGeometry } from "@/lib/slot-definitions";
import type { FreeSlot } from "@/types/custom-tray";

export interface CanvasEllipseBoundingBox {
  halfW: number;
  halfH: number;
}

export interface CanvasEffectiveBaseplate {
  hasSlots: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
}

type CanvasGeometrySlot = Pick<
  FreeSlot,
  | "x"
  | "y"
  | "width"
  | "height"
  | "rotation"
  | "shape"
  | "slotWidth"
  | "slotHeight"
  | "outerOffset"
  | "profileExponent"
>;

export function normalizeDisplayAngle(angle: number) {
  const normalized = ((angle + 180) % 360 + 360) % 360 - 180;
  return normalized === -180 ? 180 : normalized;
}

export function getSlotLabelRotation(slotRotation: number) {
  const geometryAngle = normalizeDisplayAngle(-slotRotation);
  return geometryAngle > 90 || geometryAngle < -90
    ? normalizeDisplayAngle(geometryAngle + 180)
    : geometryAngle;
}

export function getEllipseBoundingBox(
  width: number,
  height: number,
  rotation: number,
  shape?: FreeSlot["shape"],
  ellipseProfileExponent?: number,
  ellipseOuterOffset?: number,
): CanvasEllipseBoundingBox {
  const offset =
    typeof ellipseOuterOffset === "number"
      ? ellipseOuterOffset
      : getSlotOuterOffset(width, height, shape);
  if (shape !== "ellipse" && width === height) {
    const radius = width / 2 + offset;
    return { halfW: radius, halfH: radius };
  }
  const { minX, minY, maxX, maxY } = getSampledProfileBounds(
    width, height, rotation, offset, RENDER_CONFIG.cylinderSegments,
    shape === "ellipse" ? ellipseProfileExponent : 2,
  );
  return {
    halfW: Math.max(-minX, maxX),
    halfH: Math.max(-minY, maxY),
  };
}

export function getSlotBounds(slot: CanvasGeometrySlot, ellipseProfileExponent?: number) {
  const profile = getFreeSlotProfileGeometry(slot);
  return getEllipseBoundingBox(
    profile.width, profile.height, slot.rotation, slot.shape,
    profile.profileExponent ?? ellipseProfileExponent, profile.outerOffset,
  );
}

/** 排布要留足连续轮廓的投影宽度，避免切点落在两个采样顶点之间时欠距。 */
export function getSlotHalfSpan(slot: CanvasGeometrySlot, axis: "x" | "y", ellipseProfileExponent?: number) {
  const { width, height, profileExponent, outerOffset } = getFreeSlotProfileGeometry(slot);
  if (slot.shape === "circle") return width / 2;
  const p = profileExponent ?? ellipseProfileExponent;
  if (!p || p <= 1 || outerOffset < 0) {
    const { halfW, halfH } = getSlotBounds(slot, ellipseProfileExponent);
    return axis === "x" ? halfW : halfH;
  }
  const angle = (slot.rotation - (axis === "y" ? 90 : 0)) * Math.PI / 180;
  const u = Math.abs(width * Math.cos(angle)), v = Math.abs(height * Math.sin(angle));
  const scale = Math.max(u, v);
  if (scale === 0) return outerOffset;
  const q = p / (p - 1);
  return outerOffset + scale / 2 * ((u / scale) ** q + (v / scale) ** q) ** (1 / q);
}

export function getSelectionBounds(
  slots: readonly CanvasGeometrySlot[],
  ellipseProfileExponent?: number,
) {
  if (slots.length === 0) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const slot of slots) {
    const { halfW, halfH } = getSlotBounds(slot, ellipseProfileExponent);
    minX = Math.min(minX, slot.x - halfW);
    maxX = Math.max(maxX, slot.x + halfW);
    minY = Math.min(minY, slot.y - halfH);
    maxY = Math.max(maxY, slot.y + halfH);
  }
  return { minX, maxX, minY, maxY };
}

export function roundLayoutDimensionToTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

export function calculateEffectiveBaseplate(
  slots: ReadonlyArray<CanvasGeometrySlot>,
  trayDepth: number,
  boundarySpacing: number,
  ellipseProfileExponent?: number,
  sideBevelWidth = 0,
): CanvasEffectiveBaseplate {
  const bounds = getSelectionBounds(slots, ellipseProfileExponent);
  if (!bounds) {
    return {
      hasSlots: false,
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    };
  }

  const { minX, maxX, minY, maxY } = bounds;
  // 与自动矩形建模一致，先按上沿取整，再扩展斜面并按原布局中心定位。
  const bevel = Math.max(0, sideBevelWidth) * 2;
  const width = Math.max(0, roundLayoutDimensionToTenth(maxX - minX + boundarySpacing * 2) + bevel);
  const height = Math.max(0, roundLayoutDimensionToTenth(maxY - minY + boundarySpacing * 2) + bevel);
  return {
    hasSlots: true,
    x: (minX + maxX - width) / 2,
    y: trayDepth - (minY + maxY + height) / 2,
    width,
    height,
  };
}

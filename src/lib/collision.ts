import { sampleSlotProfilePoints } from "@/lib/slot-profile-geometry";
import { getFreeSlotProfileGeometry } from "@/lib/slot-definitions";
import type { FreeSlot } from "@/types/custom-tray";

interface Point {
  x: number;
  y: number;
}

type CollisionSlot = Omit<FreeSlot, "id">;

export function getEllipsePolygon(
  x: number,
  y: number,
  w: number,
  h: number,
  rotation: number,
  margin: number = 0,
  steps: number = 16,
  ellipseProfileExponent?: number,
  shape: FreeSlot["shape"] = Math.abs(w - h) < 1e-9 ? "circle" : "ellipse",
): Point[] {
  const rad = (rotation * Math.PI) / 180;
  const cosRot = Math.cos(rad);
  const sinRot = Math.sin(rad);
  const points = sampleSlotProfilePoints(w, h, shape, margin, steps, ellipseProfileExponent);
  for (const point of points) {
    const { x: dx, y: dy } = point;
    point.x = x + (dx * cosRot - dy * sinRot);
    point.y = y + (dx * sinRot + dy * cosRot);
  }

  return points;
}

/** 双圆槽的成品边缘净距，负数表示重叠。 */
export function getCircleSlotGap(a: CollisionSlot, b: CollisionSlot): number | null {
  if (a.shape !== "circle" || b.shape !== "circle") return null;
  const diameterSum = getFreeSlotProfileGeometry(a).width + getFreeSlotProfileGeometry(b).width;
  return Math.hypot(a.x - b.x, a.y - b.y) - diameterSum / 2;
}

/** 同一次检测内复用外扩轮廓，镜像副本与原槽即使共用来源 ID 也各自采样。 */
export function createSlotSpacingCheck(steps = 12, ellipseProfileExponent?: number) {
  const cache = new Map<CollisionSlot, { spacing: number; points: Point[] }>();
  function expanded(slot: CollisionSlot, spacing: number) {
    const cached = cache.get(slot);
    if (cached?.spacing === spacing) return cached.points;
    const profile = getFreeSlotProfileGeometry(slot);
    const points = getEllipsePolygon(
      slot.x, slot.y, profile.width, profile.height, slot.rotation,
      profile.outerOffset + spacing / 2, steps,
      profile.profileExponent ?? ellipseProfileExponent, slot.shape,
    );
    cache.set(slot, { spacing, points });
    return points;
  }
  return (a: CollisionSlot, b: CollisionSlot, spacing: number) => {
    const gap = getCircleSlotGap(a, b);
    if (gap !== null) return gap < spacing - 1e-6;
    return polygonsIntersect(expanded(a, spacing), expanded(b, spacing));
  };
}

/**
 * Separating Axis Theorem (SAT) for convex polygons.
 * Returns true if polygons intersect.
 */
export function polygonsIntersect(polyA: Point[], polyB: Point[]): boolean {
  const polygons = [polyA, polyB];

  for (let i = 0; i < polygons.length; i++) {
    const polygon = polygons[i];

    for (let j = 0; j < polygon.length; j++) {
      // Get edge vector
      const p1 = polygon[j];
      const p2 = polygon[(j + 1) % polygon.length];
      const edge = { x: p2.x - p1.x, y: p2.y - p1.y };

      // Get normal (perpendicular) vector
      const normal = { x: -edge.y, y: edge.x };

      // Project both polygons onto the normal
      let minA = Infinity, maxA = -Infinity;
      for (const p of polyA) {
        const proj = (p.x * normal.x + p.y * normal.y);
        minA = Math.min(minA, proj);
        maxA = Math.max(maxA, proj);
      }

      let minB = Infinity, maxB = -Infinity;
      for (const p of polyB) {
        const proj = (p.x * normal.x + p.y * normal.y);
        minB = Math.min(minB, proj);
        maxB = Math.max(maxB, proj);
      }

      // Check for gap with a tiny epsilon (1e-6) to handle touching edges
      if (maxA <= minB + 1e-6 || maxB <= minA + 1e-6) {
        return false; // Found a separating axis
      }
    }
  }

  return true; // No separating axis found -> Intersection
}

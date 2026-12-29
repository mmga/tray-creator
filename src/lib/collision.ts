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

export const GAP_EPSILON = 1e-6;

function convexProfile(slot: CollisionSlot) {
  const profile = getFreeSlotProfileGeometry(slot);
  if (slot.shape === "circle") return { radius: profile.width / 2, ellipse: null };
  const p = profile.profileExponent;
  if (!p || p <= 1 || profile.outerOffset < 0) return null;
  const angle = slot.rotation * Math.PI / 180;
  return {
    radius: profile.outerOffset,
    ellipse: {
      rx: profile.width / 2, ry: profile.height / 2, cos: Math.cos(angle), sin: Math.sin(angle),
      power: 1 / (p - 1),
    },
  };
}

type ConvexProfile = NonNullable<ReturnType<typeof convexProfile>>;

/** 求凸槽之间的正净距。负值只表示相交，指定阈值时判定充分即可停止。 */
function projectedGap(dx: number, dy: number, a: ConvexProfile, b: ConvexProfile, threshold?: number) {
  const margin = a.radius + b.radius;
  const ellipses = [a.ellipse, b.ellipse];
  let angle = Math.atan2(dy, dx);
  let halfArc = Math.PI / 2;
  let best = -Infinity;
  for (let i = 0; i < 40; i++) {
    const nx = Math.cos(angle), ny = Math.sin(angle);
    let x = dx, y = dy;
    for (const ellipse of ellipses) {
      if (!ellipse) continue;
      // 超椭圆的支撑点。先按较大的投影归一化，避免指数接近 1 时溢出。
      const { rx, ry, cos, sin, power } = ellipse;
      const u = rx * (cos * nx + sin * ny);
      const v = ry * (cos * ny - sin * nx);
      const scale = Math.max(Math.abs(u), Math.abs(v));
      const ax = Math.abs(u) / scale, ay = Math.abs(v) / scale;
      const norm = (ax ** (power + 1) + ay ** (power + 1)) ** (power / (power + 1));
      const sx = rx * Math.sign(u) * ax ** power / norm;
      const sy = ry * Math.sign(v) * ay ** power / norm;
      x -= cos * sx - sin * sy;
      y -= sin * sx + cos * sy;
    }
    const normal = x * nx + y * ny;
    const tangent = y * nx - x * ny;
    best = Math.max(best, normal - margin);
    if (threshold !== undefined && best >= threshold) break;
    // 切点间向量在任一方向的投影都是该方向间隔的上界。
    const upper = (normal >= 0 ? Math.hypot(x, y)
      : normal * Math.cos(halfArc) + Math.abs(tangent) * Math.sin(halfArc)) - margin;
    if (upper < (threshold ?? -GAP_EPSILON) || upper - best < 1e-9) break;
    // 与切向分量反向的半区不可能得到更大的正间隔。
    halfArc /= 2;
    angle += tangent > 0 ? halfArc : -halfArc;
  }
  return best;
}

export function getSlotClearance(a: CollisionSlot, b: CollisionSlot) {
  const circleGap = getCircleSlotGap(a, b);
  if (circleGap !== null) return circleGap;
  const left = convexProfile(a), right = convexProfile(b);
  if (!left || !right) return null;
  const gap = projectedGap(b.x - a.x, b.y - a.y, left, right);
  return gap < -GAP_EPSILON ? "overlap" : Math.max(0, gap);
}

/** 同一次检测内复用外扩轮廓，镜像副本与原槽即使共用来源 ID 也各自采样。 */
export function createSlotSpacingCheck(steps = 12, ellipseProfileExponent?: number) {
  const profiles = new Map<CollisionSlot, ConvexProfile | null>();
  function profileOf(slot: CollisionSlot) {
    if (!profiles.has(slot)) profiles.set(slot, convexProfile(slot));
    return profiles.get(slot);
  }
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
    const threshold = spacing - GAP_EPSILON;
    if (gap !== null) return gap < threshold;
    const left = profileOf(a), right = profileOf(b);
    if (left && right) return projectedGap(b.x - a.x, b.y - a.y, left, right, threshold) < threshold;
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

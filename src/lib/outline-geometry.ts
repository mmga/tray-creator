/**
 * 形态学闭运算轮廓生成算法
 *
 * 先合并膨胀圆的轮廓，再沿边的法线内缩并修正圆弧。
 *
 * JSCAD 的 offset(-delta) 在特定 segments 和几何参数组合下会产出 CW 绕序的
 * 错误几何或抛出 "geometry is not closed" 异常。
 * 因此内缩阶段使用纯数学实现。
 */

import { primitives, geometries } from "@jscad/modeling";
import { FillRule, union } from "clipper2-ts";
import { RENDER_CONFIG } from "@/lib/config";
import { footprintFromPaths, footprintOutlines, unionGeom2Parts } from "@/lib/footprint-boolean";
import { pointInSplitRing } from "./manual-split-geometry";
import type { Geom2 } from "@jscad/modeling/src/geometries/types";

const { circle } = primitives;
const { geom2 } = geometries;

// 防止"膨胀后刚好相切"导致的布尔拓扑抖动。
const MORPH_EPSILON_MAX = 0.005;
const MORPH_TANGENCY_OUTER_TOLERANCE = MORPH_EPSILON_MAX * 2;
const MORPH_TANGENCY_INNER_TOLERANCE = 0.01;

// JSCAD union 偶尔会在本应相同的端点间留下微小量化裂缝，随后
// toOutlines 会按坐标字符串精确匹配并误判为开放几何。
const OUTLINE_CLOSURE_TOLERANCE = 0.01;

// 膨胀圆的目标弦距容差，受最大分段数限制。
const ARC_TOLERANCE = 0.025;

/**
 * 根据最大膨胀半径和弦距容差，计算 JSCAD circle 所需的自适应 segments 数。
 * 公式：n = ceil(π / acos(1 - tolerance / R))
 * 在分段上限内使每段弧的弦距 ≤ ARC_TOLERANCE。
 */
function computeAdaptiveSegments(
  circles: OutlineCircle[],
  smoothingRadius: number,
): number {
  const MIN_SEGMENTS = RENDER_CONFIG.contouredProfileSegments;
  const MAX_SEGMENTS = 256;
  if (circles.length === 0) return MIN_SEGMENTS;

  let maxExpandedR = 0;
  for (const c of circles) {
    const r = c.rOuter + smoothingRadius;
    if (r > maxExpandedR) maxExpandedR = r;
  }

  if (maxExpandedR <= 0) return MIN_SEGMENTS;

  const ratio = ARC_TOLERANCE / maxExpandedR;
  if (ratio >= 1) return MIN_SEGMENTS;

  const n = Math.ceil(Math.PI / Math.acos(1 - ratio));
  // 四轴方向都保留采样点，避免分段数改变圆的外接尺寸。
  return Math.min(MAX_SEGMENTS, Math.max(MIN_SEGMENTS, Math.ceil(n / 4) * 4));
}

function computeTangencyEpsilon(
  circles: OutlineCircle[],
  smoothingRadius: number,
): number {
  if (circles.length < 2 || smoothingRadius <= 0) return 0;

  let maxWeight = 0;

  for (let i = 0; i < circles.length; i++) {
    for (let j = i + 1; j < circles.length; j++) {
      const c1 = circles[i];
      const c2 = circles[j];
      const dx = c1.cx - c2.cx;
      const dy = c1.cy - c2.cy;
      const d = Math.hypot(dx, dy);
      const expandedSum =
        c1.rOuter + smoothingRadius + (c2.rOuter + smoothingRadius);
      const gap = d - expandedSum;

      let weight = 0;
      if (gap >= 0 && gap <= MORPH_TANGENCY_OUTER_TOLERANCE) {
        weight = 1 - gap / MORPH_TANGENCY_OUTER_TOLERANCE;
      } else if (gap < 0 && gap >= -MORPH_TANGENCY_INNER_TOLERANCE) {
        weight = 1 + gap / MORPH_TANGENCY_INNER_TOLERANCE;
      }

      if (weight > maxWeight) maxWeight = weight;
    }
  }

  return MORPH_EPSILON_MAX * maxWeight;
}

// ── 类型 ──────────────────────────────────

export interface OutlineCircle {
  cx: number;
  cy: number;
  /** 外扩后的半径 (slotRadius + spacing/2) */
  rOuter: number;
}

/** 2D 轮廓路径上的一段弧 */
/** 最终输出：可直接绘制的轮廓数据 */
type OutlinePoint = [number, number];
type OutlineSide = [OutlinePoint, OutlinePoint];

/** 同一槽群的同径圆只采样一次。先平移再量化，保持原有圆弧接缝。 */
export function unionOutlineCircles(
  circles: readonly OutlineCircle[], segments: number, offset = 0, scale: number = RENDER_CONFIG.steppedGridScale,
): Geom2 {
  if (circles.length === 1) {
    const { cx, cy, rOuter } = circles[0];
    return circle({ center: [cx, cy], radius: rOuter + offset, segments });
  }
  const samples = new Map<number, OutlinePoint[]>();
  const paths = circles.map(({ cx, cy, rOuter }) => {
    const radius = rOuter + offset;
    let ring = samples.get(radius);
    if (!ring) {
      ring = footprintOutlines(circle({ radius, segments }))[0];
      samples.set(radius, ring);
    }
    return ring.map(([x, y]) => ({
      x: Math.round((x + cx) * scale), y: Math.round((y + cy) * scale),
    }));
  });
  return footprintFromPaths(union(paths, FillRule.NonZero), scale);
}

function pointKey(point: OutlinePoint): string {
  return `${point[0]},${point[1]}`;
}

/**
 * 仅修复布尔运算后小于容差的未配对端点，不缝合真实几何缺口。
 */
function repairSubToleranceOutlineCracks(geometry: Geom2): Geom2 | null {
  const sides = geom2.toSides(geometry) as OutlineSide[];
  const startsByKey = new Map<string, number[]>();
  const endsByKey = new Map<string, number[]>();

  sides.forEach((side, index) => {
    const startKey = pointKey(side[0]);
    const endKey = pointKey(side[1]);
    startsByKey.set(startKey, [...(startsByKey.get(startKey) ?? []), index]);
    endsByKey.set(endKey, [...(endsByKey.get(endKey) ?? []), index]);
  });

  const unmatchedStarts: number[] = [];
  const unmatchedEnds: number[] = [];
  for (const [key, indices] of startsByKey) {
    unmatchedStarts.push(...indices.slice(endsByKey.get(key)?.length ?? 0));
  }
  for (const [key, indices] of endsByKey) {
    unmatchedEnds.push(...indices.slice(startsByKey.get(key)?.length ?? 0));
  }

  if (
    unmatchedStarts.length === 0 ||
    unmatchedStarts.length !== unmatchedEnds.length
  ) {
    return null;
  }

  const repairedSides = sides.map(
    (side): OutlineSide => [
      [...side[0]] as OutlinePoint,
      [...side[1]] as OutlinePoint,
    ],
  );
  const availableStarts = new Set(unmatchedStarts);

  for (const endIndex of unmatchedEnds) {
    const end = repairedSides[endIndex][1];
    let nearestStartIndex: number | null = null;
    let nearestDistance = Infinity;

    for (const startIndex of availableStarts) {
      const start = repairedSides[startIndex][0];
      const distance = Math.hypot(end[0] - start[0], end[1] - start[1]);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestStartIndex = startIndex;
      }
    }

    if (
      nearestStartIndex === null ||
      nearestDistance > OUTLINE_CLOSURE_TOLERANCE
    ) {
      return null;
    }

    const start = repairedSides[nearestStartIndex][0];
    const sharedPoint: OutlinePoint = [
      (end[0] + start[0]) / 2,
      (end[1] + start[1]) / 2,
    ];
    repairedSides[endIndex][1] = sharedPoint;
    repairedSides[nearestStartIndex][0] = sharedPoint;
    availableStarts.delete(nearestStartIndex);
  }

  return geom2.create(repairedSides);
}

function toClosedOutlines(geometry: Geom2): OutlinePoint[][] {
  try {
    return footprintOutlines(geometry) as OutlinePoint[][];
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !error.message.startsWith("geometry is not closed at vertex")
    ) {
      throw error;
    }

    const repaired = repairSubToleranceOutlineCracks(geometry);
    if (!repaired) {
      throw error;
    }
    return geom2.toOutlines(repaired) as OutlinePoint[][];
  }
}

// ── 纯数学多边形内缩 ──────────────────────

/**
 * 计算有向多边形面积（Shoelace），正 = CCW，负 = CW
 */
function signedPolygonArea(pts: [number, number][]): number {
  let area = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    area += pts[i][0] * pts[j][1];
    area -= pts[j][0] * pts[i][1];
  }
  return area / 2;
}

/** 两直线求交（无限延长） */
function lineIntersection(
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  p3: [number, number],
): [number, number] | null {
  const d1x = p1[0] - p0[0],
    d1y = p1[1] - p0[1];
  const d2x = p3[0] - p2[0],
    d2y = p3[1] - p2[1];
  const denom = d1x * d2y - d1y * d2x;
  if (Math.abs(denom) < 1e-12) return null;
  const t = ((p2[0] - p0[0]) * d2y - (p2[1] - p0[1]) * d2x) / denom;
  return [p0[0] + t * d1x, p0[1] + t * d1y];
}

/** 两线段求交（限制在线段范围内） */
function segmentIntersection(
  a0: [number, number],
  a1: [number, number],
  b0: [number, number],
  b1: [number, number],
): [number, number] | null {
  const d1x = a1[0] - a0[0],
    d1y = a1[1] - a0[1];
  const d2x = b1[0] - b0[0],
    d2y = b1[1] - b0[1];
  const denom = d1x * d2y - d1y * d2x;
  if (Math.abs(denom) < 1e-10) return null;
  const t = ((b0[0] - a0[0]) * d2y - (b0[1] - a0[1]) * d2x) / denom;
  const u = ((b0[0] - a0[0]) * d1y - (b0[1] - a0[1]) * d1x) / denom;
  if (t < 0.001 || t > 0.999 || u < 0.001 || u > 0.999) return null;
  return [a0[0] + t * d1x, a0[1] + t * d1y];
}

/** 去除多边形自交：保留最大面积的简单环 */
function removeSelfintersections(pts: [number, number][]): [number, number][] {
  if (pts.length < 4) return pts;

  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const i2 = (i + 1) % n;
    const minX = Math.min(pts[i][0], pts[i2][0]);
    const maxX = Math.max(pts[i][0], pts[i2][0]);
    const minY = Math.min(pts[i][1], pts[i2][1]);
    const maxY = Math.max(pts[i][1], pts[i2][1]);
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const j2 = (j + 1) % n;
      if (Math.max(pts[j][0], pts[j2][0]) < minX || Math.min(pts[j][0], pts[j2][0]) > maxX ||
          Math.max(pts[j][1], pts[j2][1]) < minY || Math.min(pts[j][1], pts[j2][1]) > maxY) continue;
      const inter = segmentIntersection(pts[i], pts[i2], pts[j], pts[j2]);
      if (inter) {
        const loop1: [number, number][] = [inter];
        for (let k = i2; k !== (j + 1) % n; k = (k + 1) % n) loop1.push(pts[k]);
        const loop2: [number, number][] = [inter];
        for (let k = j2; k !== (i + 1) % n; k = (k + 1) % n) loop2.push(pts[k]);
        return removeSelfintersections(
          Math.abs(signedPolygonArea(loop1)) >=
            Math.abs(signedPolygonArea(loop2))
            ? loop1
            : loop2,
        );
      }
    }
  }
  return pts;
}

/**
 * 将 CCW 多边形向内缩进 distance。
 * 凸角处使用交点，凹角处插入圆弧过渡（round corners）。
 *
 * @param pts CCW 闭合多边形顶点
 * @param distance 缩进距离（正值 = 缩小）
 * @param arcSegments 凹角圆弧细分段数
 * @returns 内缩后的 CCW 多边形，如果完全退化则返回 null
 */
function insetPolygon(
  pts: [number, number][],
  distance: number,
  arcSegments: number = 16,
  circles?: readonly OutlineCircle[],
): [number, number][] | null {
  const n = pts.length;
  if (n < 3 || distance <= 0) return pts;

  // 1. 计算每条边的方向和内法线
  //    CCW 多边形的内法线 = 边方向左侧 = (-dy, dx) 归一化
  interface Edge {
    i: number;
    j: number;
    dx: number;
    dy: number;
    nx: number;
    ny: number;
  }
  const edges: Edge[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const dx = pts[j][0] - pts[i][0];
    const dy = pts[j][1] - pts[i][1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-10) continue;
    edges.push({
      i,
      j,
      dx: dx / len,
      dy: dy / len,
      nx: -dy / len,
      ny: dx / len,
    });
  }
  if (edges.length < 3) return null;

  // 2. 每条边沿内法线平移 distance
  const offsetEdges = edges.map((e) => ({
    ...e,
    p0: [pts[e.i][0] + e.nx * distance, pts[e.i][1] + e.ny * distance] as [
      number,
      number,
    ],
    p1: [pts[e.j][0] + e.nx * distance, pts[e.j][1] + e.ny * distance] as [
      number,
      number,
    ],
  }));

  // 3. 相邻偏移边求交/插弧 → 新顶点
  const result: [number, number][] = [];
  const ne = offsetEdges.length;

  for (let i = 0; i < ne; i++) {
    const curr = offsetEdges[i];
    const next = offsetEdges[(i + 1) % ne];
    const cross = curr.dx * next.dy - curr.dy * next.dx;

    if (cross > 1e-10) {
      // 凸角（左转）→ 偏移边交叉 → 用交点
      const pt = lineIntersection(curr.p0, curr.p1, next.p0, next.p1);
      if (pt) result.push(pt);
    } else if (cross < -1e-10) {
      // 凹角（右转）→ 偏移边有间隙 → 插入圆弧
      const cv = pts[curr.j];
      const angle1 = Math.atan2(curr.p1[1] - cv[1], curr.p1[0] - cv[0]);
      const angle2 = Math.atan2(next.p0[1] - cv[1], next.p0[0] - cv[0]);
      let sweep = angle2 - angle1;
      while (sweep > Math.PI) sweep -= 2 * Math.PI;
      while (sweep < -Math.PI) sweep += 2 * Math.PI;

      const arcPts = Math.max(
        2,
        Math.ceil(Math.abs(sweep) / (Math.PI / arcSegments)),
      );
      for (let a = 0; a <= arcPts; a++) {
        const t = a / arcPts;
        const angle = angle1 + sweep * t;
        result.push([
          cv[0] + distance * Math.cos(angle),
          cv[1] + distance * Math.sin(angle),
        ]);
      }
    } else {
      // 平行边
      result.push(curr.p1);
    }
  }

  // 4. 去除自交
  const cleaned = removeSelfintersections(result);
  if (cleaned.length < 3) return null;
  // 细桥断开后去自交只能保留一侧，不能因此丢掉原本在此轮廓内的槽。
  if (cleaned !== result && circles?.some(({ cx, cy }) =>
    pointInSplitRing([cx, cy], pts) && !pointInSplitRing([cx, cy], cleaned))) return null;

  // 5. 确保 CCW
  const area = signedPolygonArea(cleaned);
  if (area < 0) cleaned.reverse();
  if (Math.abs(area) < 1) return null;

  return cleaned;
}

// ── 辅助：圆-圆交点计算与 junction 修正 ──

/**
 * 计算所有重叠圆对的真实交点。
 */
function computeCircleIntersections(
  centers: { cx: number; cy: number }[],
  radii: number[],
): [number, number][] {
  const result: [number, number][] = [];
  for (let i = 0; i < centers.length; i++) {
    for (let j = i + 1; j < centers.length; j++) {
      const c1 = centers[i],
        c2 = centers[j];
      const r1 = radii[i],
        r2 = radii[j];
      const dx = c2.cx - c1.cx,
        dy = c2.cy - c1.cy;
      const d = Math.hypot(dx, dy);
      if (d >= r1 + r2 || d <= Math.abs(r1 - r2) || d < 1e-10) continue;
      const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
      const h2 = r1 * r1 - a * a;
      if (h2 < 0) continue;
      const h = Math.sqrt(h2);
      const mx = c1.cx + (a * dx) / d;
      const my = c1.cy + (a * dy) / d;
      const px = (-dy / d) * h;
      const py = (dx / d) * h;
      result.push([mx + px, my + py]);
      result.push([mx - px, my - py]);
    }
  }
  return result;
}

/**
 * 将 union 多边形中靠近真实圆-圆交点的顶点纠正到精确位置。
 * 这使后续 insetPolygon 的凹角中心更精确，连接弧与原始圆真正相切。
 */
function correctJunctionVertices(
  polygon: [number, number][],
  junctionPoints: [number, number][],
  tolerance: number,
): [number, number][] {
  if (junctionPoints.length === 0) return polygon;
  return polygon.map((pt) => {
    let bestDist = tolerance;
    let bestJP = pt;
    for (const jp of junctionPoints) {
      const dx = pt[0] - jp[0], dy = pt[1] - jp[1];
      if (Math.abs(dx) >= bestDist || Math.abs(dy) >= bestDist) continue;
      const dist = Math.hypot(dx, dy);
      if (dist < bestDist) {
        bestDist = dist;
        bestJP = jp;
      }
    }
    return bestJP;
  });
}

/**
 * 使用形态学闭运算生成外轮廓 Geom2
 *
 * 管线：
 * 1. 合并膨胀圆的二维轮廓
 * 2. 修正 union 多边形的 junction 顶点到真实圆-圆交点
 * 3. 纯数学 insetPolygon 替代 JSCAD offset(-delta)（避免系统性 bug）
 * 4. circle-snapping 后处理：将圆体顶点投影回原始圆，排除连接弧顶点
 * 5. geom2.fromPoints 转回 JSCAD 格式
 *
 * @param circles 所有 slot 的外扩圆
 * @param smoothingRadius 平滑半径（膨胀/腐蚀量）
 * @param segments 圆弧细分段数（仅用于内缩圆弧；膨胀圆自适应计算）
 * @returns JSCAD Geom2 对象
 */
export function generateOutlineGeom2(
  circles: OutlineCircle[],
  smoothingRadius: number,
  segments: number = 64,
): Geom2 | null {
  if (circles.length === 0) return null;

  const clampedSmoothing = Math.max(0, smoothingRadius);
  const epsilon = computeTangencyEpsilon(circles, clampedSmoothing);
  const totalSmoothing = clampedSmoothing + epsilon;

  // 自适应 segments：根据最大膨胀半径和弦距容差动态计算
  const adaptiveSegs = computeAdaptiveSegments(circles, totalSmoothing);

  // 大半径内缩会放大膨胀圆端点的舍入误差，投影回原圆后再统一到装配网格。
  const merged = unionOutlineCircles(circles, adaptiveSegs, totalSmoothing, 1e6);

  // 不需要内缩时直接返回
  if (totalSmoothing <= 0) return merged;

  // 槽群按槽距划分，按实际边距膨胀后仍可能存在多个独立外圈。
  let outers = toClosedOutlines(merged).filter(ring => signedPolygonArea(ring) > 0);
  if (!outers.length) return null;

  // 2b. 修正 union 多边形的 junction 顶点到真实圆-圆交点
  const expandedJunctions = computeCircleIntersections(
    circles.map((c) => ({ cx: c.cx, cy: c.cy })),
    circles.map((c) => c.rOuter + totalSmoothing),
  );
  if (expandedJunctions.length > 0) {
    // 容差 = 膨胀圆多边形的大致弦长（覆盖离散化误差）
    let maxExpandedR = 0;
    for (const c of circles) {
      const r = c.rOuter + totalSmoothing;
      if (r > maxExpandedR) maxExpandedR = r;
    }
    const chordLen = 2 * maxExpandedR * Math.sin(Math.PI / adaptiveSegs);
    // 被第三个膨胀圆覆盖的交点在并集内部，不能拿来修正外壁。
    const visible = expandedJunctions.filter(([x, y]) => !circles.some(({ cx, cy, rOuter }) =>
      (x - cx) ** 2 + (y - cy) ** 2 < (rOuter + totalSmoothing - 1e-8) ** 2));
    outers = outers.map(ring => correctJunctionVertices(ring, visible, chordLen));
  }

  const arcSegments = Math.max(segments, Math.ceil(adaptiveSegs / 2));
  const parts = outers.map(outer => {
    const inset = insetPolygon(outer, totalSmoothing, arcSegments, circles);
    if (inset) return geom2.fromPoints(snapToCircles(inset, circles, adaptiveSegs, totalSmoothing));

    console.warn(
      `[OUTLINE] Inset collapsed (smoothingRadius=${smoothingRadius}). Falling back to no smoothing.`,
    );
    const local = outers.length === 1 ? circles
      : circles.filter(({ cx, cy }) => pointInSplitRing([cx, cy], outer));
    return unionOutlineCircles(local, adaptiveSegs);
  });
  return unionGeom2Parts(parts, 1e6);
}

export function insetGeom2(
  geometry: Geom2,
  distance: number,
  arcSegments: number = 64,
): Geom2 | null {
  if (distance <= 0) {
    return geometry;
  }

  const outlines = toClosedOutlines(geometry);
  if (outlines.length === 0) {
    return null;
  }

  const insetParts = outlines
    .map((outline) => {
      const ccwOutline =
        signedPolygonArea(outline) < 0
          ? ([...outline].reverse() as [number, number][])
          : outline;
      const inset = insetPolygon(ccwOutline, distance, arcSegments);
      return inset ? geom2.fromPoints(inset) : null;
    })
    .filter((item): item is Geom2 => item !== null);

  if (insetParts.length === 0) {
    return null;
  }

  return unionGeom2Parts(insetParts);
}

// 正多边形平行内缩 d 后的顶点沿半径移动 d / cos(π/n)。
// 只恢复这些规则采样点，保留接缝处的非等长弦和连接弧。
function snapToCircles(
  polygon: OutlinePoint[],
  circles: OutlineCircle[],
  segments: number,
  distance: number,
): OutlinePoint[] {
  const step = 2 * Math.PI / segments;
  const loss = distance * (1 / Math.cos(step / 2) - 1);
  const tolerance = 1 / RENDER_CONFIG.steppedGridScale;
  return polygon.map((pt) => {
    for (const { cx, cy, rOuter } of circles) {
      const dx = pt[0] - cx, dy = pt[1] - cy;
      const r = rOuter - loss;
      if (Math.abs(dx) > r + tolerance || Math.abs(dy) > r + tolerance) continue;
      if (Math.abs(Math.hypot(dx, dy) - r) > tolerance) continue;
      const angle = step * Math.round(Math.atan2(dy, dx) / step);
      const x = Math.cos(angle), y = Math.sin(angle);
      if (Math.hypot(dx - r * x, dy - r * y) <= tolerance) return [cx + rOuter * x, cy + rOuter * y];
    }
    return pt;
  });
}

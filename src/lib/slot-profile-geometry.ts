import { ELLIPSE_PROFILE_EXPONENT } from "@/lib/config";
import type { FreeSlot } from "@/types/custom-tray";

export interface SlotProfilePoint {
  x: number;
  y: number;
}

export function ringEdges(ring: readonly SlotProfilePoint[]) {
  return ring.map((a, i) => [a, ring[(i + 1) % ring.length]] as const);
}

export function circleFitsMaterialEdges(
  edges: readonly (readonly [SlotProfilePoint, SlotProfilePoint])[], x: number, y: number, radius: number,
): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(radius) || radius < 0) return false;
  let inside = false;
  const left = x - radius, right = x + radius, bottom = y - radius, top = y + radius;
  for (const [a, b] of edges) {
    if (bottom > Math.max(a.y, b.y) || top < Math.min(a.y, b.y)) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    // 远处的边仍可能与向右的射线相交，判定内外后再跳过距离计算。
    if ((a.y > y) !== (b.y > y) && x < a.x + dx * (y - a.y) / dy) inside = !inside;
    if (left > Math.max(a.x, b.x) || right < Math.min(a.x, b.x)) continue;
    const lengthSquared = dx * dx + dy * dy;
    if (lengthSquared === 0) continue;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / lengthSquared));
    if (Math.hypot(x - (a.x + dx * t), y - (a.y + dy * t)) < radius - 1e-6) return false;
  }
  return inside;
}

export function sampleSlotProfilePoints(
  width: number,
  height: number,
  shape: FreeSlot["shape"] | undefined,
  offset: number,
  steps: number,
  ellipseProfileExponent: number = ELLIPSE_PROFILE_EXPONENT,
): SlotProfilePoint[] {
  const rx = width / 2;
  const ry = height / 2;
  const exponent = shape === "ellipse" ? ellipseProfileExponent : 2;
  const points: SlotProfilePoint[] = [];

  for (let i = 0; i < steps; i += 1) {
    points.push(sampleProfilePoint(rx, ry, exponent, offset, i, steps));
  }

  return points;
}

function sampleProfilePoint(
  rx: number, ry: number, exponent: number, offset: number, i: number, steps: number,
) {
  const theta = (i / steps) * 2 * Math.PI;
  const cosTheta = Math.cos(theta);
  const sinTheta = Math.sin(theta);
  const absCos = Math.abs(cosTheta);
  const absSin = Math.abs(sinTheta);
  let x = rx * Math.sign(cosTheta) * Math.pow(absCos, 2 / exponent);
  let y = ry * Math.sign(sinTheta) * Math.pow(absSin, 2 / exponent);

  if (offset !== 0) {
    const nx =
      rx === 0
        ? 0
        : (Math.sign(x) * Math.pow(Math.abs(x) / rx, exponent - 1)) / rx;
    const ny =
      ry === 0
        ? 0
        : (Math.sign(y) * Math.pow(Math.abs(y) / ry, exponent - 1)) / ry;
    const normalLength = Math.hypot(nx, ny);

    if (normalLength > 0) {
      x += (offset * nx) / normalLength;
      y += (offset * ny) / normalLength;
    }
  }
  return { x, y };
}

/** 保留原多边形的离散极值，包括先平移再累加旋转分量的舍入顺序。 */
export function getSampledProfileBounds(
  width: number, height: number, rotation: number, offset: number, steps: number,
  exponent = ELLIPSE_PROFILE_EXPONENT, center?: SlotProfilePoint,
) {
  const rx = width / 2, ry = height / 2;
  const angle = rotation * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const cx = center?.x ?? 0, cy = center?.y ?? 0;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  function include(i: number) {
    const p = sampleProfilePoint(rx, ry, exponent, offset, i, steps);
    const x = cx + p.x * cos - p.y * sin;
    const y = cy + p.x * sin + p.y * cos;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }

  // 指数趋近 1 时，原采样在坐标轴的浮点误差会被外扩法线放大，保留全量扫描。
  if (exponent >= 2 && offset >= 0 && rx > 0 && ry > 0 && steps % 2 === 0) {
    // 凸轮廓及其法向外扩的投影在切点之间单调，每端只需切点相邻的两个原始顶点。
    const power = (1 + 1 / (exponent - 1)) / 2;
    function includeAxis(u: number, v: number) {
      const scale = Math.max(Math.abs(u), Math.abs(v));
      const theta = Math.atan2(
        Math.sign(v) * (Math.abs(v) / scale) ** power,
        Math.sign(u) * (Math.abs(u) / scale) ** power,
      );
      const i = Math.floor((theta / (2 * Math.PI) + 1) * steps) % steps;
      include(i);
      include((i + 1) % steps);
      include((i + steps / 2) % steps);
      include((i + steps / 2 + 1) % steps);
    }
    includeAxis(rx * cos, -ry * sin);
    includeAxis(rx * sin, ry * cos);
  } else {
    for (let i = 0; i < steps; i++) include(i);
  }
  return { minX, maxX, minY, maxY };
}

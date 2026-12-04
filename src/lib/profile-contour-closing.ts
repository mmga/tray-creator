import { geometries } from "@jscad/modeling";
import {
  area, difference, EndType, FillRule, inflatePaths, JoinType, simplifyPaths, union,
  type Path64,
} from "clipper2-ts";
import { sampleSlotProfilePoints } from "./slot-profile-geometry";
import type { ContouredFootprintSlot } from "./contoured-footprint";

const SCALE = 10_000;
const FINE_ARC_TOLERANCE = 0.003;
const ARC_TOLERANCE = 0.01;
const OUTWARD_ALLOWANCE = 0.03;

function slotPath(slot: ContouredFootprintSlot, margin: number, tolerance: number): Path64 {
  const { width, height, outerOffset, profileExponent } = slot.profile;
  const angle = slot.rotation * Math.PI / 180;
  const cosine = Math.cos(angle), sine = Math.sin(angle);
  for (let count = 128; count <= 4096; count *= 2) {
    const samples = sampleSlotProfilePoints(width, height, slot.shape, outerOffset + margin, count, profileExponent);
    const withinTolerance = samples.every((point, i) => {
      if (!(i % 2)) return true;
      const a = samples[i - 1], b = samples[(i + 1) % count];
      const dx = b.x - a.x, dy = b.y - a.y;
      const length = Math.hypot(dx, dy);
      return length > 0 && Math.abs(dx * (point.y - a.y) - dy * (point.x - a.x)) <= length * tolerance;
    });
    if (withinTolerance) return samples.filter((_, i) => i % 2 === 0).map(({ x, y }) => ({
      x: Math.round(SCALE * (slot.cx + cosine * x - sine * y)),
      y: Math.round(SCALE * (slot.cy + sine * x + cosine * y)),
    }));
  }
  throw new Error("槽形采样未达到轮廓精度");
}

function hasFold(path: Path64) {
  const seen = new Set<string>();
  return path.some((point, i) => {
    const key = `${point.x},${point.y}`;
    if (seen.has(key)) return true;
    seen.add(key);
    const a = path.at(i - 1)!, b = path[(i + 1) % path.length];
    const ax = point.x - a.x, ay = point.y - a.y;
    const bx = b.x - point.x, by = b.y - point.y;
    return Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)) > 2 * Math.PI / 3;
  });
}

export function closeProfileContour(slots: readonly ContouredFootprintSlot[], margin: number, radius: number) {
  const merge = (paths: Path64[]) => union(paths, FillRule.NonZero);
  const buffer = (paths: Path64[], delta: number, tolerance: number) =>
    inflatePaths(paths, delta * SCALE, JoinType.Round, EndType.Polygon, 2, tolerance * SCALE);
  // 内缩和圆弧离散会消耗边距。给数值误差留出预算，并用更密的槽轮廓复核。
  const profiles = (tolerance: number) => slots.flatMap(slot => {
    const recorded = slotPath(slot, margin, tolerance);
    // 零外扩时，三维挖槽走标准椭圆，需要同时覆盖记录的超椭圆。
    return slot.shape === "ellipse" && slot.profile.outerOffset === 0
      ? [recorded, slotPath({ ...slot, profile: { ...slot.profile, profileExponent: 2 } }, margin, tolerance)]
      : [recorded];
  });
  const protectedArea = merge(profiles(ARC_TOLERANCE / 4));
  // 优先构造细分轮廓，遇到贴合退化时沿用原精度的校验路径。
  for (const tolerance of [FINE_ARC_TOLERANCE, ARC_TOLERANCE, ARC_TOLERANCE / 2]) {
    const base = merge(profiles(tolerance));
    const expanded = merge(buffer(base, radius, tolerance));
    const inset = buffer(expanded, -Math.max(0, radius - OUTWARD_ALLOWANCE), tolerance);
    const paths = merge(simplifyPaths(inset, tolerance * SCALE, true));
    if (!paths.length || paths.some(path => path.length < 3 || !area(path) || hasFold(path))) continue;
    // 排除只靠容差连接的尖端或极窄桥。
    if (buffer(paths, -OUTWARD_ALLOWANCE, tolerance).filter(path => area(path) > 0).length !==
        paths.filter(path => area(path) > 0).length) continue;
    if (difference(protectedArea, paths, FillRule.NonZero).some(path => Math.abs(area(path)) > 1)) continue;
    return geometries.geom2.create(paths.flatMap(path => path.map<[[number, number], [number, number]]>((a, i) => {
      const b = path[(i + 1) % path.length];
      return [[a.x / SCALE, a.y / SCALE], [b.x / SCALE, b.y / SCALE]];
    })));
  }
  return null;
}

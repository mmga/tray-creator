import { geometries, primitives } from "@jscad/modeling";
import type { MagnetHoleLayout } from "@/types/magnet-post-hole";
import { createProjectedMagnetPostHolePlan, type MagnetPostHoleTarget } from "./base-hole-construction-plan";
import { RENDER_CONFIG } from "./config";
import { circleFitsMaterialEdges, sampleSlotProfilePoints, type SlotProfilePoint } from "./slot-profile-geometry";
import type { TrayBodyProfile } from "./tray-body-profiles";
import type { ConstructedContouredFootprint } from "./contoured-footprint";
import type { FlatTrayGroove } from "./flat-tray-construction";

type Ring = readonly SlotProfilePoint[];

function ringEdges(ring: Ring) {
  return ring.map((a, i) => [a, ring[(i + 1) % ring.length]] as const);
}

type Edges = ReturnType<typeof ringEdges>;

function profileRing({ width, depth, radius }: TrayBodyProfile): Ring {
  return geometries.geom2.toOutlines(primitives.roundedRectangle({
    size: [width, depth], roundRadius: radius, segments: RENDER_CONFIG.cornerSegments,
  }))[0].map(([x, y]) => ({ x, y }));
}

export function profileMaterial(profiles: readonly TrayBodyProfile[]): MagnetPostHoleTarget["containsMaterial"] {
  const rings = profiles.map(profileRing);
  const base = ringEdges(rings[0]);
  const cache = new Map<number, Edges>();
  const sectionAt = (z: number) => {
    const cached = cache.get(z);
    if (cached) return cached;
    const index = profiles.findIndex((profile) => profile.z >= z - 1e-6);
    if (index < 0) return [];
    if (index === 0) return base;
    const lower = profiles[index - 1];
    const fraction = (z - lower.z) / (profiles[index].z - lower.z);
    const section = ringEdges(rings[index - 1].map((point, i) => ({
      x: point.x + (rings[index][i].x - point.x) * fraction,
      y: point.y + (rings[index][i].y - point.y) * fraction,
    })));
    cache.set(z, section);
    return section;
  };
  return (x, y, radius, bottom, top) => {
    const fits = (z: number) => circleFitsMaterialEdges(sectionAt(z), x, y, radius);
    return bottom >= profiles[0].z - 1e-6 && top <= profiles[profiles.length - 1].z + 1e-6 &&
      fits(bottom) && fits(top) && profiles.every(({ z }) => z <= bottom || z >= top || fits(z));
  };
}

function grooveOpening(groove: FlatTrayGroove, profiles: Map<string, Edges>): MagnetPostHoleTarget["containsOpening"] {
  const { cx, cy, rotation, shape, width, height, outerOffset, profileExponent } = groove;
  if (shape === "rectangle") return (x, y, radius) =>
    Math.abs(x - cx) + radius <= width / 2 + 1e-6 &&
    Math.abs(y - cy) + radius <= height / 2 + 1e-6;
  const exponent = outerOffset > 0 ? profileExponent : 2;
  const key = [shape, width, height, outerOffset, exponent].join(":");
  let edges = profiles.get(key);
  if (!edges) {
    edges = ringEdges(sampleSlotProfilePoints(width, height, shape, outerOffset, RENDER_CONFIG.cylinderSegments, exponent));
    profiles.set(key, edges);
  }
  const angle = rotation * Math.PI / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return (x, y, radius) => circleFitsMaterialEdges(edges, (x - cx) * cos + (y - cy) * sin,
    -(x - cx) * sin + (y - cy) * cos, radius);
}

export function planFlatMagnetPostHoles(input: {
  layout: MagnetHoleLayout;
  owner: string;
  openings: readonly { id: string; groove: FlatTrayGroove }[];
  profiles: readonly TrayBodyProfile[];
  contoured?: ConstructedContouredFootprint;
}) {
  const material = profileMaterial(input.profiles);
  // 单次规划复用局部轮廓，槽位的平移和旋转仍分别计算。
  const openings = new Map<string, Edges>();
  const bodies = input.contoured?.bodies.map(body => body.outlines.flatMap(ringEdges));
  const bounds = input.contoured?.bounds;
  const centerX = bounds ? (bounds.minX + bounds.maxX) / 2 : 0;
  const centerY = bounds ? (bounds.minY + bounds.maxY) / 2 : 0;
  const targets: MagnetPostHoleTarget[] = input.openings.map(({ id, groove }) => {
    const bodyIndex = input.contoured?.bodies.findIndex((body) => body.slotIds.includes(id)) ?? -1;
    const body = bodies?.[bodyIndex];
    return {
      id, x: groove.cx, y: groove.cy, rotation: groove.rotation, floorHeight: groove.bottom,
      partId: String(bodyIndex),
      containsOpening: grooveOpening(groove, openings),
      containsMaterial: input.contoured
        ? (x, y, radius, bottom) => bottom >= -1e-6 &&
          body !== undefined && circleFitsMaterialEdges(body, x + centerX, y + centerY, radius)
        : material,
    };
  });
  return createProjectedMagnetPostHolePlan(input.layout, input.owner, targets);
}

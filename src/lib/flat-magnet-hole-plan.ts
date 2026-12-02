import { geometries, primitives } from "@jscad/modeling";
import type { MagnetHoleLayout } from "@/types/magnet-post-hole";
import { createProjectedMagnetPostHolePlan, type MagnetPostHoleTarget } from "./base-hole-construction-plan";
import { RENDER_CONFIG } from "./config";
import { sampleSlotProfilePoints } from "./slot-profile-geometry";
import type { TrayBodyProfile } from "./tray-body-profiles";
import type { ConstructedContouredFootprint } from "./contoured-footprint";
import type { FlatTrayGroove } from "./flat-tray-construction";

type Point = { x: number; y: number };
type Ring = readonly Point[];

export function circleFitsMaterialEdges(edges: readonly (readonly [Point, Point])[], x: number, y: number, radius: number): boolean {
  let inside = false;
  for (const [a, b] of edges) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lengthSquared = dx * dx + dy * dy;
      if (lengthSquared === 0) continue;
      if ((a.y > y) !== (b.y > y) && x < a.x + dx * (y - a.y) / dy) inside = !inside;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / lengthSquared));
      if (Math.hypot(x - (a.x + dx * t), y - (a.y + dy * t)) < radius - 1e-6) return false;
  }
  return inside;
}

function circleFitsMaterialRings(rings: readonly Ring[], x: number, y: number, radius: number): boolean {
  return circleFitsMaterialEdges(rings.flatMap((ring) =>
    ring.map((a, index) => [a, ring[(index + 1) % ring.length]] as const)), x, y, radius);
}

function profileRing({ width, depth, radius }: TrayBodyProfile): Ring {
  return geometries.geom2.toOutlines(primitives.roundedRectangle({
    size: [width, depth], roundRadius: radius, segments: RENDER_CONFIG.cornerSegments,
  }))[0].map(([x, y]) => ({ x, y }));
}

function profileMaterial(profiles: readonly TrayBodyProfile[]): MagnetPostHoleTarget["containsMaterial"] {
  const rings = profiles.map(profileRing);
  const cache = new Map<number, Ring>();
  const sectionAt = (z: number) => {
    const cached = cache.get(z);
    if (cached) return cached;
    const index = profiles.findIndex((profile) => profile.z >= z - 1e-6);
    if (index < 0) return [];
    if (index === 0) return rings[0];
    const lower = profiles[index - 1];
    const fraction = (z - lower.z) / (profiles[index].z - lower.z);
    const section = rings[index - 1].map((point, i) => ({
      x: point.x + (rings[index][i].x - point.x) * fraction,
      y: point.y + (rings[index][i].y - point.y) * fraction,
    }));
    cache.set(z, section);
    return section;
  };
  return (x, y, radius, bottom, top) =>
    bottom >= profiles[0].z - 1e-6 && top <= profiles[profiles.length - 1].z + 1e-6 &&
    [bottom, top, ...profiles.filter(({ z }) => z > bottom && z < top).map(({ z }) => z)]
      .every((z) => circleFitsMaterialRings([sectionAt(z)], x, y, radius));
}

function grooveOpening(groove: FlatTrayGroove): MagnetPostHoleTarget["containsOpening"] {
  const { cx, cy, rotation, shape, width, height, outerOffset, profileExponent } = groove;
  if (shape === "rectangle") return (x, y, radius) =>
    Math.abs(x - cx) + radius <= width / 2 + 1e-6 &&
    Math.abs(y - cy) + radius <= height / 2 + 1e-6;
  const ring = sampleSlotProfilePoints(width, height, shape, outerOffset, RENDER_CONFIG.cylinderSegments,
    outerOffset > 0 ? profileExponent : 2);
  const angle = rotation * Math.PI / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return (x, y, radius) => circleFitsMaterialRings([ring], (x - cx) * cos + (y - cy) * sin,
    -(x - cx) * sin + (y - cy) * cos, radius);
}

export function planFlatMagnetPostHoles(input: {
  layout: MagnetHoleLayout;
  owner: "grid" | "custom";
  openings: readonly { id: string; groove: FlatTrayGroove }[];
  profiles: readonly TrayBodyProfile[];
  contoured?: ConstructedContouredFootprint;
}) {
  const material = profileMaterial(input.profiles);
  const bounds = input.contoured?.bounds;
  const centerX = bounds ? (bounds.minX + bounds.maxX) / 2 : 0;
  const centerY = bounds ? (bounds.minY + bounds.maxY) / 2 : 0;
  const targets: MagnetPostHoleTarget[] = input.openings.map(({ id, groove }) => {
    const bodyIndex = input.contoured?.bodies.findIndex((body) => body.slotIds.includes(id)) ?? -1;
    const body = input.contoured?.bodies[bodyIndex];
    return {
      id, x: groove.cx, y: groove.cy, rotation: groove.rotation, floorHeight: groove.bottom,
      partId: String(bodyIndex),
      containsOpening: grooveOpening(groove),
      containsMaterial: input.contoured
        ? (x, y, radius, bottom) => bottom >= -1e-6 &&
          body !== undefined && circleFitsMaterialRings(body.outlines, x + centerX, y + centerY, radius)
        : material,
    };
  });
  return createProjectedMagnetPostHolePlan(input.layout, input.owner, targets);
}

import type { MagnetHoleLayout } from "@/types/magnet-post-hole";
import type { SlotPositionUpdate, SymmetryInsertSlot } from "./layout-symmetry";
import type { IdFactory } from "./model-ports";
import { getMagnetPatternForTarget } from "./magnet-post-hole-layout";
import { mirrorMagnetPlacements } from "./custom-bottom-hollowing";

type SlotPose = { id: string; x: number; y: number; rotation: number };

export function pruneMagnetHoleTargets(layout: MagnetHoleLayout | undefined, validIds: Iterable<string>) {
  if (!layout) return undefined;
  const valid = new Set(validIds);
  const entries = Object.entries(layout.overridesByTargetId);
  const kept = entries.filter(([id]) => valid.has(id));
  return kept.length === entries.length ? layout : { ...layout, overridesByTargetId: Object.fromEntries(kept) };
}

export function applyMagnetHoleSlotMirrors(
  layout: MagnetHoleLayout | undefined,
  before: readonly SlotPose[],
  after: readonly SlotPose[],
  updates: readonly SlotPositionUpdate[],
) {
  if (!layout || !updates.some(({ mirror }) => mirror)) return layout;
  const overrides = new Map(Object.entries(layout.overridesByTargetId));
  for (const { id, mirror } of updates) {
    if (!mirror) continue;
    const source = before.find((slot) => slot.id === id);
    const target = after.find((slot) => slot.id === id);
    if (!source || !target) continue;
    const pattern = getMagnetPatternForTarget(layout, id);
    const transformed = mirrorMagnetPlacements({
      source, target, placements: pattern.holes, ...mirror, idFactory: { createId: () => "" },
    });
    overrides.set(id, { ...pattern, holes: pattern.holes.map((hole, index) => ({
      ...hole, offsetX: transformed[index].offsetX, offsetY: transformed[index].offsetY,
    })) });
  }
  return { ...layout, overridesByTargetId: Object.fromEntries(overrides) };
}

export function copyMagnetHoleSlotPatterns(
  layout: MagnetHoleLayout | undefined,
  sourceSlots: readonly SlotPose[],
  targetSlots: readonly (SlotPose | undefined)[],
  copies: readonly Pick<SymmetryInsertSlot, "sourceSlotId" | "mirror">[],
  idFactory: IdFactory,
) {
  if (!layout) return undefined;
  const overrides = new Map(Object.entries(layout.overridesByTargetId));
  copies.forEach(({ sourceSlotId, mirror }, index) => {
    const source = sourceSlots.find(({ id }) => id === sourceSlotId);
    const target = targetSlots[index];
    if (!source || !target) return;
    const pattern = getMagnetPatternForTarget(layout, source.id);
    const transformed = mirror ? mirrorMagnetPlacements({
      source, target, placements: pattern.holes, ...mirror, idFactory,
    }) : pattern.holes.map((hole) => ({ ...hole, id: idFactory.createId() }));
    overrides.set(target.id, { ...pattern, holes: pattern.holes.map((hole, i) => ({ ...hole, ...transformed[i] })) });
  });
  return { ...layout, overridesByTargetId: Object.fromEntries(overrides) };
}

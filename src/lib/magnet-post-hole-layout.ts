import { MAGNET_POST_HOLE_LIMITS } from "@/lib/base-hole-config";
import type {
  MagnetHoleLayout, MagnetHoleLayoutIssue, MagnetPatternSnapshot,
} from "@/types/magnet-post-hole";

export const MAGNET_POST_HOLE_MIN_SIDE_WALL = 0.6;

export function createMagnetHoleKey(ownerId: string, targetId: string, holeId: string): string {
  return JSON.stringify([ownerId, targetId, holeId]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function containsMagnetHoleLayoutFields(params: unknown): boolean {
  if (!isRecord(params)) return false;
  const hasLayout = (value: unknown) => isRecord(value) && value.magnetPostHoles !== undefined;
  return hasLayout(params) || params.magnetPostHolesEnabled !== undefined ||
    hasLayout(params.bottomHollowing) || (Array.isArray(params.trays) && params.trays.some(hasLayout));
}

function isSize(value: unknown, key: keyof typeof MAGNET_POST_HOLE_LIMITS): boolean {
  const { min, max } = MAGNET_POST_HOLE_LIMITS[key];
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

export function validateMagnetPattern(
  value: unknown,
  targetId?: string,
): MagnetHoleLayoutIssue | undefined {
  if (!isRecord(value) || !isSize(value.diameter, "diameter") ||
      !isSize(value.depth, "depth") || !Array.isArray(value.holes)) {
    return { code: "invalid-pattern", targetId };
  }
  const seen = new Set<string>();
  for (const [holeIndex, hole] of value.holes.entries()) {
    if (!isRecord(hole) || typeof hole.id !== "string" || !hole.id.trim() ||
        typeof hole.offsetX !== "number" || !Number.isFinite(hole.offsetX) ||
        typeof hole.offsetY !== "number" || !Number.isFinite(hole.offsetY) ||
        (hole.diameter !== undefined && !isSize(hole.diameter, "diameter")) ||
        (hole.depth !== undefined && !isSize(hole.depth, "depth"))) {
      return { code: "invalid-hole", targetId, holeIndex };
    }
    if (seen.has(hole.id)) return { code: "duplicate-hole-id", targetId, holeIndex };
    seen.add(hole.id);
  }
}

export function validateMagnetHoleLayout(value: unknown): MagnetHoleLayoutIssue | undefined {
  if (!isRecord(value) || value.schemaVersion !== 1 || !isRecord(value.overridesByTargetId)) {
    return { code: "invalid-layout" };
  }
  const defaultIssue = validateMagnetPattern(value.defaultPattern);
  if (defaultIssue) return defaultIssue;
  for (const [targetId, pattern] of Object.entries(value.overridesByTargetId)) {
    if (!targetId.trim()) return { code: "invalid-layout", targetId };
    const issue = validateMagnetPattern(pattern, targetId);
    if (issue) return issue;
  }
}

export function isMagnetHoleLayout(value: unknown): value is MagnetHoleLayout {
  return validateMagnetHoleLayout(value) === undefined;
}

export function getMagnetPatternForTarget(layout: MagnetHoleLayout, targetId: string): MagnetPatternSnapshot {
  return Object.hasOwn(layout.overridesByTargetId, targetId)
    ? layout.overridesByTargetId[targetId]
    : layout.defaultPattern;
}

export function resolveMagnetPatternHoles(pattern: MagnetPatternSnapshot) {
  return pattern.holes.map((hole) => ({
    ...hole,
    diameter: hole.diameter ?? pattern.diameter,
    depth: hole.depth ?? pattern.depth,
  }));
}

type MagnetLayoutEdit =
  | { kind: "replace"; pattern: MagnetPatternSnapshot; updateDefault?: boolean }
  | { kind: "append"; pattern: MagnetPatternSnapshot }
  | { kind: "clear" }
  | { kind: "restore" };

function appendMagnetPattern(existing: MagnetPatternSnapshot, added: MagnetPatternSnapshot): MagnetPatternSnapshot {
  const used = new Set(existing.holes.map(({ id }) => id));
  let next = 1;
  const addedHoles = resolveMagnetPatternHoles(added).map((hole) => {
    let id: string;
    do { id = `appended-${next++}`; } while (used.has(id) || id === hole.id);
    used.add(id);
    return { ...hole, id };
  });
  return { ...existing, holes: [...existing.holes, ...addedHoles] };
}

export function editMagnetHoleLayout(
  layout: MagnetHoleLayout,
  allTargetIds: readonly string[],
  targetIds: readonly string[],
  edit: MagnetLayoutEdit,
): MagnetHoleLayout {
  const known = new Set(allTargetIds);
  const selected = new Set(targetIds);
  if ([...selected].some((id) => !known.has(id))) throw new Error("孔位编辑目标已不存在");
  if (!selected.size || (edit.kind === "append" && !edit.pattern.holes.length)) return layout;
  const overridesById = layout.overridesByTargetId;
  if (edit.kind === "restore" && targetIds.every((id) => !Object.hasOwn(overridesById, id))) return layout;
  if (edit.kind === "clear" && targetIds.every((id) =>
    Object.hasOwn(overridesById, id) && !overridesById[id].holes.length)) return layout;
  const overrides = new Map(Object.entries(layout.overridesByTargetId));
  let defaultPattern = layout.defaultPattern;
  if (edit.kind === "replace" && edit.updateDefault) {
    for (const id of known) {
      if (!selected.has(id) && !overrides.has(id)) overrides.set(id, layout.defaultPattern);
    }
    defaultPattern = structuredClone(edit.pattern);
  }
  for (const id of selected) {
    const existing = getMagnetPatternForTarget(layout, id);
    switch (edit.kind) {
      case "restore": overrides.delete(id); break;
      case "clear": overrides.set(id, { ...existing, holes: [] }); break;
      case "append": overrides.set(id, appendMagnetPattern(existing, edit.pattern)); break;
      case "replace":
        if (edit.updateDefault) overrides.delete(id);
        else overrides.set(id, structuredClone(edit.pattern));
        break;
    }
  }
  return { ...layout, defaultPattern, overridesByTargetId: Object.fromEntries(overrides) };
}

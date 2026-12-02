import { MAGNET_POST_HOLE_LIMITS } from "@/lib/base-hole-config";
import type { MagnetHoleLayout, MagnetHoleLayoutIssue } from "@/types/magnet-post-hole";

export const MAGNET_POST_HOLE_MIN_SIDE_WALL = 0.6;

export function createMagnetHoleKey(ownerId: string, targetId: string, holeId: string): string {
  return JSON.stringify([ownerId, targetId, holeId]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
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

import {
  BASE_HOLE_CONFIG,
  getBaseHoleMinBaseThickness,
  getBaseHolePreset,
} from "@/lib/config";
import {
  MAGNET_POST_HOLE_BOTTOM_WALL,
  resolveMagneticBaseHolePreset,
} from "@/lib/base-hole-config";
import type {
  BaseHoleParams,
  BaseHolePresetKey,
  BaseHoleStructure,
} from "@/types/tray";
import type { MagnetHoleLayout } from "@/types/magnet-post-hole";
import {
  createMagnetHoleKey, getMagnetPatternForTarget, resolveMagnetPatternHoles,
  MAGNET_POST_HOLE_MIN_SIDE_WALL, validateMagnetHoleLayout,
} from "./magnet-post-hole-layout";

export const MAGNETIC_BASE_HOLE_MIN_SIDE_WALL = 0.6;

export interface BaseHoleProjectedSlot {
  readonly id: string;
  readonly shape: "circle" | "ellipse" | "rectangle";
  readonly nominalWidth: number;
  readonly nominalHeight: number;
  readonly finalWidth: number;
  readonly finalHeight: number;
  readonly x: number;
  readonly y: number;
  readonly floorHeight: number;
  readonly rotation?: number;
  readonly magneticHoleCenters?: readonly { x: number; y: number }[];
  readonly containsExpandedHole: (radius: number, hole: MagneticBaseHoleCutInstruction) => boolean;
}

export interface BaseHoleFitViolation {
  readonly kind: "magnetic-base-hole-fit" | "magnet-post-hole-fit";
  readonly slotIds: readonly string[];
  readonly message: string;
  readonly holeIds?: readonly string[];
  readonly code?: "invalid-layout" | "opening" | "bottom-wall" | "side-wall" | "hole-spacing";
}

export interface MagneticBaseHoleCutInstruction {
  readonly kind: "magnetic-base-hole";
  readonly slotId: string;
  readonly x: number;
  readonly y: number;
  readonly floorHeight: number;
  readonly preset: BaseHolePresetKey;
  readonly diameter: number;
  readonly depth: number;
  readonly topWall: number;
  readonly bottom: number;
  readonly top: number;
}

export interface MagnetPostHoleCutInstruction {
  readonly kind: "magnet-post-hole";
  readonly slotId: string;
  readonly x: number;
  readonly y: number;
  readonly floorHeight: number;
  readonly diameter: number;
  readonly depth: number;
  readonly bottom: number;
  readonly top: number;
}

export interface ProjectedMagnetPostHole extends MagnetPostHoleCutInstruction {
  readonly holeId: string;
  readonly targetId: string;
  readonly ownerId: string;
}

export interface MagnetPostHoleTarget extends Pick<BaseHoleProjectedSlot, "id" | "x" | "y" | "rotation" | "floorHeight"> {
  readonly partId: string;
  readonly openingError?: string;
  readonly containsOpening: (x: number, y: number, radius: number) => boolean;
  readonly containsMaterial: (x: number, y: number, radius: number, bottom: number, top: number) => boolean;
}

export function projectMagnetPostHoles(
  layout: MagnetHoleLayout,
  ownerId: string,
  slots: readonly Pick<BaseHoleProjectedSlot, "id" | "x" | "y" | "rotation" | "floorHeight">[],
): ProjectedMagnetPostHole[] {
  return slots.flatMap((slot) => {
    const radians = (slot.rotation ?? 0) * Math.PI / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    return resolveMagnetPatternHoles(getMagnetPatternForTarget(layout, slot.id))
      .map(({ id, diameter, depth, offsetX, offsetY }) => ({
        kind: "magnet-post-hole",
        holeId: createMagnetHoleKey(ownerId, slot.id, id),
        targetId: slot.id,
        ownerId,
        slotId: slot.id,
        x: slot.x + cos * offsetX - sin * offsetY,
        y: slot.y + sin * offsetX + cos * offsetY,
        floorHeight: slot.floorHeight,
        diameter,
        depth,
        bottom: slot.floorHeight - depth,
        top: slot.floorHeight,
      }));
  });
}

export type BaseHoleCutInstruction =
  | MagneticBaseHoleCutInstruction
  | MagnetPostHoleCutInstruction
  | ProjectedMagnetPostHole;

export function getBaseHoleCutLength(instruction: BaseHoleCutInstruction): number {
  // 新盲孔只向孔口侧延伸布尔余量，保留设计底壁与旧模型几何。
  return instruction.top - instruction.bottom + ("holeId" in instruction ? 0.02 : 0);
}

export interface BaseHoleConstructionPlan {
  readonly structure: BaseHoleStructure;
  readonly supportingThickness: number;
  readonly instructions: readonly BaseHoleCutInstruction[];
  readonly resolvedMagneticPresets: readonly BaseHolePresetKey[];
  readonly violations: readonly BaseHoleFitViolation[];
  readonly blocked: boolean;
}

export function getRequiredBaseHoleSupportingThickness(
  params: Pick<BaseHoleParams, "baseHoleStructure" | "magnetPostHoleDepth">,
): number {
  if (params.baseHoleStructure === "magnetic-base-hole") {
    return Math.max(
      getBaseHoleMinBaseThickness("25"),
      getBaseHoleMinBaseThickness("40"),
    );
  }
  if (params.baseHoleStructure === "magnet-post-hole") {
    return params.magnetPostHoleDepth + MAGNET_POST_HOLE_BOTTOM_WALL;
  }
  return 0;
}

function* findCloseHolePairs(
  holes: readonly BaseHoleCutInstruction[],
  wall: number,
): Generator<[number, number]> {
  const byX = holes.map((_, i) => i).sort((a, b) => holes[a].x - holes[b].x);
  const maxRadius = holes.reduce((max, hole) => Math.max(max, hole.diameter / 2), 0);
  for (const [index, i] of byX.entries()) {
    const left = holes[i];
    for (let next = index + 1; next < byX.length; next++) {
      const j = byX[next];
      const right = holes[j];
      const dx = right.x - left.x;
      // 只在最宽的孔也不可能相交时停止，避免跳过后方的异径孔。
      if (dx >= left.diameter / 2 + maxRadius + wall) break;
      const minimum = (left.diameter + right.diameter) / 2 + wall;
      const dy = right.y - left.y;
      if (Math.abs(dy) >= minimum || dx >= minimum) continue;
      if (left.bottom < right.top - 1e-6 && right.bottom < left.top - 1e-6 &&
          Math.hypot(dx, dy) < minimum - 1e-6) yield [i, j];
    }
  }
}

/** 各模式提供实际安装面与材料查询，共享计划负责孔间距和底壁。 */
export function createProjectedMagnetPostHolePlan(
  layout: MagnetHoleLayout,
  ownerId: string,
  targets: readonly MagnetPostHoleTarget[],
): BaseHoleConstructionPlan {
  const violations: BaseHoleFitViolation[] = [];
  const issue = validateMagnetHoleLayout(layout);
  const instructions = issue ? [] : projectMagnetPostHoles(layout, ownerId, targets);
  const targetById = new Map(targets.map((target) => [target.id, target]));
  let supportingThickness = 0;
  if (issue) {
    violations.push({ kind: "magnet-post-hole-fit", code: "invalid-layout",
      slotIds: issue.targetId === undefined ? [] : [issue.targetId], message: "磁铁桩孔布局无效" });
  }
  for (const hole of instructions) {
    const target = targetById.get(hole.slotId)!;
    const radius = hole.diameter / 2;
    const supportBottom = hole.bottom - MAGNET_POST_HOLE_BOTTOM_WALL;
    supportingThickness = Math.max(supportingThickness, hole.depth + MAGNET_POST_HOLE_BOTTOM_WALL);
    const raise = (code: BaseHoleFitViolation["code"], message: string) => violations.push({
      kind: "magnet-post-hole-fit", slotIds: [hole.slotId], holeIds: [hole.holeId], code, message,
    });
    if (!target.containsOpening(hole.x, hole.y, radius)) {
      raise("opening", target.openingError ?? "磁铁桩孔孔口超出实际安装面");
    } else if (!target.containsMaterial(hole.x, hole.y, radius, supportBottom, hole.bottom)) {
      raise("bottom-wall", `磁铁桩孔需要至少 ${MAGNET_POST_HOLE_BOTTOM_WALL} mm 底壁`);
    } else if (!target.containsMaterial(hole.x, hole.y, radius + MAGNET_POST_HOLE_MIN_SIDE_WALL, hole.bottom, hole.top)) {
      raise("side-wall", `磁铁桩孔需要至少 ${MAGNET_POST_HOLE_MIN_SIDE_WALL} mm 侧壁`);
    }
  }
  for (const [i, j] of findCloseHolePairs(instructions, MAGNET_POST_HOLE_MIN_SIDE_WALL)) {
    const left = instructions[i];
    const right = instructions[j];
    if (targetById.get(left.slotId)?.partId !== targetById.get(right.slotId)?.partId) continue;
    violations.push({ kind: "magnet-post-hole-fit", code: "hole-spacing",
      slotIds: [...new Set([left.slotId, right.slotId])], holeIds: [left.holeId, right.holeId],
      message: `磁铁桩孔之间需要至少 ${MAGNET_POST_HOLE_MIN_SIDE_WALL} mm 隔墙` });
  }
  return { structure: "magnet-post-hole", supportingThickness, instructions, resolvedMagneticPresets: [],
    violations, blocked: violations.length > 0 };
}

function buildMagneticInstructions(
  params: BaseHoleParams,
  slots: readonly BaseHoleProjectedSlot[],
): MagneticBaseHoleCutInstruction[] {
  return slots.flatMap((slot) => {
    const preset = resolveMagneticBaseHolePreset(
      slot.shape,
      slot.nominalWidth,
      slot.nominalHeight,
      params.smallBaseHoleSize,
    );
    const { diameter, depth } = getBaseHolePreset(preset);
    const top = slot.floorHeight - BASE_HOLE_CONFIG.topWall;
    return (slot.magneticHoleCenters ?? [slot]).map(({ x, y }): MagneticBaseHoleCutInstruction => ({
      kind: "magnetic-base-hole",
      slotId: slot.id,
      x,
      y,
      floorHeight: slot.floorHeight,
      preset,
      diameter,
      depth,
      topWall: BASE_HOLE_CONFIG.topWall,
      bottom: top - depth,
      top,
    }));
  });
}

function validateMagneticInstructions(
  slots: readonly BaseHoleProjectedSlot[],
  instructions: readonly MagneticBaseHoleCutInstruction[],
): BaseHoleFitViolation[] {
  const slotById = new Map(slots.map((slot) => [slot.id, slot]));
  const violations: BaseHoleFitViolation[] = [];

  for (const instruction of instructions) {
    const slot = slotById.get(instruction.slotId)!;
    const { minBottomWall } = getBaseHolePreset(instruction.preset);
    if (!Number.isFinite(instruction.bottom) || instruction.bottom < minBottomWall - 1e-6) {
      violations.push({
        kind: "magnetic-base-hole-fit", code: "bottom-wall", slotIds: [slot.id],
        message: `磁吸孔需要至少 ${minBottomWall} mm 底壁`,
      });
    }
    const radius = instruction.diameter / 2 + MAGNETIC_BASE_HOLE_MIN_SIDE_WALL;
    if (!slot.containsExpandedHole(radius, instruction)) {
      violations.push({
        kind: "magnetic-base-hole-fit",
        slotIds: [slot.id],
        message: `磁吸孔周围无法保留 ${MAGNETIC_BASE_HOLE_MIN_SIDE_WALL}mm 侧壁`,
      });
    }
  }

  // 磁吸孔沿用切割指令顺序展示问题，仅对实际冲突排序。
  const conflicts: [number, number][] = [];
  for (const [i, j] of findCloseHolePairs(instructions, MAGNETIC_BASE_HOLE_MIN_SIDE_WALL)) {
    conflicts.push(i < j ? [i, j] : [j, i]);
  }
  conflicts.sort(([a, b], [c, d]) => a - c || b - d);
  for (const [i, j] of conflicts) {
    const left = instructions[i];
    const right = instructions[j];
    violations.push({
      kind: "magnetic-base-hole-fit",
      slotIds: left.slotId === right.slotId ? [left.slotId] : [left.slotId, right.slotId],
      message: left.slotId === right.slotId
        ? `两片铁片之间无法保留 ${MAGNETIC_BASE_HOLE_MIN_SIDE_WALL}mm 隔墙，请关闭双铁片或换用更小的铁片`
        : `相邻磁吸孔之间无法保留 ${MAGNETIC_BASE_HOLE_MIN_SIDE_WALL}mm 隔墙`,
    });
  }
  return violations;
}

function buildPostInstructions(
  params: BaseHoleParams,
  slots: readonly BaseHoleProjectedSlot[],
): MagnetPostHoleCutInstruction[] {
  return slots.map((slot) => ({
    kind: "magnet-post-hole",
    slotId: slot.id,
    x: slot.x,
    y: slot.y,
    floorHeight: slot.floorHeight,
    diameter: params.magnetPostHoleDiameter,
    depth: params.magnetPostHoleDepth,
    bottom: slot.floorHeight - params.magnetPostHoleDepth,
    top: slot.floorHeight,
  }));
}

function validatePostInstructions(
  slots: readonly BaseHoleProjectedSlot[],
  instructions: readonly MagnetPostHoleCutInstruction[],
): BaseHoleFitViolation[] {
  const slotById = new Map(slots.map((slot) => [slot.id, slot]));
  return instructions.flatMap((instruction) => {
    const slot = slotById.get(instruction.slotId)!;
    const shortestSide = Math.min(slot.finalWidth, slot.finalHeight);
    return instruction.diameter > shortestSide + 1e-6
      ? [{
          kind: "magnet-post-hole-fit" as const,
          slotIds: [slot.id],
          message: `磁铁桩孔直径 ${instruction.diameter}mm 超过槽位最短成品尺寸 ${shortestSide.toFixed(1)}mm`,
        }]
      : [];
  });
}

export function createBaseHoleConstructionPlan(
  params: BaseHoleParams,
  slots: readonly BaseHoleProjectedSlot[],
): BaseHoleConstructionPlan {
  const supportingThickness = getRequiredBaseHoleSupportingThickness(params);
  if (params.baseHoleStructure === "none") {
    return {
      structure: "none",
      supportingThickness,
      instructions: [],
      resolvedMagneticPresets: [],
      violations: [],
      blocked: false,
    };
  }

  if (params.baseHoleStructure === "magnet-post-hole") {
    const instructions = buildPostInstructions(params, slots);
    const violations = validatePostInstructions(slots, instructions);
    return {
      structure: params.baseHoleStructure,
      supportingThickness,
      instructions,
      resolvedMagneticPresets: [],
      violations,
      blocked: violations.length > 0,
    };
  }

  const instructions = buildMagneticInstructions(params, slots);
  const violations = validateMagneticInstructions(slots, instructions);
  const resolvedMagneticPresets = [...new Set(
    instructions.map((instruction) => instruction.preset),
  )].sort();
  return {
    structure: params.baseHoleStructure,
    supportingThickness,
    instructions,
    resolvedMagneticPresets: resolvedMagneticPresets.length > 0
      ? resolvedMagneticPresets
      : [BASE_HOLE_CONFIG.defaultPreset],
    violations,
    blocked: violations.length > 0,
  };
}

export function getBaseHoleFitBlockingReason(
  violations: readonly BaseHoleFitViolation[],
): string | null {
  if (violations.length === 0) return null;
  const remaining = violations.length - 1;
  return `底板孔位不适配：${violations[0].message}${remaining > 0 ? `（另有 ${remaining} 项）` : ""}`;
}

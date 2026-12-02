import { CUSTOM_BOTTOM_HOLLOWING_LIMITS } from "@/lib/custom-config";
import { cloneBottomHollowingConfig, getBottomHollowingConfig } from "@/lib/custom-bottom-hollowing";
import { planCustomTrayConstruction } from "@/lib/flat-tray-construction";
import { resolveCustomFootprintStyle } from "@/lib/custom-layout-math";
import type { ContouredFootprintState } from "@/lib/contoured-footprint-state";
import type { ConstructedContouredFootprint } from "@/lib/contoured-footprint";
import type { CustomLayoutParams, CustomMagnetPlacement } from "@/types/custom-tray";

export interface MagnetPatternGeometry {
  magnetDiameter: number;
  magnetDepth: number;
  offsets: Pick<CustomMagnetPlacement, "offsetX" | "offsetY">[];
}

export interface MagnetPattern extends MagnetPatternGeometry {
  id: string;
  name: string;
}

const STORAGE_KEY = "tray-creator:magnet-patterns:v1";

export function isValidMagnetPatternGeometry(value: MagnetPatternGeometry) {
  return (["magnetDiameter", "magnetDepth"] as const).every((key) => {
    const { min, max } = CUSTOM_BOTTOM_HOLLOWING_LIMITS[key];
    return Number.isFinite(value[key]) && value[key] >= min && value[key] <= max;
  }) && Array.isArray(value.offsets) && value.offsets.every((offset) =>
    offset && Number.isFinite(offset.offsetX) && Number.isFinite(offset.offsetY));
}

export function readMagnetPatterns(storage: Pick<Storage, "getItem">): MagnetPattern[] {
  const stored = storage.getItem(STORAGE_KEY);
  if (!stored) return [];
  const patterns: MagnetPattern[] = JSON.parse(stored);
  if (!Array.isArray(patterns) || patterns.some((pattern) =>
    !pattern || typeof pattern.id !== "string" || !pattern.id ||
    typeof pattern.name !== "string" || !pattern.name.trim() || !isValidMagnetPatternGeometry(pattern)) ||
    new Set(patterns.map(({ id }) => id)).size !== patterns.length) {
    throw new Error("磁铁孔样式库格式无效");
  }
  return patterns;
}

export function writeMagnetPatterns(storage: Pick<Storage, "setItem">, patterns: MagnetPattern[]) {
  storage.setItem(STORAGE_KEY, JSON.stringify(patterns));
}

export function prepareMagnetPattern(
  params: CustomLayoutParams,
  slotIds: readonly string[],
  pattern: MagnetPatternGeometry,
  footprint: ContouredFootprintState<ConstructedContouredFootprint>,
  createId: (index: number) => string = (index) => `pattern:${index}`,
) {
  const current = getBottomHollowingConfig(params);
  const targets = new Set(slotIds);
  if (!current.enabled || targets.size === 0 ||
      [...targets].some((id) => !params.slots.some((slot) => slot.id === id))) {
    return { error: "请启用底部镂空并选择要应用的槽位" } as const;
  }
  if (!isValidMagnetPatternGeometry(pattern)) return { error: "孔径、孔深或孔位超出允许范围" } as const;
  if (resolveCustomFootprintStyle(params) !== "rectangular" && footprint.status !== "ready") {
    return { error: footprint.status === "failed" ? footprint.error.message : "请等待托盘轮廓计算完成" } as const;
  }

  const next = cloneBottomHollowingConfig(current);
  const used = new Set(Object.values(next.magnetsBySlotId).flatMap((holes) => holes.map(({ id }) => id)));
  let index = 0;
  for (const slotId of targets) {
    const previous = next.magnetsBySlotId[slotId];
    if (previous?.length === pattern.offsets.length &&
      previous.every((hole, i) => hole.offsetX === pattern.offsets[i].offsetX &&
        hole.offsetY === pattern.offsets[i].offsetY)) continue;
    next.magnetsBySlotId[slotId] = pattern.offsets.map(({ offsetX, offsetY }) => {
      let id = createId(index++);
      while (used.has(id)) id = createId(index++);
      used.add(id);
      return { id, offsetX, offsetY };
    });
  }
  // 零孔样式只清空选区，沿用其他槽位的孔规格。
  if (pattern.offsets.length) {
    next.magnetDiameter = pattern.magnetDiameter;
    next.magnetDepth = pattern.magnetDepth;
  }
  const candidate = { ...params, bottomHollowing: next };
  const layout = planCustomTrayConstruction(candidate, footprint).bottomHollowing;
  return {
    candidate,
    layout,
    changesSpecification: current.magnetDiameter !== next.magnetDiameter || current.magnetDepth !== next.magnetDepth,
  };
}

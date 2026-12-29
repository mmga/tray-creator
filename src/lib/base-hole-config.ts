import { getBaseHolePreset } from "@/lib/config";
import type {
  BaseHoleParams,
  BaseHolePresetKey,
  BaseHoleStructure,
  SmallBaseHolePresetKey,
} from "@/types/tray";

export const BASE_HOLE_PARAM_DEFAULTS = {
  magnetPostHoleDiameter: 5,
  magnetPostHoleDepth: 2,
  baseHoleSize: "25",
  smallBaseHoleSize: "20" as SmallBaseHolePresetKey,
} as const satisfies Omit<BaseHoleParams, "baseHoleStructure">;

export const SMALL_BASE_HOLE_SIZE_LABEL = "25 mm 底盘的磁片规格";

export const MAGNETIC_CAVITY_SLICE_HINT =
  "磁吸孔是封闭腔。请在切片预览中确认腔内无支撑。如需预埋磁片，请在首层封顶走线前安排暂停。";

export const MAGNET_POST_HOLE_BOTTOM_WALL = 1;

export const MAGNET_POST_HOLE_LIMITS = {
  diameter: { label: "磁铁桩孔直径", min: 1, max: 15, step: 0.1, unit: "mm" },
  depth: { label: "磁铁桩孔深度", min: 0.5, max: 3, step: 0.1, unit: "mm" },
} as const;

function clamp(value: unknown, min: number, max: number, fallback: number) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value))
    : fallback;
}

export function isBaseHoleStructure(value: unknown): value is BaseHoleStructure {
  return value === "none" ||
    value === "magnetic-base-hole" ||
    value === "magnet-post-hole";
}

export function resolveMagneticBaseHolePreset(
  shape: "circle" | "ellipse" | "rectangle",
  nominalWidth: number,
  nominalHeight: number,
  smallBaseHoleSize: SmallBaseHolePresetKey = "20",
): "20" | "25" | "40" {
  const shortestNominalSide = Math.min(nominalWidth, nominalHeight);
  if (Math.abs(shortestNominalSide - 25) < 0.001) {
    return smallBaseHoleSize;
  }
  if (shape === "circle") {
    return nominalWidth >= 60 ? "40" : "25";
  }
  return shortestNominalSide > 40 ? "40" : "25";
}

export function resolveLargestMagneticBaseHolePreset(
  slots: readonly {
    shape: "circle" | "ellipse" | "rectangle";
    width: number;
    height: number;
  }[],
  smallBaseHoleSize: SmallBaseHolePresetKey = "20",
): "20" | "25" | "40" {
  let resolved: "20" | "25" | "40" = "20";
  for (const slot of slots) {
    const preset = resolveMagneticBaseHolePreset(
      slot.shape,
      slot.width,
      slot.height,
      smallBaseHoleSize,
    );
    if (preset === "40") return "40";
    if (preset === "25") resolved = "25";
  }
  return slots.length > 0 ? resolved : "25";
}

export function normalizeBaseHoleParams(
  value: Record<string, unknown>,
  defaultStructure: BaseHoleStructure,
): BaseHoleParams {
  const legacyStructure = value.enableBaseHole === true
    ? "magnetic-base-hole"
    : value.enableBaseHole === false
      ? "none"
      : defaultStructure;

  return {
    baseHoleStructure: isBaseHoleStructure(value.baseHoleStructure)
      ? value.baseHoleStructure
      : legacyStructure,
    magnetPostHoleDiameter: clamp(
      value.magnetPostHoleDiameter,
      MAGNET_POST_HOLE_LIMITS.diameter.min,
      MAGNET_POST_HOLE_LIMITS.diameter.max,
      BASE_HOLE_PARAM_DEFAULTS.magnetPostHoleDiameter,
    ),
    magnetPostHoleDepth: clamp(
      value.magnetPostHoleDepth,
      MAGNET_POST_HOLE_LIMITS.depth.min,
      MAGNET_POST_HOLE_LIMITS.depth.max,
      BASE_HOLE_PARAM_DEFAULTS.magnetPostHoleDepth,
    ),
    baseHoleSize:
      value.baseHoleSize === "20" || value.baseHoleSize === "40"
        ? value.baseHoleSize
        : "25",
    smallBaseHoleSize: value.smallBaseHoleSize === "25" ? "25" : "20",
  };
}

/** 底板孔位摘要：折叠标题与参数目录共用。 */
export function getBaseHoleSectionSummary({
  baseHoleStructure,
  resolvedBaseHoleSizes,
  magnetPostHoleCount,
  magnetPostHoleDiameter,
  magnetPostHoleDepth,
}: {
  baseHoleStructure: BaseHoleStructure;
  resolvedBaseHoleSizes: readonly BaseHolePresetKey[];
  magnetPostHoleCount?: number;
  magnetPostHoleDiameter: number;
  magnetPostHoleDepth: number;
}): string {
  const presets = resolvedBaseHoleSizes.map(getBaseHolePreset);
  if (baseHoleStructure === "magnetic-base-hole") {
    return `磁吸孔 ${presets.length > 1 ? "混合规格" : presets[0]?.label ?? "自动匹配"}`;
  }
  if (baseHoleStructure === "magnet-post-hole") {
    return magnetPostHoleCount !== undefined
      ? `磁铁桩孔 · ${magnetPostHoleCount} 个`
      : `磁铁桩孔 ⌀${magnetPostHoleDiameter}mm × ${magnetPostHoleDepth}mm`;
  }
  return "无底板孔位";
}


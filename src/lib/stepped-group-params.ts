import type { SlotGroup, SteppedLayoutParams } from "@/types/custom-tray";

export function assertLegacyRectangularFootprint(group: SlotGroup, index: number) {
  const band = group.legacyRectangularFootprint;
  if (band === undefined) return;
  for (const key of ["centerX", "centerY", "width", "depth"] as const) {
    if (!band || !Number.isFinite(band[key]) || ((key === "width" || key === "depth") && band[key] <= 0)) {
      throw new Error(`groups[${index}].legacyRectangularFootprint.${key}: 旧行带需要有限坐标和正尺寸`);
    }
  }
}

type StructureParamDefaults = Pick<
  SteppedLayoutParams,
  "smoothingRadius" | "disconnectDistance"
>;

export type GroupStructureOverrides = Pick<
  SlotGroup,
  | "useGroupSmoothingRadius"
  | "groupSmoothingRadius"
  | "useGroupDisconnectDistance"
  | "groupDisconnectDistance"
>;

export function createGroupStructureOverrides(
  defaults: StructureParamDefaults,
): GroupStructureOverrides {
  return {
    useGroupSmoothingRadius: false,
    groupSmoothingRadius: defaults.smoothingRadius,
    useGroupDisconnectDistance: false,
    groupDisconnectDistance: defaults.disconnectDistance,
  };
}

export function getEffectiveGroupStructureParams(
  group: GroupStructureOverrides,
  params: StructureParamDefaults,
): StructureParamDefaults {
  return {
    smoothingRadius: group.useGroupSmoothingRadius
      ? group.groupSmoothingRadius
      : params.smoothingRadius,
    disconnectDistance: group.useGroupDisconnectDistance
      ? group.groupDisconnectDistance
      : params.disconnectDistance,
  };
}

import type { MagnetHoleLayout, MagnetPatternSnapshot } from "@/types/magnet-post-hole";
import type { CustomBottomHollowingParams } from "@/types/custom-tray";
import type { BaseHoleParams } from "@/types/tray";

function centerPattern(diameter: number, depth: number): MagnetPatternSnapshot {
  return { diameter, depth, holes: [{ id: "center", offsetX: 0, offsetY: 0 }] };
}

/** 输入尺寸沿用模式已规范化的旧值，迁移本身不更改承载几何。 */
export function migrateLegacyMagnetPostHoles(
  params: Pick<BaseHoleParams, "magnetPostHoleDiameter" | "magnetPostHoleDepth">,
): MagnetHoleLayout {
  return {
    schemaVersion: 1,
    defaultPattern: centerPattern(params.magnetPostHoleDiameter, params.magnetPostHoleDepth),
    overridesByTargetId: {},
  };
}

export function migrateLegacyHollowingMagnetHoles(
  config: Pick<CustomBottomHollowingParams, "magnetDiameter" | "magnetDepth" | "magnetsBySlotId">,
): MagnetHoleLayout {
  const defaultPattern = centerPattern(config.magnetDiameter, config.magnetDepth);
  return {
    schemaVersion: 1,
    defaultPattern,
    overridesByTargetId: Object.fromEntries(Object.entries(config.magnetsBySlotId).map(
      ([slotId, holes]) => [slotId, { ...defaultPattern, holes: holes.map((hole) => ({ ...hole })) }],
    )),
  };
}

export function getActiveMagnetHoleLayout(input: {
  readonly baseHoleStructure: BaseHoleParams["baseHoleStructure"];
  readonly magnetPostHoles?: MagnetHoleLayout;
  readonly bottomHollowing?: { readonly enabled: boolean; readonly magnetPostHoles?: MagnetHoleLayout };
}): MagnetHoleLayout | undefined {
  if (input.bottomHollowing?.enabled) return input.bottomHollowing.magnetPostHoles;
  return input.baseHoleStructure === "magnet-post-hole" ? input.magnetPostHoles : undefined;
}

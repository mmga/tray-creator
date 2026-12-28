import type { BaseHoleParams } from "@/types/tray";
import type { MagnetHoleLayout } from "@/types/magnet-post-hole";
import type { ApplyFlatMagnetHoleRequest } from "./flat-magnet-hole-application";
import { getBaseHoleFitBlockingReason, type BaseHoleConstructionPlan } from "./base-hole-construction-plan";
import { editMagnetHoleLayout, getMagnetPatternForTarget, validateMagnetPattern } from "./magnet-post-hole-layout";
import { migrateLegacyMagnetPostHoles } from "./magnet-post-hole-migration";

type MagnetHoleLocation = { slotId: string; holeNumber?: number };

export interface MagnetHoleApplicationIssue {
  message: string;
  plan?: BaseHoleConstructionPlan;
  locations?: MagnetHoleLocation[];
}

export function getMagnetHolePlanIssue(
  plan: BaseHoleConstructionPlan,
  message = getBaseHoleFitBlockingReason(plan.violations),
): MagnetHoleApplicationIssue | undefined {
  if (!plan.blocked && !message) return;
  const violation = plan.violations[0];
  // 同名孔追加后会重新分配标识，孔号按候选布局实际下刀顺序计算。
  const locations = violation?.slotIds.flatMap<MagnetHoleLocation>((slotId) => {
    const holes = plan.instructions.filter((hole) => hole.slotId === slotId);
    const matches = holes.flatMap((hole, index) =>
      "holeId" in hole && violation.holeIds?.includes(hole.holeId) ? [{ slotId, holeNumber: index + 1 }] : []);
    return matches.length ? matches : [{ slotId }];
  });
  return { message: message ?? "底板孔位不适配", plan, locations };
}

export function prepareOwnedMagnetHoleApplication<T>({
  ids, owner, original, request, makeCandidate, validate,
}: {
  ids: readonly string[];
  owner: Pick<BaseHoleParams, "baseHoleStructure" | "magnetPostHoles" | "magnetPostHoleDiameter" | "magnetPostHoleDepth">;
  original: T;
  request: ApplyFlatMagnetHoleRequest;
  makeCandidate: (layout: MagnetHoleLayout, activate: boolean) => T;
  validate: (candidate: T) => string | MagnetHoleApplicationIssue | undefined | null;
}) {
  const known = new Set(ids);
  if (!request.targetIds.length || request.targetIds.some((id) => !known.has(id))) {
    return { status: "invalid", message: "请重新选择有效安装目标" } as const;
  }
  if ((request.operation === "replace" || request.operation === "append") && validateMagnetPattern(request.pattern)) {
    return { status: "invalid", message: "磁铁孔尺寸或位置无效" } as const;
  }
  if (request.operation === "append" && !request.pattern.holes.length) {
    return { status: "ready", candidate: original } as const;
  }
  const current = owner.magnetPostHoles ?? migrateLegacyMagnetPostHoles(owner);
  const layout = editMagnetHoleLayout(current, ids, request.targetIds,
    request.operation === "replace"
      ? { kind: "replace", pattern: request.pattern, updateDefault: request.updateDefault }
      : request.operation === "append"
        ? { kind: "append", pattern: request.pattern }
        : { kind: request.operation });
  const active = owner.baseHoleStructure === "magnet-post-hole";
  const activate = !active && request.targetIds.some((id) => getMagnetPatternForTarget(layout, id).holes.length > 0);
  if (!activate && layout === current) return { status: "ready", candidate: original } as const;
  const candidate = makeCandidate(layout, activate);
  if (active || activate) {
    try {
      const error = validate(candidate);
      if (error) {
        return { status: "invalid", ...(typeof error === "string" ? { message: error } : error) } as const;
      }
    } catch (error) {
      return { status: "invalid", message: error instanceof Error ? error.message : "磁铁孔不适配" } as const;
    }
  }
  if (activate && !request.confirmActivation) {
    const selected = new Set(request.targetIds);
    const otherHoleCount = ids.reduce((count, id) => count +
      (selected.has(id) ? 0 : getMagnetPatternForTarget(layout, id).holes.length), 0);
    return { status: "confirm", otherHoleCount, replacesMagneticBaseHoles: owner.baseHoleStructure === "magnetic-base-hole" } as const;
  }
  return { status: "ready", candidate } as const;
}

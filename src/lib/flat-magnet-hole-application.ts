import type { FlatTraySnapshot } from "./manual-split-plan";
import type { MagnetPatternSnapshot } from "@/types/magnet-post-hole";
import type { BaseHoleConstructionPlan } from "./base-hole-construction-plan";
import { buildCustomContouredState } from "./custom-contoured-footprint";
import { planCustomTrayConstruction, planGridTrayConstruction } from "./flat-tray-construction";
import {
  editMagnetHoleLayout, getMagnetPatternForTarget, validateMagnetPattern,
} from "./magnet-post-hole-layout";
import { migrateLegacyHollowingMagnetHoles, migrateLegacyMagnetPostHoles } from "./magnet-post-hole-migration";
import { getBottomHollowingBlockingReason } from "./custom-bottom-hollowing";
import { prepareOwnedMagnetHoleApplication } from "./owned-magnet-hole-application";

export interface ApplyFlatMagnetHoleRequest {
  targetIds: readonly string[];
  pattern: MagnetPatternSnapshot;
  operation: "replace" | "append";
  updateDefault?: boolean;
  confirmActivation?: boolean;
  hollowing?: boolean;
}

export interface MagnetHoleEditSession {
  epoch: number;
  revision: number;
}

export function isCurrentMagnetHoleEditSession(opened: MagnetHoleEditSession, current: MagnetHoleEditSession): boolean {
  return opened.epoch === current.epoch && opened.revision === current.revision;
}

export function getFlatMagnetHoleTargetIds(snapshot: FlatTraySnapshot): string[] {
  if (snapshot.mode === "custom") return snapshot.params.slots.map(({ id }) => id);
  const { rows, columns } = snapshot.params;
  return Array.from({ length: rows * columns }, (_, index) =>
    `grid-${Math.floor(index / columns)}-${index % columns}`);
}

type ApplyResult =
  | { status: "invalid"; message: string; plan?: BaseHoleConstructionPlan }
  | { status: "confirm"; otherHoleCount: number; replacesMagneticBaseHoles: boolean }
  | { status: "ready"; candidate: FlatTraySnapshot };

export function prepareFlatMagnetHoleApplication(
  snapshot: FlatTraySnapshot,
  request: ApplyFlatMagnetHoleRequest,
): ApplyResult {
  if (snapshot.mode === "grid" && snapshot.params.basePlateOnly) {
    return { status: "invalid", message: "磁吸底板不能应用磁铁桩孔" };
  }
  const hollowing = snapshot.mode === "custom" ? snapshot.params.bottomHollowing : undefined;
  if (Boolean(hollowing?.enabled) !== Boolean(request.hollowing)) {
    return { status: "invalid", message: "底板结构已改变，请重新选择孔位编辑入口" };
  }
  const ids = getFlatMagnetHoleTargetIds(snapshot);
  if (snapshot.mode === "grid") {
    const { params } = snapshot;
    return prepareOwnedMagnetHoleApplication({
      ids, owner: params, original: snapshot, request,
      makeCandidate: (magnetPostHoles, activate) => ({
        mode: "grid",
        params: {
          ...params, magnetPostHoles,
          baseHoleStructure: activate ? "magnet-post-hole" : params.baseHoleStructure,
        },
      }),
      validate: (candidate) => {
        const plan = planGridTrayConstruction(candidate.params).baseHoles;
        if (plan.blocked) return { plan, message: plan.violations[0]?.message ?? "底板孔位不适配" };
      },
    });
  }

  const { params } = snapshot;
  if (validateMagnetPattern(request.pattern)) return { status: "invalid", message: "孔位或尺寸无效" };
  const known = new Set(ids);
  if (!request.targetIds.length || request.targetIds.some((id) => !known.has(id))) {
    return { status: "invalid", message: "请重新选择有效槽位" };
  }
  if (request.operation === "append" && !request.pattern.holes.length) {
    return { status: "ready", candidate: snapshot };
  }
  const currentLayout = request.hollowing && hollowing
    ? hollowing.magnetPostHoles ?? migrateLegacyHollowingMagnetHoles(hollowing)
    : params.magnetPostHoles ?? migrateLegacyMagnetPostHoles(params);
  const layout = editMagnetHoleLayout(currentLayout,
    ids, request.targetIds, request.operation === "replace"
      ? { kind: "replace", pattern: request.pattern, updateDefault: request.updateDefault }
      : { kind: "append", pattern: request.pattern });
  if (request.hollowing && hollowing) {
    const candidate: FlatTraySnapshot = { mode: "custom", params: {
      ...snapshot.params, bottomHollowing: { ...hollowing, magnetPostHoles: layout },
    } };
    const state = buildCustomContouredState(candidate.params);
    if (state.status === "failed") return { status: "invalid", message: state.error.message };
    const error = getBottomHollowingBlockingReason(planCustomTrayConstruction(candidate.params, state).bottomHollowing);
    return error ? { status: "invalid", message: error } : { status: "ready", candidate };
  }
  const activate = params.baseHoleStructure !== "magnet-post-hole" && request.pattern.holes.length > 0;
  const baseHoleStructure = activate ? "magnet-post-hole" : params.baseHoleStructure;
  const candidate: FlatTraySnapshot = {
    mode: "custom", params: { ...params, baseHoleStructure, magnetPostHoles: layout },
  };
  if (baseHoleStructure === "magnet-post-hole") {
    try {
      const contoured = buildCustomContouredState(candidate.params);
      if (contoured.status === "failed") return { status: "invalid", message: contoured.error.message };
      const plan = planCustomTrayConstruction(candidate.params, contoured).baseHoles;
      if (plan.blocked) return { status: "invalid", plan, message: plan.violations[0]?.message ?? "底板孔位不适配" };
    } catch (error) {
      return { status: "invalid", message: error instanceof Error ? error.message : "底板孔位不适配" };
    }
  }
  if (activate && !request.confirmActivation) {
    const selected = new Set(request.targetIds);
    const otherHoleCount = ids.reduce((count, id) =>
      count + (selected.has(id) ? 0 : getMagnetPatternForTarget(layout, id).holes.length), 0);
    return { status: "confirm", otherHoleCount, replacesMagneticBaseHoles: params.baseHoleStructure === "magnetic-base-hole" };
  }
  return { status: "ready", candidate };
}

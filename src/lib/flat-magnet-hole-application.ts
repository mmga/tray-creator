import type { FlatTraySnapshot } from "./manual-split-plan";
import type { MagnetPatternSnapshot } from "@/types/magnet-post-hole";
import { buildCustomContouredState } from "./custom-contoured-footprint";
import { planCustomTrayConstruction, planGridTrayConstruction } from "./flat-tray-construction";
import { migrateLegacyHollowingMagnetHoles } from "./magnet-post-hole-migration";
import { getBottomHollowingBlockingReason } from "./custom-bottom-hollowing";
import {
  getMagnetHolePlanIssue, prepareOwnedMagnetHoleApplication, type MagnetHoleApplicationIssue,
} from "./owned-magnet-hole-application";

export type ApplyFlatMagnetHoleRequest = {
  targetIds: readonly string[];
  updateDefault?: boolean;
  confirmActivation?: boolean;
  hollowing?: boolean;
} & (
  | { operation: "replace" | "append"; pattern: MagnetPatternSnapshot }
  | { operation: "clear" | "restore" }
);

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
  | ({ status: "invalid" } & MagnetHoleApplicationIssue)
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
      validate: (candidate) => getMagnetHolePlanIssue(planGridTrayConstruction(candidate.params).baseHoles),
    });
  }

  const { params } = snapshot;
  const activeHollowing = hollowing?.enabled ? hollowing : undefined;
  return prepareOwnedMagnetHoleApplication({
    ids, original: snapshot, request,
    // 镂空自带独立孔位，不能切换或唤醒普通底板的孔型。
    owner: activeHollowing ? {
      ...params, baseHoleStructure: "magnet-post-hole",
      magnetPostHoles: activeHollowing.magnetPostHoles ?? migrateLegacyHollowingMagnetHoles(activeHollowing),
    } : params,
    makeCandidate: (magnetPostHoles, activate) => ({
      mode: "custom",
      params: activeHollowing
        ? { ...params, bottomHollowing: { ...activeHollowing, magnetPostHoles } }
        : { ...params, magnetPostHoles, baseHoleStructure: activate ? "magnet-post-hole" : params.baseHoleStructure },
    }),
    validate: (candidate) => {
      const state = buildCustomContouredState(candidate.params);
      if (state.status === "failed") return state.error.message;
      const construction = planCustomTrayConstruction(candidate.params, state);
      if (!activeHollowing) return getMagnetHolePlanIssue(construction.baseHoles);
      const layout = construction.bottomHollowing;
      const message = getBottomHollowingBlockingReason(layout);
      if (!message) return;
      const violation = layout.violations[0];
      const locations = violation.slotIds.map((slotId, index) => {
        const slot = layout.slots.find((entry) => entry.slotId === slotId);
        const position = slot?.seats.findIndex((seat) => seat.magnetId === violation.magnetIds?.[index]) ?? -1;
        return position < 0 ? { slotId } : { slotId, holeNumber: position + 1 };
      });
      return { message, locations };
    },
  });
}

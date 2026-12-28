import type {
  CustomLayoutParams,
  CustomMagnetPlacement,
  FreeSlot,
} from "@/types/custom-tray";
import type { IdFactory } from "@/lib/model-ports";
import {
  addBottomHollowingMagnet,
  cloneBottomHollowingConfig,
  copyBottomHollowingSlotMagnets,
  getBottomHollowingConfig,
  hasExplicitMagnetPlacements,
  withBottomHollowing,
  isBottomHollowingEnabled,
  mirrorMagnetPlacements,
  removeBottomHollowingMagnet,
  removeBottomHollowingSlot,
  resolveSlotMagnetPlacements,
  setBottomHollowingEnabled,
  updateBottomHollowingMagnetOffset,
} from "@/lib/custom-bottom-hollowing";

/**
 * 自定义托盘底部镂空的持久化编排入口。
 *
 * 槽位本身由 `free-slot-editing` / `custom-layout-actions` 负责；本模块只维护
 * `bottomHollowing` 字段与槽位生命周期的一致性（初始化、复制、镜像、删除清理）。
 */

export type BottomHollowingStructureParam =
  | "enabled"
  | "rimWidth"
  | "ribWidth"
  | "magnetWallThickness"
  | "magnetDiameter"
  | "magnetDepth";

/** 新增槽位：开启镂空时同一事务初始化居中磁铁槽，关闭时保持休眠。 */
export function initializeBottomHollowingForSlot(
  params: CustomLayoutParams,
  slotId: string,
  idFactory: IdFactory,
): CustomLayoutParams {
  if (!isBottomHollowingEnabled(params)) return params;
  const config = getBottomHollowingConfig(params);
  if (config.magnetPostHoles || hasExplicitMagnetPlacements(config, slotId)) return params;
  const next = cloneBottomHollowingConfig(config);
  next.magnetsBySlotId[slotId] = [{ id: idFactory.createId(), offsetX: 0, offsetY: 0 }];
  return withBottomHollowing(params, next);
}

export function enableBottomHollowingForLayout(
  params: CustomLayoutParams,
  enabled: boolean,
  idFactory: IdFactory,
): CustomLayoutParams {
  return setBottomHollowingEnabled(params, enabled, idFactory);
}

export function updateBottomHollowingParam(
  params: CustomLayoutParams,
  key: Exclude<BottomHollowingStructureParam, "enabled">,
  value: number,
): CustomLayoutParams {
  const config = getBottomHollowingConfig(params);
  if (!Number.isFinite(value) || value <= 0) return params;
  if (config[key] === value) return params;
  return {
    ...params,
    bottomHollowing: { ...config, [key]: value },
  };
}

export function addMagnetForSlot(
  params: CustomLayoutParams,
  slotId: string,
  idFactory: IdFactory,
): { params: CustomLayoutParams; magnetId?: string; reason?: string } {
  if (!params.slots.some((slot) => slot.id === slotId)) {
    return { params, reason: "槽位不存在" };
  }
  const result = addBottomHollowingMagnet(params, slotId, idFactory);
  if (!isBottomHollowingEnabled(params) && result.magnetId) {
    return {
      params: {
        ...result.params,
        bottomHollowing: { ...getBottomHollowingConfig(result.params), enabled: true },
      },
      magnetId: result.magnetId,
    };
  }
  return result;
}

export function removeMagnetForSlot(
  params: CustomLayoutParams,
  slotId: string,
  magnetId: string,
): CustomLayoutParams {
  return removeBottomHollowingMagnet(params, slotId, magnetId);
}

export function updateMagnetOffsetForSlot(
  params: CustomLayoutParams,
  slotId: string,
  magnetId: string,
  offsetX: number,
  offsetY: number,
): CustomLayoutParams {
  return updateBottomHollowingMagnetOffset(params, slotId, magnetId, offsetX, offsetY);
}

export function getSlotMagnetPlacements(
  params: CustomLayoutParams,
  slotId: string,
): CustomMagnetPlacement[] {
  return resolveSlotMagnetPlacements(getBottomHollowingConfig(params), slotId);
}

/** 删除槽位：同时清理关联磁铁数据（同一事务）。 */
export function cleanupBottomHollowingForSlot(
  params: CustomLayoutParams,
  slotId: string,
): CustomLayoutParams {
  return removeBottomHollowingSlot(params, slotId);
}

/** 普通复制与对齐复制：深复制编排、替换槽位键、分配新磁铁 ID。 */
export function copyBottomHollowingForSlot(
  params: CustomLayoutParams,
  sourceSlotId: string,
  targetSlotId: string,
  idFactory: IdFactory,
): CustomLayoutParams {
  if (!isBottomHollowingEnabled(params) || params.bottomHollowing?.magnetPostHoles) return params;
  return copyBottomHollowingSlotMagnets(
    params,
    sourceSlotId,
    targetSlotId,
    idFactory,
  );
}

/** 镜像复制：按世界坐标变换磁铁后，用新槽位位姿反算局部偏移。 */
export function copyMirroredBottomHollowingForSlot(
  params: CustomLayoutParams,
  sourceSlotId: string,
  target: Pick<FreeSlot, "x" | "y" | "rotation">,
  targetSlotId: string,
  mirror: { mode: "mirror-x" | "mirror-y"; axisValue: number },
  idFactory: IdFactory,
): CustomLayoutParams {
  if (!isBottomHollowingEnabled(params) || params.bottomHollowing?.magnetPostHoles) return params;
  const source = params.slots.find((slot) => slot.id === sourceSlotId);
  if (!source) return params;
  const placements = mirrorMagnetPlacements({
    source,
    target,
    placements: getSlotMagnetPlacements(params, sourceSlotId),
    mode: mirror.mode,
    axisValue: mirror.axisValue,
    idFactory,
  });
  return copyBottomHollowingSlotMagnets(
    params,
    sourceSlotId,
    targetSlotId,
    idFactory,
    placements,
  );
}

/**
 * 原地镜像：槽位 ID 不变，按旧世界坐标与新槽位位姿重算局部偏移。
 * `source` 必须是镜像前的槽位位姿，`params` 中的槽位已是镜像后位姿。
 */
export function mirrorBottomHollowingForSlot(
  params: CustomLayoutParams,
  source: Pick<FreeSlot, "id" | "x" | "y" | "rotation">,
  mirror: { mode: "mirror-x" | "mirror-y"; axisValue: number },
): CustomLayoutParams {
  if (!isBottomHollowingEnabled(params) || params.bottomHollowing?.magnetPostHoles) return params;
  const target = params.slots.find((slot) => slot.id === source.id);
  if (!target) return params;
  const config = getBottomHollowingConfig(params);
  if (!hasExplicitMagnetPlacements(config, source.id)) return params;
  const placements = config.magnetsBySlotId[source.id];
  const mirrored = mirrorMagnetPlacements({
    source,
    target,
    placements,
    mode: mirror.mode,
    axisValue: mirror.axisValue,
    idFactory: { createId: () => "" },
  }).map((placement, index) => ({ ...placement, id: placements[index].id }));
  return applyMirroredMagnetOffsetsFromPlacements(params, source.id, mirrored);
}

function applyMirroredMagnetOffsetsFromPlacements(
  params: CustomLayoutParams,
  slotId: string,
  placements: CustomMagnetPlacement[],
): CustomLayoutParams {
  const config = getBottomHollowingConfig(params);
  return {
    ...params,
    bottomHollowing: {
      ...config,
      magnetsBySlotId: { ...config.magnetsBySlotId, [slotId]: placements },
    },
  };
}

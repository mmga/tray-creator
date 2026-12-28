import type { FreeSlot } from "@/types/custom-tray";
import type { BaseHoleStructure } from "@/types/tray";
import type { IdFactory } from "@/lib/model-ports";
import type { SlotPositionUpdate, SymmetryInsertSlot } from "@/lib/layout-symmetry";
import { getSlotHalfSpan } from "@/lib/canvas-slot-geometry";
import { createSlotSpacingCheck } from "@/lib/collision";
import { createFreeSlotInstance, type CreateFreeSlotInstanceOptions } from "@/lib/slot-instance-factory";
import { applyMagnetHoleSlotMirrors, copyMagnetHoleSlotPatterns } from "@/lib/magnet-hole-slot-edits";
import {
  cloneStorageSteppedTrayConfig,
  getStorageSteppedTray,
  replaceStorageSteppedTray,
} from "@/lib/storage-stepped-config";
import { STORAGE_STEPPED_EPSILON, STORAGE_STEPPED_SLOT_SAMPLE_STEPS } from "@/lib/storage-stepped-plan";
import { getStorageSteppedPresetLayoutContext, STORAGE_STEPPED_CUSTOM_PRESET_ID } from "@/lib/storage-stepped-presets";
import type {
  StorageSteppedParams,
  StorageSteppedTrayConfig,
} from "@/types/storage-stepped";

export type StorageTraySlotUpdate = SlotPositionUpdate;

function requireTray(
  params: StorageSteppedParams,
  stepIndex: number,
): StorageSteppedTrayConfig {
  const tray = getStorageSteppedTray(params, stepIndex);
  if (!tray) throw new Error(`找不到第 ${stepIndex + 1} 阶托盘配置`);
  return tray;
}

/**
 * 修改某一阶托盘；只影响该阶配置，其他阶保持各自参数。
 * `markCustom` 表示槽位布局被手工修改，预设名称不再代表几何。
 */
export function updateStorageSteppedTray(
  params: StorageSteppedParams,
  stepIndex: number,
  mutate: (tray: StorageSteppedTrayConfig) => StorageSteppedTrayConfig,
  markCustom = false,
): StorageSteppedParams {
  const tray = cloneStorageSteppedTrayConfig(requireTray(params, stepIndex));
  const next = mutate(tray);
  return replaceStorageSteppedTray(params, {
    ...next,
    stepIndex,
    ...(markCustom ? { presetId: STORAGE_STEPPED_CUSTOM_PRESET_ID } : {}),
  });
}

/** 仅给手动新增的槽选位置，已有布局和指定坐标的插入操作保持原样。 */
export function createStorageSteppedTraySlot(
  params: StorageSteppedParams,
  stepIndex: number,
  options: Omit<CreateFreeSlotInstanceOptions, "x" | "y">,
): FreeSlot {
  const { slots } = requireTray(params, stepIndex);
  const { trayWidth, trayDepth, spacing, boundarySpacing } = getStorageSteppedPresetLayoutContext(params, stepIndex);
  const slot = createFreeSlotInstance({ ...options, x: trayWidth / 2, y: trayDepth / 2 });
  if (!slots.length) return slot;

  const halfW = getSlotHalfSpan(slot, "x"), halfH = getSlotHalfSpan(slot, "y");
  const left = boundarySpacing + halfW, right = trayWidth - left;
  const bottom = boundarySpacing + halfH, top = trayDepth - bottom;
  const conflicts = createSlotSpacingCheck(STORAGE_STEPPED_SLOT_SAMPLE_STEPS);
  function fits(candidate: FreeSlot) {
    return candidate.x >= left - STORAGE_STEPPED_EPSILON && candidate.x <= right + STORAGE_STEPPED_EPSILON &&
      candidate.y >= bottom - STORAGE_STEPPED_EPSILON && candidate.y <= top + STORAGE_STEPPED_EPSILON &&
      !slots.some((other) => conflicts(other, candidate, spacing));
  }

  for (let i = slots.length - 1; i >= 0; i--) {
    const other = slots[i];
    const dx = getSlotHalfSpan(other, "x") + spacing + halfW;
    const dy = getSlotHalfSpan(other, "y") + spacing + halfH;
    const next = [
      { ...slot, x: other.x + dx, y: other.y }, { ...slot, x: other.x - dx, y: other.y },
      { ...slot, x: other.x, y: other.y + dy }, { ...slot, x: other.x, y: other.y - dy },
    ].find(fits);
    if (next) return next;
  }
  if (fits(slot)) return slot;
  for (const x of [left, right]) {
    for (const y of [bottom, top]) {
      const corner = { ...slot, x, y };
      if (fits(corner)) return corner;
    }
  }

  // 仍允许手动旋转或挪动。选择槽心水平间隔最大的中点，避免完全遮住原槽。
  const [min, max] = left < right ? [left, right] : [0, trayWidth];
  const xs = [min, ...slots.map(({ x }) => x).filter((x) => x > min && x < max), max].sort((a, b) => a - b);
  let widest = 0;
  for (let i = 1; i < xs.length; i++) {
    if (xs[i] - xs[i - 1] <= widest) continue;
    widest = xs[i] - xs[i - 1];
    slot.x = xs[i - 1] + widest / 2;
  }
  return slot;
}

export function addStorageSteppedTraySlot(
  params: StorageSteppedParams,
  stepIndex: number,
  slot: FreeSlot,
): StorageSteppedParams {
  return updateStorageSteppedTray(
    params,
    stepIndex,
    (tray) => ({ ...tray, slots: [...tray.slots, slot] }),
    true,
  );
}

export function removeStorageSteppedTraySlots(
  params: StorageSteppedParams,
  stepIndex: number,
  ids: string[],
): StorageSteppedParams {
  if (ids.length === 0) return params;
  const removed = new Set(ids);
  return updateStorageSteppedTray(
    params,
    stepIndex,
    (tray) => ({
      ...tray,
      slots: tray.slots.filter((slot) => !removed.has(slot.id)),
    }),
    true,
  );
}

export function applyStorageSteppedTraySlotUpdates(
  params: StorageSteppedParams,
  stepIndex: number,
  updates: StorageTraySlotUpdate[],
): StorageSteppedParams {
  if (updates.length === 0) return params;
  const byId = new Map(updates.map((update) => [update.id, update]));
  return updateStorageSteppedTray(
    params,
    stepIndex,
    (tray) => {
      const slots = tray.slots.map((slot) => {
        const update = byId.get(slot.id);
        if (!update) return slot;
        return {
          ...slot,
          x: update.x,
          y: update.y,
          rotation: update.rotation ?? slot.rotation,
        };
      });
      return { ...tray, slots,
        ...(tray.magnetPostHoles && { magnetPostHoles: applyMagnetHoleSlotMirrors(tray.magnetPostHoles, tray.slots, slots, updates) }),
      };
    },
    true,
  );
}

export function updateStorageSteppedTraySlotRotation(
  params: StorageSteppedParams,
  stepIndex: number,
  id: string,
  rotation: number,
): StorageSteppedParams {
  return updateStorageSteppedTray(
    params,
    stepIndex,
    (tray) => ({
      ...tray,
      slots: tray.slots.map((slot) =>
        slot.id === id ? { ...slot, rotation } : slot,
      ),
    }),
    true,
  );
}

export function duplicateStorageSteppedTraySlots(
  params: StorageSteppedParams,
  stepIndex: number,
  ids: string[],
  idFactory: IdFactory,
): { params: StorageSteppedParams; newIds: string[] } {
  const tray = requireTray(params, stepIndex);
  const newIds: string[] = [];
  const additions: FreeSlot[] = [];
  const copies: { sourceSlotId: string }[] = [];
  for (const id of ids) {
    const source = tray.slots.find((slot) => slot.id === id);
    if (!source) continue;
    const newId = idFactory.createId();
    newIds.push(newId);
    additions.push({ ...source, id: newId, x: source.x + 10, y: source.y - 10 });
    copies.push({ sourceSlotId: id });
  }
  if (additions.length === 0) return { params, newIds };
  return {
    params: updateStorageSteppedTray(
      params,
      stepIndex,
      (current) => ({ ...current, slots: [...current.slots, ...additions],
        ...(current.magnetPostHoles && { magnetPostHoles: copyMagnetHoleSlotPatterns(
          current.magnetPostHoles, current.slots, additions, copies, idFactory,
        ) }),
      }),
      true,
    ),
    newIds,
  };
}

/** 对称工具插入的槽位；保留来源槽形的尺寸快照。 */
export function insertStorageSteppedTraySlots(
  params: StorageSteppedParams,
  stepIndex: number,
  sources: SymmetryInsertSlot[],
  idFactory: IdFactory,
): StorageSteppedParams {
  if (sources.length === 0) return params;
  return updateStorageSteppedTray(
    params,
    stepIndex,
    (tray) => {
      const additions = sources.map((source) => {
        const slot = { ...source, id: idFactory.createId() };
        delete slot.sourceSlotId;
        delete slot.mirror;
        delete slot.groupId;
        delete slot.rowId;
        return slot;
      });
      return { ...tray, slots: [...tray.slots, ...additions],
        ...(tray.magnetPostHoles && { magnetPostHoles: copyMagnetHoleSlotPatterns(
          tray.magnetPostHoles, tray.slots, additions, sources, idFactory,
        ) }),
      };
    },
    true,
  );
}

/** 槽深只影响所属托盘；固定总厚度不变。 */
export function updateStorageSteppedTrayHoleDepth(
  params: StorageSteppedParams,
  stepIndex: number,
  holeDepth: number,
): StorageSteppedParams {
  return updateStorageSteppedTray(params, stepIndex, (tray) => ({
    ...tray,
    holeDepth,
  }));
}

export interface StorageTrayBaseHolePatch {
  baseHoleStructure?: BaseHoleStructure;
  magnetPostHoleDiameter?: number;
  magnetPostHoleDepth?: number;
  smallBaseHoleSize?: StorageSteppedTrayConfig["smallBaseHoleSize"];
  baseHoleSize?: StorageSteppedTrayConfig["baseHoleSize"];
}

export function updateStorageSteppedTrayBaseHole(
  params: StorageSteppedParams,
  stepIndex: number,
  patch: StorageTrayBaseHolePatch,
): StorageSteppedParams {
  return updateStorageSteppedTray(params, stepIndex, (tray) => ({
    ...tray,
    ...patch,
  }));
}

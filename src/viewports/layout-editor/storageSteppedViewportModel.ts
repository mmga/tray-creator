import type { StorageSteppedParams } from "@/types/storage-stepped";
import type { LayoutEditorViewportModel } from "@/viewports/layout-editor/types";
import { projectCanvasCollisions } from "@/lib/canvas-collision-model";
import {
  deriveStorageSteppedTraySize,
  getStorageSteppedSlotBounds,
  validateStorageSteppedParams,
  type StorageSteppedValidation,
} from "@/lib/storage-stepped-plan";
import { storageSteppedTrayPartId } from "@/lib/storage-stepped-config";
import { getStorageSteppedTray } from "@/lib/storage-stepped-config";

/**
 * 固定边界的收纳托盘二维编辑模型。
 *
 * 托盘外形由接口参数推导并锁定；编辑器只显示当前阶槽位、边距与冲突，
 * 不提供改变托盘尺寸的入口。
 */
export function buildStorageSteppedLayoutEditorViewportModel({
  params,
  stepIndex,
  validation = validateStorageSteppedParams(params),
}: {
  params: StorageSteppedParams;
  stepIndex: number;
  validation?: StorageSteppedValidation;
}): LayoutEditorViewportModel {
  const size = deriveStorageSteppedTraySize(params.interface, stepIndex);
  const tray = getStorageSteppedTray(params, stepIndex);
  const partId = storageSteppedTrayPartId(stepIndex);
  const slots = tray?.slots ?? [];
  const inset = params.slotBoundarySpacing;
  const boundary = new Map<string, string[]>();
  const pairs: [string, string][] = [];
  const footprintWarnings: string[] = [];
  for (const issue of validation.errors) {
    if (issue.partId !== partId) continue;
    if (!issue.slotIds) footprintWarnings.push(issue.message);
    else if (issue.slotIds.length === 1) boundary.set(issue.slotIds[0], [issue.message]);
    else pairs.push(issue.slotIds);
  }

  return {
    trayFrame: {
      width: size.width,
      depth: size.depth,
      spacing: params.slotSpacing,
      boundarySpacing: params.slotBoundarySpacing,
      cornerRadius: 0,
      sideBevelWidth: 0,
      showEffectiveBaseplate: false,
      showMaxBuildBoundary: false,
      fixedUsableArea: {
        x: inset, y: inset, cornerRadius: 0,
        width: Math.max(0, size.width - 2 * inset),
        depth: Math.max(0, size.depth - 2 * inset),
      },
    },
    slots,
    overlays: {
      collisionState: projectCanvasCollisions(slots, pairs, slot => boundary.get(slot.id) ?? []),
      footprintWarnings,
    },
    interactions: {},
  };
}

/** 供面板显示当前托盘槽位边界；不改变任何参数。 */
export function getStorageSteppedTraySlotBounds(
  params: StorageSteppedParams,
  stepIndex: number,
) {
  const tray = getStorageSteppedTray(params, stepIndex);
  const size = deriveStorageSteppedTraySize(params.interface, stepIndex);
  return {
    width: size.width,
    depth: size.depth,
    bounds: (tray?.slots ?? []).map((slot) => ({
      id: slot.id,
      ...getStorageSteppedSlotBounds(slot),
    })),
  };
}

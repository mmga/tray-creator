import type { CanvasPoint, CanvasSlotUpdate } from "@/lib/canvas-types";
import type { LayoutEditorSlot } from "@/viewports/layout-editor/types";

export interface LayoutCanvasDragStart {
  draggingId: string;
  origins: Map<string, CanvasPoint>;
}

export function resolveLayoutCanvasDragStart({
  draggingId,
  selectedIds,
  slotById,
  slotMoveScopeResolver,
}: {
  draggingId: string;
  selectedIds: string[];
  slotById: Map<string, LayoutEditorSlot>;
  slotMoveScopeResolver?: (
    draggingId: string,
    selectedIds: string[],
  ) => string[];
}): LayoutCanvasDragStart | null {
  const scopedDragIds = slotMoveScopeResolver
    ? slotMoveScopeResolver(draggingId, selectedIds)
    : selectedIds;

  if (scopedDragIds.length === 0 || !slotById.has(draggingId)) {
    return null;
  }

  const origins = new Map<string, CanvasPoint>();
  scopedDragIds.forEach((id) => {
    const slot = slotById.get(id);
    if (slot) {
      origins.set(id, { x: slot.x, y: slot.y });
    }
  });

  if (origins.size === 0) {
    return null;
  }

  return {
    draggingId,
    origins,
  };
}

export function buildLayoutCanvasDragUpdates({
  draggingId,
  dragOrigins,
  finalDraggingPosition,
}: {
  draggingId: string;
  dragOrigins: Map<string, CanvasPoint>;
  finalDraggingPosition: CanvasPoint;
}): CanvasSlotUpdate[] {
  const draggingOrigin = dragOrigins.get(draggingId);
  if (!draggingOrigin) {
    return [];
  }

  const finalDeltaX = finalDraggingPosition.x - draggingOrigin.x;
  const finalDeltaY = finalDraggingPosition.y - draggingOrigin.y;
  const updates: CanvasSlotUpdate[] = [];
  dragOrigins.forEach((origin, id) => {
    updates.push({
      id,
      x: origin.x + finalDeltaX,
      y: origin.y + finalDeltaY,
    });
  });
  return updates;
}

/** 将选区绕原中心整体旋转，再把该中心移动到目标位置。 */
export function buildCanvasTransformUpdates(
  slots: readonly LayoutEditorSlot[],
  center: CanvasPoint,
  target: CanvasPoint,
  degrees: number,
): CanvasSlotUpdate[] {
  const turn = degrees % 360;
  if (!Number.isFinite(turn) || !Number.isFinite(target.x) || !Number.isFinite(target.y)) return [];
  if (!turn && center.x === target.x && center.y === target.y) return [];
  const radians = turn * Math.PI / 180;
  const cos = turn % 90 === 0 ? Math.round(Math.cos(radians)) : Math.cos(radians);
  const sin = turn % 90 === 0 ? Math.round(Math.sin(radians)) : Math.sin(radians);
  return slots.map(({ id, x, y, rotation }) => {
    const dx = x - center.x, dy = y - center.y;
    return {
      id,
      x: !turn && target.x === center.x ? x : target.x + dx * cos - dy * sin,
      y: !turn && target.y === center.y ? y : target.y + dx * sin + dy * cos,
      ...(turn ? { rotation: ((rotation + turn) % 360 + 360) % 360 } : {}),
    };
  });
}

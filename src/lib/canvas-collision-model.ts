import { createSlotSpacingCheck, GAP_EPSILON, getSlotClearance } from "@/lib/collision";
import type { FreeSlot } from "@/types/custom-tray";
import { getFreeSlotProfileGeometry } from "@/lib/slot-definitions";

export const HEIGHT_GROUP_PROTECTION_MM = 1;

export function getHeightGroupSpacing(spacing: number, leftHeight?: number, rightHeight?: number) {
  return leftHeight !== undefined && rightHeight !== undefined && leftHeight !== rightHeight
    ? spacing + HEIGHT_GROUP_PROTECTION_MM
    : spacing;
}

export interface CanvasCollisionInfo {
  boundaryReasons: string[];
  overlapIds: string[];
}

export interface CanvasConnectorPair {
  key: string;
  firstId: string;
  secondId: string;
}

export interface CanvasCollisionState<TSlot extends { id: string }> {
  collisionErrorCount: number;
  boundaryIds: string[];
  collisionMap: Map<string, CanvasCollisionInfo>;
  connectorPairs: CanvasConnectorPair[];
  touchingPairs: Omit<CanvasConnectorPair, "key">[];
  involvedIds: Set<string>;
  slotById: Map<string, TSlot>;
}

export interface CanvasCollisionSpacingOptions<TSlot> {
  maxSpacing?: number;
  getPairSpacing?: (left: TSlot, right: TSlot, baseSpacing: number) => number;
  getBoundaryReasons?: (slot: TSlot) => string[];
}

type CanvasCollisionSlot = Pick<
  FreeSlot,
  | "id"
  | "x"
  | "y"
  | "width"
  | "height"
  | "rotation"
  | "shape"
  | "slotWidth"
  | "slotHeight"
  | "outerOffset"
  | "profileExponent"
>;

export function buildCanvasCollisionState<TSlot extends CanvasCollisionSlot>(
  slots: ReadonlyArray<TSlot>,
  spacing: number,
  ellipseProfileExponent?: number,
  spacingOptions?: CanvasCollisionSpacingOptions<TSlot>,
): CanvasCollisionState<TSlot> {
  const pairs: [string, string][] = [];
  const touchingPairs: CanvasCollisionState<TSlot>["touchingPairs"] = [];
  const expandedBounds = slots
    .map((slot) => {
      const profile = getFreeSlotProfileGeometry(slot);
      const broadPhaseSpacing = spacingOptions?.maxSpacing ?? spacing;
      const margin = Math.max(broadPhaseSpacing / 2, GAP_EPSILON) + profile.outerOffset;
      // 粗筛用旋转外接矩形保守包住整个槽形，采样极值可能漏掉临界欠距。
      const angle = slot.shape === "circle" ? 0 : slot.rotation * Math.PI / 180;
      const cos = Math.abs(Math.cos(angle)), sin = Math.abs(Math.sin(angle));
      const halfW = (profile.width * cos + profile.height * sin) / 2;
      const halfH = (profile.width * sin + profile.height * cos) / 2;

      return {
        slot,
        minX: slot.x - halfW - margin,
        maxX: slot.x + halfW + margin,
        minY: slot.y - halfH - margin,
        maxY: slot.y + halfH + margin,
      };
    })
    .sort((a, b) => a.minX - b.minX);
  const hasConflict = createSlotSpacingCheck(12, ellipseProfileExponent);

  for (let i = 0; i < expandedBounds.length; i += 1) {
    const current = expandedBounds[i];

    for (let j = i + 1; j < expandedBounds.length; j += 1) {
      const other = expandedBounds[j];
      if (other.minX > current.maxX) {
        break;
      }

      if (current.maxY < other.minY || other.maxY < current.minY) {
        continue;
      }

      const pairSpacing =
        spacingOptions?.getPairSpacing?.(current.slot, other.slot, spacing) ??
        spacing;
      // 零间距允许相切，挤出时仍可能多面共边。仅提示，不计入碰撞。
      if (pairSpacing === 0) {
        const gap = getSlotClearance(current.slot, other.slot);
        if (typeof gap === "number" && Math.abs(gap) <= GAP_EPSILON) {
          touchingPairs.push({ firstId: current.slot.id, secondId: other.slot.id });
          continue;
        }
      }
      if (hasConflict(current.slot, other.slot, pairSpacing)) pairs.push([current.slot.id, other.slot.id]);
    }
  }

  return projectCanvasCollisions(slots, pairs, spacingOptions?.getBoundaryReasons, touchingPairs);
}

/** 将间距与边界判定映射到同一份高亮、连线和定位数据。 */
export function projectCanvasCollisions<TSlot extends { id: string }>(
  slots: readonly TSlot[],
  pairs: readonly [string, string][],
  getBoundaryReasons?: (slot: TSlot) => string[],
  touchingPairs: CanvasCollisionState<TSlot>["touchingPairs"] = [],
): CanvasCollisionState<TSlot> {
  const collisionMap = new Map<string, CanvasCollisionInfo>();
  const slotById = new Map<string, TSlot>();
  const boundaryIds: string[] = [];
  const involvedIds = new Set<string>();
  for (const slot of slots) {
    const boundaryReasons = getBoundaryReasons?.(slot) ?? [];
    slotById.set(slot.id, slot);
    collisionMap.set(slot.id, { boundaryReasons, overlapIds: [] });
    if (boundaryReasons.length) boundaryIds.push(slot.id);
  }
  const connectorPairs: CanvasConnectorPair[] = [];
  for (const [firstId, secondId] of pairs) {
    const first = collisionMap.get(firstId), second = collisionMap.get(secondId);
    if (!first || !second) continue;
    first.overlapIds.push(secondId);
    second.overlapIds.push(firstId);
    involvedIds.add(firstId);
    involvedIds.add(secondId);
    connectorPairs.push({ key: [firstId, secondId].sort().join("|"), firstId, secondId });
  }
  return {
    collisionErrorCount: boundaryIds.length + connectorPairs.length,
    boundaryIds,
    collisionMap,
    connectorPairs,
    touchingPairs,
    involvedIds,
    slotById,
  };
}

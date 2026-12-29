import { getFreeSlotProfileGeometry } from "@/lib/slot-definitions";
import {
  analyzeBridgeWarning,
  getConnectivityRadius,
  getEffectiveBridgeGap,
  type BridgeWarning,
} from "@/lib/stepped-connectivity";
import type { ContouredFootprintState } from "@/lib/contoured-footprint-state";
import type { ConstructedSteppedContouredFootprints } from "@/lib/stepped-contoured-footprint";
import { getEffectiveGroupStructureParams } from "@/lib/stepped-group-params";
import type { SteppedLayoutParams } from "@/types/custom-tray";

export function buildSteppedBridgeWarning(
  params: SteppedLayoutParams,
  state: ContouredFootprintState<ConstructedSteppedContouredFootprints>,
): BridgeWarning | null {
  if (state.status !== "ready") return null;
  const circles = new Map(params.slots.map(slot => {
    const { width, height, outerOffset } = getFreeSlotProfileGeometry(slot);
    return [slot.id, {
      id: slot.id, cx: slot.x, cy: slot.y,
      rOuter: getConnectivityRadius(width, height, params.spacing, outerOffset * 2, outerOffset * 2),
    }];
  }));

  // 实际高度带已包含更高层的槽位，也已按平滑结果分件。
  const levels = [...state.value.groups].sort((a, b) => a.columnHeight - b.columnHeight);
  for (const { groupId, footprint } of levels) {
    const group = params.groups.find(g => g.id === groupId)!;
    const { smoothingRadius, disconnectDistance } = getEffectiveGroupStructureParams(group, params);
    const warning = analyzeBridgeWarning(
      footprint.bodies.flatMap(body => body.slotIds.map(id => circles.get(id)!)),
      getEffectiveBridgeGap(smoothingRadius, disconnectDistance),
      footprint.bodyCount,
      { groupId, groupName: group.name },
    );
    if (warning) return warning;
  }
  return null;
}

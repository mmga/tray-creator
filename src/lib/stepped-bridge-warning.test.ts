import { describe, expect, it } from "vitest";
import { STEPPED_LAYOUT_DEFAULTS } from "@/lib/stepped-config";
import { buildSteppedBridgeWarning } from "@/lib/stepped-bridge-warning";
import { steppedContouredStateForTest } from "@/test/contoured-state";
import type { SteppedLayoutParams } from "@/types/custom-tray";

function warning(params: SteppedLayoutParams) {
  return buildSteppedBridgeWarning(params, steppedContouredStateForTest(params));
}

describe("stepped bridge warning", () => {
  it("提示按本层平滑后的实际底板数计算，矩形与未接通的圆槽不报桥接", () => {
    const params = {
      ...STEPPED_LAYOUT_DEFAULTS,
      spacing: 3, smoothingRadius: 1, disconnectDistance: 12,
      slots: [20, 60, 90].map((x, i) => ({
        id: String(i), x, y: 25, shape: "circle" as const, width: 25, height: 25,
        slotWidth: 25.6, slotHeight: 25.6, rotation: 0, groupId: STEPPED_LAYOUT_DEFAULTS.groups[0].id,
      })),
    };
    expect(warning(params)).toBeNull();
    const joined = { ...params, smoothingRadius: 60 };
    expect(warning(joined)).toMatchObject({ separatedClusterCount: 2, mergedClusterCount: 1 });
    expect(warning({ ...joined, disconnectDistance: 1 })).toBeNull();
    expect(warning({ ...joined, footprintStyle: "rectangular" })).toBeNull();
  });

  it("returns null when no group can be merged", () => {
    expect(
      warning({
        ...STEPPED_LAYOUT_DEFAULTS,
        slots: [
          {
            id: "slot-1",
            x: 40,
            y: 40,
            shape: "circle",
            width: 25,
            height: 25,
            rotation: 0,
            groupId: STEPPED_LAYOUT_DEFAULTS.groups[0].id,
          },
        ],
      }),
    ).toBeNull();
  });

  it("uses higher-group context and group overrides when emitting warnings", () => {
    const lowGroup = {
      ...STEPPED_LAYOUT_DEFAULTS.groups[0],
      id: "low",
      name: "低层组",
      bottomHeight: 10,
      useGroupSmoothingRadius: true,
      groupSmoothingRadius: 6,
    };
    const highGroup = {
      ...STEPPED_LAYOUT_DEFAULTS.groups[0],
      id: "high",
      name: "高层组",
      bottomHeight: 20,
    };

    expect(
      warning({
        ...STEPPED_LAYOUT_DEFAULTS,
        smoothingRadius: 0,
        groups: [lowGroup, highGroup],
        slots: [
          {
            id: "low-1",
            x: 0,
            y: 0,
            shape: "circle",
            width: 25,
            height: 25,
            rotation: 0,
            groupId: lowGroup.id,
          },
          {
            id: "high-1",
            x: 39,
            y: 0,
            shape: "circle",
            width: 25,
            height: 25,
            rotation: 0,
            groupId: highGroup.id,
          },
          {
            id: "high-2",
            x: 78,
            y: 0,
            shape: "circle",
            width: 25,
            height: 25,
            rotation: 0,
            groupId: highGroup.id,
          },
        ],
      }),
    ).toEqual({
      groupId: "low",
      groupName: "低层组",
      separatedClusterCount: 3,
      mergedClusterCount: 1,
      effectiveBridgeGap: 6,
    });
  });
});

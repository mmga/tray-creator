import { describe, expect, it } from "vitest";
import { geometries } from "@jscad/modeling";
import downloadedTwoHeightRecessFixture from "@/lib/fixtures/tray-stepped-cad-download-two-height-recess.json";
import { buildSteppedCadFeatureGraph } from "@/test/contoured-state";
import { buildSteppedCadSplitProfilePlan } from "@/lib/stepped-cad-split-profiles";
import { buildSteppedCadSplitPartitionPlan } from "@/lib/stepped-cad-split-partition-plan";
import type { SteppedLayoutParams } from "@/types/custom-tray";

function buildPlan(params: SteppedLayoutParams) {
  const graph = buildSteppedCadFeatureGraph(params);
  const partitionPlan = buildSteppedCadSplitPartitionPlan({
    graph,
    layoutGroups: params.groups,
    rectangular: params.footprintStyle === "rectangular",
  });
  return buildSteppedCadSplitProfilePlan({
    partitionPlan,
    params: {
      splitGrooveDepth: params.splitGrooveDepth,
      splitGrooveType: params.splitGrooveType,
      enableSplitRecess: params.enableSplitRecess,
      enableSplitLocators: params.enableSplitLocators,
      splitAssemblyMode: params.splitAssemblyMode,
    },
  });
}

function buildBaseParams(): SteppedLayoutParams {
  return {
    trayWidth: 260,
    trayDepth: 260,
    enableSplitAssembly: true,
    slots: [
      {
        id: "slot-low",
        x: 130,
        y: 130,
        shape: "circle",
        width: 28,
        height: 28,
        rotation: 0,
        groupId: "group-low",
      },
      {
        id: "slot-high",
        x: 130,
        y: 130,
        shape: "circle",
        width: 28,
        height: 28,
        rotation: 0,
        groupId: "group-high",
      },
    ],
    groups: [
      {
        id: "group-low",
        name: "低层",
        color: "#22c55e",
        bottomHeight: 10,
        useGroupSmoothingRadius: false,
        groupSmoothingRadius: 0,
        useGroupDisconnectDistance: false,
        groupDisconnectDistance: 0,
      },
      {
        id: "group-high",
        name: "高层",
        color: "#3b82f6",
        bottomHeight: 20,
        useGroupSmoothingRadius: false,
        groupSmoothingRadius: 0,
        useGroupDisconnectDistance: false,
        groupDisconnectDistance: 0,
      },
    ],
    spacing: 0,
    holeDepth: 3,
    splitGrooveDepth: 2,
    smoothingRadius: 0,
    disconnectDistance: 0,
    enableBaseHole: false,
    baseHoleSize: "25",
    baseHoleStructure: "none",
    magnetPostHoleDiameter: 5,
    magnetPostHoleDepth: 2,
  };
}

describe("stepped cad split profiles", () => {
  it.each([
    [false, "profile"], [true, "profile"], [true, "inset"],
  ] as const)("中间层仅高 1 mm 时，两侧榫头分别贴合各自槽底（装配槽 %s，%s）", (enableSplitRecess, splitGrooveType) => {
    const params = { ...buildBaseParams(), enableSplitRecess, splitGrooveType };
    params.groups.push({ ...params.groups[0], id: "mid", bottomHeight: 11 });
    params.slots.push({ ...params.slots[0], id: "slot-mid", groupId: "mid" });
    const { units: [lower, middle, upper] } = buildPlan(params);
    expect(lower.layerProfiles.find(layer => layer.kind === "body-band")?.toHeight).toBe(9);
    expect(middle.layerProfiles.find(layer => layer.kind === "tenon-band")?.fromHeight).toBe(9);
    expect(upper.layerProfiles.find(layer => layer.kind === "tenon-band")?.fromHeight).toBe(10);
  });

  it("归并上件与独立薄上件共用同一槽底时，所有榫头取相同深度", () => {
    const params = { ...buildBaseParams(), enableSplitRecess: true, holeDepth: 0.6, spacing: 5 };
    const mid = { ...params.groups[1], id: "mid", bottomHeight: 11.4 };
    params.groups.push(mid, { ...mid, id: "other", splitPartGroupId: "group-high" });
    params.slots = ["group-low", "mid", "other", "group-high"].map((groupId, i) => ({
      ...params.slots[0], id: String(i), groupId, x: 60 + i * 36,
    }));
    const { interfaces } = buildPlan(params);
    const seam = interfaces.filter(item => item.state === "active" && item.interfaceHeight === 10);
    expect(seam).toHaveLength(2);
    for (const profile of seam) expect(profile.depth).toBeCloseTo(1.4, 5);
  });

  it("suppresses inset recess interfaces when the upper contact outline vanishes after inset", () => {
    const params: SteppedLayoutParams = {
      ...buildBaseParams(),
      slots: [
        {
          ...buildBaseParams().slots[0],
          width: 24,
          height: 24,
        },
        {
          ...buildBaseParams().slots[1],
          width: 1.5,
          height: 1.5,
        },
      ],
      enableSplitRecess: true,
      splitGrooveType: "inset",
    };
    const plan = buildPlan(params);
    const profile = plan.interfaces[0];

    expect(profile).toBeDefined();
    expect(profile.state).toBe("suppressed-empty-inset");
    expect(profile.maleFootprint).toBeNull();
    expect(profile.femaleFootprint).toBeNull();
    expect(
      plan.issues.some(
        (issue) =>
          issue.code === "empty-male-after-inset" &&
          issue.interfaceHeight === 10,
      ),
    ).toBe(true);
    const lowerUnit = plan.units.find((unit) => unit.baseHeight === 0);
    const upperUnit = plan.units.find((unit) => unit.baseHeight === 10);

    expect(
      lowerUnit?.layerProfiles.some(
        (layer) => layer.kind === "recess-shell-band",
      ),
    ).toBe(false);
    expect(
      upperUnit?.layerProfiles.some((layer) => layer.kind === "tenon-band"),
    ).toBe(false);
  });

  it("keeps merged multi-group units on a single active recess interface", () => {
    const params: SteppedLayoutParams = {
      ...buildBaseParams(),
      slots: [
        {
          id: "slot-low-left",
          x: 80,
          y: 130,
          shape: "circle",
          width: 26,
          height: 26,
          rotation: 0,
          groupId: "group-low-left",
        },
        {
          id: "slot-low-right",
          x: 180,
          y: 130,
          shape: "circle",
          width: 26,
          height: 26,
          rotation: 0,
          groupId: "group-low-right",
        },
        {
          id: "slot-high-left",
          x: 80,
          y: 130,
          shape: "circle",
          width: 26,
          height: 26,
          rotation: 0,
          groupId: "group-high-left",
        },
        {
          id: "slot-high-right",
          x: 180,
          y: 130,
          shape: "circle",
          width: 26,
          height: 26,
          rotation: 0,
          groupId: "group-high-right",
        },
      ],
      groups: [
        {
          id: "group-low-left",
          name: "低层左",
          color: "#22c55e",
          bottomHeight: 10,
          useGroupSmoothingRadius: false,
          groupSmoothingRadius: 0,
          useGroupDisconnectDistance: false,
          groupDisconnectDistance: 0,
          splitPartGroupId: "group-low-right",
        },
        {
          id: "group-low-right",
          name: "低层右",
          color: "#16a34a",
          bottomHeight: 10,
          useGroupSmoothingRadius: false,
          groupSmoothingRadius: 0,
          useGroupDisconnectDistance: false,
          groupDisconnectDistance: 0,
        },
        {
          id: "group-high-left",
          name: "高层左",
          color: "#3b82f6",
          bottomHeight: 20,
          useGroupSmoothingRadius: false,
          groupSmoothingRadius: 0,
          useGroupDisconnectDistance: false,
          groupDisconnectDistance: 0,
          splitPartGroupId: "group-high-right",
        },
        {
          id: "group-high-right",
          name: "高层右",
          color: "#2563eb",
          bottomHeight: 20,
          useGroupSmoothingRadius: false,
          groupSmoothingRadius: 0,
          useGroupDisconnectDistance: false,
          groupDisconnectDistance: 0,
        },
      ],
      enableSplitRecess: true,
      splitGrooveType: "inset",
    };
    const plan = buildPlan(params);
    const lowUnit = plan.units.find((unit) => unit.baseHeight === 0);
    const highUnit = plan.units.find((unit) => unit.baseHeight === 10);
    const profile = plan.interfaces.find((item) => item.state === "active");

    expect(plan.interfaces).toHaveLength(1);
    expect(lowUnit?.groupIds).toHaveLength(2);
    expect(highUnit?.groupIds).toHaveLength(2);
    expect(profile).toBeDefined();
    expect(profile?.maleFootprint).not.toBeNull();
    expect(profile?.femaleFootprint).not.toBeNull();
    expect(plan.issues).toEqual([]);
  });

  it("keeps the two-height recess lower shell as one planned shell band", () => {
    const params = {
      ...downloadedTwoHeightRecessFixture.params,
      splitGrooveDepth: 2,
      enableSplitRecess: true,
      enableSplitLocators: false,
    } as unknown as SteppedLayoutParams;
    const plan = buildPlan(params);
    const lowUnit = plan.units.find((unit) =>
      unit.groupIds.includes("9424be58-80a2-4faf-b54d-b447aede6cb7"),
    );
    const highUnit = plan.units.find((unit) =>
      unit.groupIds.includes("stepped-default-group"),
    );

    expect(lowUnit).toBeDefined();
    const shells = lowUnit!.layerProfiles.filter((layer) => layer.kind === "recess-shell-band");
    expect(shells).toHaveLength(1);
    expect(geometries.geom2.toOutlines(shells[0].footprint)).toHaveLength(1);
    expect(lowUnit?.layerProfiles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "body-band",
          fromHeight: 0,
          toHeight: 18,
        }),
        expect.objectContaining({
          kind: "recess-shell-band",
          fromHeight: 18,
          toHeight: 20,
          interfaceHeight: 20,
        }),
      ]),
    );
    expect(highUnit).toBeDefined();
    expect(highUnit?.layerProfiles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "tenon-band",
          fromHeight: 18,
          toHeight: 20,
          interfaceHeight: 20,
        }),
        expect.objectContaining({
          kind: "body-band",
          fromHeight: 20,
          toHeight: 31,
        }),
      ]),
    );
  });
});

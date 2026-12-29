import { describe, expect, it } from "vitest";
import { measureArea, measureBoundingBox, measureVolume } from "@jscad/modeling/src/measurements";
import { poly3 } from "@jscad/modeling/src/geometries";
import { BASE_HOLE_CONFIG } from "@/lib/config";
import { inspectRectangularSteppedSlots } from "@/lib/stepped-cad-feature-graph";
import { triangulateJscad } from "@/lib/jscad-triangulation";
import { openEdges } from "@/lib/mesh-junctions";
import { createSteppedBaseHoleConstructionPlan } from "@/lib/base-hole-planning";
import { exportStl } from "@/lib/stl-export";
import {
  buildSteppedCadFeatureGraph,
  createSteppedCadSplitParts,
  createSteppedCadTrayModel,
} from "@/test/contoured-state";
import type { SteppedLayoutParams } from "@/types/custom-tray";

function createParams(): SteppedLayoutParams {
  return {
    trayWidth: 260,
    trayDepth: 260,
    enableSplitAssembly: true,
    slots: [
      {
        id: "slot-low",
        x: 80,
        y: 120,
        shape: "circle",
        width: 25,
        height: 25,
        rotation: 0,
        groupId: "group-low",
      },
      {
        id: "slot-high",
        x: 140,
        y: 120,
        shape: "circle",
        width: 25,
        height: 25,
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
        groupSmoothingRadius: 60,
        useGroupDisconnectDistance: false,
        groupDisconnectDistance: 0,
      },
      {
        id: "group-high",
        name: "高层",
        color: "#3b82f6",
        bottomHeight: 20,
        useGroupSmoothingRadius: false,
        groupSmoothingRadius: 60,
        useGroupDisconnectDistance: false,
        groupDisconnectDistance: 0,
      },
    ],
    spacing: 5,
    holeDepth: 3,
    splitGrooveDepth: 2,
    smoothingRadius: 60,
    disconnectDistance: 0,
    baseHoleStructure: "none",
    magnetPostHoleDiameter: 5,
    magnetPostHoleDepth: 2,
    baseHoleSize: "25",
  };
}

function countCavityWallFacesNear(
  geometry: { polygons: { vertices: number[][] }[] },
  center: { x: number; y: number },
  radius: number,
  zMin: number,
  zMax: number,
) {
  return geometry.polygons.filter((polygon) => {
    const zValues = polygon.vertices.map((vertex) => vertex[2] ?? 0);
    const polygonMinZ = Math.min(...zValues);
    const polygonMaxZ = Math.max(...zValues);
    if (
      polygonMaxZ - polygonMinZ < 0.5 ||
      polygonMinZ < zMin - 0.05 ||
      polygonMaxZ > zMax + 0.05
    ) {
      return false;
    }

    return polygon.vertices.every((vertex) => {
      const dx = (vertex[0] ?? 0) - center.x;
      const dy = (vertex[1] ?? 0) - center.y;
      return Math.abs(Math.hypot(dx, dy) - radius) < 0.2;
    });
  }).length;
}

function countHorizontalFacesNear(
  geometry: { polygons: { vertices: number[][] }[] },
  z: number,
) {
  return geometry.polygons.filter((polygon) => {
    if (polygon.vertices.length < 3) {
      return false;
    }

    return polygon.vertices.every(
      (vertex) => Math.abs((vertex[2] ?? 0) - z) < 0.01,
    );
  }).length;
}

function polygonArea2d(polygon: { vertices: number[][] }) {
  let area = 0;
  for (let index = 0; index < polygon.vertices.length; index += 1) {
    const current = polygon.vertices[index];
    const next = polygon.vertices[(index + 1) % polygon.vertices.length];
    area += (current[0] ?? 0) * (next[1] ?? 0);
    area -= (next[0] ?? 0) * (current[1] ?? 0);
  }
  return Math.abs(area) / 2;
}

function sumHorizontalFaceAreaNear(
  geometry: { polygons: { vertices: number[][] }[] },
  z: number,
) {
  return geometry.polygons
    .filter((polygon) => {
      if (polygon.vertices.length < 3) {
        return false;
      }

      return polygon.vertices.every(
        (vertex) => Math.abs((vertex[2] ?? 0) - z) < 0.01,
      );
    })
    .reduce((total, polygon) => total + polygonArea2d(polygon), 0);
}

function expectPartHasBaseHoleCavity(
  geometry: { polygons: { vertices: number[][] }[] },
  baseHole: ReturnType<typeof buildSteppedCadFeatureGraph>["baseHoles"][number],
) {
  const preset = BASE_HOLE_CONFIG.presets[baseHole.baseHoleSize];
  const zMin =
    baseHole.baseThickness - BASE_HOLE_CONFIG.topWall - preset.depth;
  const zMax = zMin + preset.depth;

  expect(
    countCavityWallFacesNear(
      geometry,
      { x: baseHole.cx, y: baseHole.cy },
      preset.diameter / 2,
      zMin,
      zMax,
    ),
  ).toBeGreaterThan(0);
}

describe("CAD Stepped Construction geometry", () => {
  it.each([
    [290, 120, 4],
    [272.8, 120, 4],
    [264, 264, 30],
  ])("固定矩形的槽在 (%s, %s) 与圆角 %s 的所属层没有共同面积时拒绝整件和分件", (x, y, cornerRadius) => {
    const params = createParams();
    params.footprintStyle = "rectangular";
    params.traySizingMode = "fixed";
    params.cornerRadius = cornerRadius;
    Object.assign(params.slots[0], { x, y });
    expect(() => createSteppedCadTrayModel(params)).toThrow("没有切入所属层");
    expect(() => createSteppedCadSplitParts(params)).toThrow("没有切入所属层");
  });

  it.each([
    ["完全分离", [55, 70], [227, 70], 4],
    ["侧面相切", [55, 70], [197.8, 70], 4],
    ["落在圆角外", [55, 70], [194, 124], 30],
    ["下层槽口切掉全部接触面", [171.5, 104], [196, 126], 0],
  ] as const)("矩形阶梯拦截悬空上层，%s", (_, low, high, radius) => {
    const params = createParams();
    Object.assign(params, { footprintStyle: "rectangular", traySizingMode: "fixed", trayWidth: 180, trayDepth: 110, cornerRadius: radius });
    Object.assign(params.slots[0], { x: low[0], y: low[1] });
    Object.assign(params.slots[1], { x: high[0], y: high[1] });
    expect(() => createSteppedCadTrayModel(params)).toThrow("上层悬空");
    expect(() => createSteppedCadSplitParts(params)).toThrow("上层悬空");
  });

  it("上层可以经相连分组支撑，分开后只定位没有接触面的那一组", () => {
    const params = createParams();
    Object.assign(params, { footprintStyle: "rectangular", traySizingMode: "fixed", trayWidth: 180 });
    params.slots[1].x = 170;
    params.groups.push({ ...params.groups[1], id: "top", bottomHeight: 30 });
    params.slots.push({ ...params.slots[1], id: "top-slot", groupId: "top", x: 205 });
    expect(inspectRectangularSteppedSlots(params)?.floating).toEqual([]);
    expect(measureVolume(createSteppedCadTrayModel(params))).toBeGreaterThan(0);
    params.slots[2].x = 227;
    expect(inspectRectangularSteppedSlots(params)?.floating).toEqual(["top-slot"]);
  });

  it("部分切边时仍然保留槽形并允许导出，休眠的固定尺寸不限制自动包络", () => {
    const params = createParams();
    params.footprintStyle = "rectangular";
    params.traySizingMode = "fixed";
    params.slots[0].x = 12.799;
    expect(inspectRectangularSteppedSlots(params)?.clipped).toEqual(["slot-low"]);
    expect(measureVolume(createSteppedCadTrayModel(params))).toBeGreaterThan(0);
    params.slots[0].x = -40;
    params.traySizingMode = "auto";
    expect(inspectRectangularSteppedSlots(params)?.blockingReason).toBeFalsy();
    expect(measureVolume(createSteppedCadTrayModel(params))).toBeGreaterThan(0);
  });

  it.each(["contoured", "rectangular"] as const)("无槽的 %s 阶梯不能导出占位实体", footprintStyle => {
    const params = { ...createParams(), footprintStyle, slots: [] };
    expect(() => createSteppedCadTrayModel(params)).toThrow("至少添加一个凹槽");
    expect(createSteppedCadSplitParts(params)).toEqual([]);
  });

  it("builds a non-empty main tray", () => {
    const geometry = createSteppedCadTrayModel(createParams());
    expect(measureVolume(geometry)).toBeGreaterThan(0);
  });

  it.each([["20", 2.2], ["25", 2.4]] as const)(
    "25 mm 槽按所选 %s mm 磁片自动增厚，整件和分件均保留实际磁吸腔",
    (smallBaseHoleSize, thickness) => {
      const base = createParams();
      const params: SteppedLayoutParams = {
        ...base, footprintStyle: "rectangular", baseHoleStructure: "magnetic-base-hole",
        smallBaseHoleSize, groups: [{ ...base.groups[0], bottomHeight: 3 }], slots: [base.slots[0]],
      };
      const [hole] = buildSteppedCadFeatureGraph(params).baseHoles;
      expect(hole.baseHoleSize).toBe(smallBaseHoleSize);
      expect(hole.baseThickness).toBeCloseTo(thickness, 6);
      const [part] = createSteppedCadSplitParts(params);
      for (const model of [createSteppedCadTrayModel(params), part.geometry]) {
        expectPartHasBaseHoleCavity(model, hole);
      }
    },
  );

  it("cuts magnetic base holes from the layered CAD main tray", () => {
    const baseParams = createParams();
    const params = {
      ...baseParams,
      groups: [
        {
          ...baseParams.groups[0],
          bottomHeight: 8,
        },
        {
          ...baseParams.groups[1],
          bottomHeight: 12,
        },
      ],
      slots: [
        {
          ...baseParams.slots[0],
          width: 40,
          height: 40,
        },
        {
          ...baseParams.slots[1],
          width: 60,
          height: 60,
        },
      ],
    };
    const plainModel = createSteppedCadTrayModel({
      ...params,
      baseHoleStructure: "none",
    });
    const magnetModel = createSteppedCadTrayModel({
      ...params,
      baseHoleStructure: "magnetic-base-hole",
    });

    expect(measureVolume(magnetModel)).toBeLessThan(measureVolume(plainModel));
  });

  it.each([10, 3])("同高矩形组共用底层，输入高度 %s 时每个组都切出磁吸腔", (height) => {
    const base = createParams();
    const params: SteppedLayoutParams = {
      ...base, footprintStyle: "rectangular", baseHoleStructure: "magnetic-base-hole",
      groups: base.groups.map((group) => ({ ...group, bottomHeight: height })),
    };
    const plan = createSteppedBaseHoleConstructionPlan(params);
    expect(plan.violations).toEqual([]);
    const graph = buildSteppedCadFeatureGraph(params);
    expect(graph.layers).toHaveLength(1);
    expect(graph.baseHoles).toHaveLength(2);
    const model = createSteppedCadTrayModel(params);
    for (const hole of graph.baseHoles) expectPartHasBaseHoleCavity(model, hole);
  });

  it("带圆角的固定阶梯沿直边恰好保留 0.6 mm 磁吸孔侧壁", () => {
    const base = createParams();
    const plan = (x: number) => createSteppedBaseHoleConstructionPlan({
      ...base, footprintStyle: "rectangular", traySizingMode: "fixed",
      trayWidth: 100, trayDepth: 100, cornerRadius: 4,
      baseHoleStructure: "magnetic-base-hole", smallBaseHoleSize: "25",
      slots: [{ ...base.slots[0], x, y: 50 }],
    });
    expect(plan(13.2).blocked).toBe(false);
    expect(plan(13.199).blocked).toBe(true);
  });

  it("高组磁吸腔位于连续底层时使用底层材料，跨入窄上层时仍阻断", () => {
    const base = createParams();
    const plan = (height: number) => createSteppedBaseHoleConstructionPlan({
      ...base, footprintStyle: "rectangular", traySizingMode: "fixed",
      baseHoleStructure: "magnetic-base-hole", smallBaseHoleSize: "25",
      boundarySpacingIndependent: true, boundarySpacing: 0,
      groups: [base.groups[0], { ...base.groups[1], bottomHeight: height }],
    });
    // 槽深 3 mm，腔顶低于槽底 0.6 mm，底层顶面为 10 mm。
    expect(plan(13.6).blocked).toBe(false);
    expect(plan(13.601).violations.map(({ slotIds }) => slotIds)).toEqual([["slot-high"]]);
  });

  it.each([
    { rise: 2, groove: 0, locators: false, blocked: true },
    { rise: 5.399, groove: 0, locators: false, blocked: true },
    { rise: 5.4, groove: 0, locators: false, blocked: false },
    { rise: 3.4, groove: 2, locators: false, blocked: false },
    { rise: 5.4, groove: 2, locators: true, blocked: true },
    { rise: 7.2, groove: 2, locators: true, blocked: false },
  ])("阶梯分件按实际高度差 $rise、榫深 $groove 和定位孔 $locators 保护封闭磁吸腔", ({
    rise, groove, locators, blocked,
  }) => {
    const base = createParams();
    const params: SteppedLayoutParams = {
      ...base, footprintStyle: "rectangular", baseHoleStructure: "magnetic-base-hole",
      smallBaseHoleSize: "25", splitGrooveDepth: groove, enableSplitRecess: false,
      enableSplitLocators: locators,
      groups: [base.groups[0], { ...base.groups[1], bottomHeight: 10 + rise }],
    };
    const hole = buildSteppedCadFeatureGraph(params).baseHoles[1];
    expectPartHasBaseHoleCavity(createSteppedCadTrayModel(params), hole);
    if (blocked) {
      expect(() => createSteppedCadSplitParts(params)).toThrow(/高层.*磁吸孔/);
    } else {
      const parts = createSteppedCadSplitParts(params);
      expectPartHasBaseHoleCavity(parts[1].geometry, hole);
    }
  });

  it.each([[3.6, 52], [10, 65]])("榫头顶点靠近舍入边界时仍能闭合导出（高差 %s，中心距 %s）", async (rise, pitch) => {
    const base = createParams();
    const parts = createSteppedCadSplitParts({
      ...base, footprintStyle: "rectangular", traySizingMode: "auto", cornerRadius: 4,
      baseHoleStructure: "magnetic-base-hole", smallBaseHoleSize: "25",
      splitGrooveType: "profile", enableSplitRecess: false, enableSplitLocators: false,
      slots: base.slots.map((slot, i) => ({ ...slot, x: 55 + i * pitch, y: 70 })),
      groups: [base.groups[0], { ...base.groups[1], bottomHeight: 10 + rise }],
    });
    await exportStl(parts[1].geometry, "高层.stl", true);
  });

  it.each([12, 30, 60])("上下层共用圆弧时保留槽底并闭合导出，平滑半径 %s mm", async smoothingRadius => {
    const base = createParams();
    const groups = [12, 20, 28].map((bottomHeight, i) => ({
      ...base.groups[0], id: `g${i}`, bottomHeight,
    }));
    const params: SteppedLayoutParams = {
      ...base, groups, smoothingRadius, footprintStyle: "contoured",
      slots: groups.map((group, i) => ({
        ...base.slots[0], id: `s${i}`, groupId: group.id, x: 48 + i * 39, y: 54 + i * 1.8,
      })),
    };
    const graph = buildSteppedCadFeatureGraph(params);
    const expected = graph.layers.reduce((sum, layer) => sum +
      measureArea(layer.footprint) * (layer.toHeight - layer.fromHeight), 0)
      - graph.slotHoles.reduce((sum, hole) => sum + measureArea(hole.profile) * hole.depth, 0);
    const model = createSteppedCadTrayModel(params);
    expect(Math.abs(measureVolume(model) - expected)).toBeLessThan(0.5);
    await exportStl(model, "圆弧阶梯.stl", true);
  });

  it("相邻圆连接处的凹角不丢失底面", async () => {
    const base = createParams();
    const params: SteppedLayoutParams = {
      ...base, traySizingMode: "auto", footprintStyle: "contoured", spacing: 7.2, smoothingRadius: 0,
      slots: [
        { ...base.slots[0], x: 41.8, y: 86.8, width: 27.2, height: 27.2 },
        { ...base.slots[0], id: "second", x: 41.5, y: 127.6 },
      ],
    };
    const model = createSteppedCadTrayModel(params);
    const bottom = model.polygons.filter(face => face.vertices.every(v => v[2] === 0));
    expect(bottom.reduce((area, face) => area + poly3.measureArea(face), 0)).toBeCloseTo(2640.5165, 2);
    await exportStl(model, "双圆底面.stl", true);
  });

  it("错位圆槽的装配槽口和外壁在三角化时直接配对", () => {
    const base = createParams();
    const groups = [12, 20, 28].map((bottomHeight, i) => ({
      ...base.groups[0], id: `g${i}`, bottomHeight,
    }));
    const parts = createSteppedCadSplitParts({
      ...base, groups, footprintStyle: "contoured", smoothingRadius: 30,
      enableSplitRecess: true, enableSplitLocators: false, splitGrooveType: "profile",
      slots: [32, 25, 28.5].map((width, i) => ({
        ...base.slots[0], id: `s${i}`, groupId: groups[i].id, width, height: width,
        x: 48 + i * 44, y: 54 + i * 1.8,
      })),
    });
    expect(parts).toHaveLength(3);
    for (const part of parts) {
      expect(openEdges(triangulateJscad(part.geometry).map(face => face.vertices))).toEqual([]);
    }
  });

  it("builds one split part per isolated split unit", () => {
    const parts = createSteppedCadSplitParts(createParams());
    expect(parts).toHaveLength(2);
    expect(parts.map((part) => part.label)).toEqual(["低层", "高层"]);
    expect(parts.map((part) => part.fromHeight)).toEqual([0, 10]);
    expect(parts.map((part) => part.toHeight)).toEqual([10, 20]);
  });

  it("cuts CAD magnetic cavities in every split part that owns slots", () => {
    const params = {
      ...createParams(),
      slots: createParams().slots.map((slot) => ({
        ...slot,
        width: slot.id === "slot-high" ? 60 : 40,
        height: slot.id === "slot-high" ? 60 : 40,
      })),
    };
    const graph = buildSteppedCadFeatureGraph({
      ...params,
      baseHoleStructure: "magnetic-base-hole",
    });
    const lowBaseHole = graph.baseHoles.find((hole) => hole.groupId === "group-low");
    const highBaseHole = graph.baseHoles.find((hole) => hole.groupId === "group-high");
    const plainParts = createSteppedCadSplitParts({
      ...params,
      baseHoleStructure: "none",
    });
    const magnetParts = createSteppedCadSplitParts({
      ...params,
      baseHoleStructure: "magnetic-base-hole",
    });

    expect(lowBaseHole).toBeDefined();
    expect(highBaseHole).toBeDefined();
    expect(measureVolume(magnetParts[0].geometry)).toBeLessThan(
      measureVolume(plainParts[0].geometry),
    );
    expect(measureVolume(magnetParts[1].geometry)).toBeLessThan(
      measureVolume(plainParts[1].geometry),
    );
    expectPartHasBaseHoleCavity(
      magnetParts[0].geometry as unknown as { polygons: { vertices: number[][] }[] },
      lowBaseHole!,
    );
    expectPartHasBaseHoleCavity(
      magnetParts[1].geometry as unknown as { polygons: { vertices: number[][] }[] },
      highBaseHole!,
    );
  });

  it("cuts exact magnet post holes from circular and elliptical slot floors", () => {
    const baseParams = createParams();
    const params: SteppedLayoutParams = {
      ...baseParams,
      baseHoleStructure: "magnet-post-hole",
      magnetPostHoleDiameter: 6,
      magnetPostHoleDepth: 4,
      groups: baseParams.groups.map((group) => ({ ...group, bottomHeight: 6 })),
      slots: [
        baseParams.slots[0],
        {
          ...baseParams.slots[1],
          shape: "ellipse",
          width: 40,
          height: 25,
        },
      ],
    };
    const graph = buildSteppedCadFeatureGraph(params);
    const plainModel = createSteppedCadTrayModel({
      ...params,
      baseHoleStructure: "none",
      groups: params.groups.map((group) => ({ ...group, bottomHeight: 8 })),
    });
    const postModel = createSteppedCadTrayModel(params);

    expect(graph.magnetPostHoles).toHaveLength(2);
    expect(graph.magnetPostHoles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ diameter: 6, depth: 3, topHeight: 4 }),
      ]),
    );
    expect(graph.groups.every((group) => group.columnHeight >= 7)).toBe(true);
    expect(measureVolume(postModel)).toBeLessThan(measureVolume(plainModel));
    const floors = sumHorizontalFaceAreaNear(postModel, 1);
    expect(floors / (2 * Math.PI * 3 ** 2)).toBeCloseTo(1, 2);
  });

  it("底板孔位问题可供排布判定，直接生成整件或分件仍严格拦截", () => {
    const params = createParams();
    params.baseHoleStructure = "magnetic-base-hole";
    params.smallBaseHoleSize = "25";
    params.footprintStyle = "rectangular";
    params.traySizingMode = "fixed";
    params.slots[0].x = 12.8;
    expect(buildSteppedCadFeatureGraph(params).baseHolePlan.blocked).toBe(true);
    expect(() => createSteppedCadTrayModel(params)).toThrow(/底板孔位不适配.*侧壁/);
    expect(() => createSteppedCadSplitParts(params)).toThrow(/底板孔位不适配.*侧壁/);
  });

  it("阶梯特征图保留同槽两孔及各层实际安装面", () => {
    const base = createParams();
    const primary = base.slots[0];
    const params: SteppedLayoutParams = {
      ...base, baseHoleStructure: "magnet-post-hole",
      groups: base.groups.map((group, index) => ({ ...group, bottomHeight: 8 + 4 * index })),
      magnetPostHoles: {
        schemaVersion: 1,
        defaultPattern: { diameter: 5, depth: 2, holes: [] },
        overridesByTargetId: { [primary.id]: { diameter: 4, depth: 1, holes: [
          { id: "left", offsetX: -5, offsetY: 0 },
          { id: "right", offsetX: 5, offsetY: 0, depth: 2 },
        ] } },
      },
    };
    const graph = buildSteppedCadFeatureGraph(params);
    expect(graph.baseHolePlan?.blocked).toBe(false);
    expect(graph.magnetPostHoles).toMatchObject([
      { slotId: primary.id, groupId: primary.groupId, depth: 1 },
      { slotId: primary.id, groupId: primary.groupId, depth: 2 },
    ]);
    expect(graph.magnetPostHoles[0].id).not.toBe(graph.magnetPostHoles[1].id);
    expect(graph.magnetPostHoles[0].topHeight).toBe(8 - params.holeDepth);
    expect(measureVolume(createSteppedCadTrayModel(params))).toBeGreaterThan(0);
    const parts = createSteppedCadSplitParts(params);
    expect(parts).toHaveLength(base.groups.length);
    const firstPart = parts[0].geometry;
    for (const hole of graph.magnetPostHoles) {
      expect(countCavityWallFacesNear(firstPart, { x: hole.cx, y: hole.cy }, hole.diameter / 2,
        hole.topHeight - hole.depth, hole.topHeight)).toBeGreaterThan(0);
      const floor = sumHorizontalFaceAreaNear(firstPart, hole.topHeight - hole.depth);
      expect(floor / (Math.PI * (hole.diameter / 2) ** 2)).toBeCloseTo(1, 2);
    }
  });

  it.each([
    { rise: 3.8, locators: false, blocked: true },
    { rise: 4, locators: false, blocked: false },
    { rise: 5.6, locators: true, blocked: true },
    { rise: 5.8, locators: true, blocked: false },
  ])("旧版中心桩孔的补强按高度差 $rise 和定位孔 $locators 检查装配干涉", ({
    rise, locators, blocked,
  }) => {
    const base = createParams();
    const params: SteppedLayoutParams = {
      ...base, groups: base.groups.map((group, i) => ({ ...group, bottomHeight: 10 + i * rise })),
      footprintStyle: "contoured", baseHoleStructure: "magnet-post-hole",
      enableSplitRecess: true, enableSplitLocators: locators, splitGrooveType: "profile",
    };
    expect(measureVolume(createSteppedCadTrayModel(params))).toBeGreaterThan(0);
    if (blocked) expect(() => createSteppedCadSplitParts(params)).toThrow(/槽位 2.*磁铁桩孔补强.*装配干涉.*孔深/);
    else expect(createSteppedCadSplitParts(params)).toHaveLength(2);
  });

  it("多孔补强按最深桩孔逐层测交，允许贴底、拒绝超过体积阈值的薄层干涉", () => {
    const params: SteppedLayoutParams = {
      ...createParams(), footprintStyle: "rectangular", enableSplitRecess: true, splitGrooveType: "profile",
      enableSplitLocators: false, baseHoleStructure: "magnet-post-hole",
      magnetPostHoles: {
        schemaVersion: 1, overridesByTargetId: {},
        defaultPattern: { diameter: 4, depth: 1, holes: [
          { id: "left", offsetX: -5, offsetY: 0, depth: 1.5 },
          { id: "right", offsetX: 5, offsetY: 0 },
        ] },
      },
    };
    // 下层装配槽底 Z=8。上件槽深 3、桩孔深 1.5、底壁 1，正好接触。
    params.groups[1].bottomHeight = 13.5;
    expect(createSteppedCadSplitParts(params)).toHaveLength(2);
    params.groups[1].bottomHeight -= 0.00001;
    expect(() => createSteppedCadSplitParts(params)).toThrow(/槽位 2.*磁铁桩孔补强.*装配干涉/);
    // 相同高度差落在收尖销孔上，截面小，交叠体积仍低于 0.001 mm³。
    params.groups[1].bottomHeight += 1.8;
    expect(createSteppedCadSplitParts({ ...params, enableSplitLocators: true })).toHaveLength(2);
  });

  it("cuts magnet post holes from every owning CAD split part", () => {
    const params: SteppedLayoutParams = {
      ...createParams(),
      baseHoleStructure: "magnet-post-hole",
      magnetPostHoleDiameter: 5,
      magnetPostHoleDepth: 2,
    };
    const plainParts = createSteppedCadSplitParts({
      ...params,
      baseHoleStructure: "none",
    });
    const postParts = createSteppedCadSplitParts(params);
    const graph = buildSteppedCadFeatureGraph(params);

    expect(postParts).toHaveLength(plainParts.length);
    postParts.forEach((part, index) => {
      expect(measureVolume(part.geometry)).toBeLessThan(
        measureVolume(plainParts[index].geometry),
      );
      const hole = graph.magnetPostHoles.find(
        (candidate) => candidate.groupId === params.groups[index].id,
      );
      expect(hole).toBeDefined();
      expect(
        countCavityWallFacesNear(
          part.geometry as unknown as { polygons: { vertices: number[][] }[] },
          { x: hole!.cx, y: hole!.cy },
          hole!.diameter / 2,
          hole!.topHeight - hole!.depth,
          hole!.topHeight,
        ),
      ).toBeGreaterThan(0);
    });
  });

  it("builds inset assembly pockets on lower parts and 2mm tenons on upper parts by default", () => {
    const params = createParams();
    const plainParts = createSteppedCadSplitParts(params, 0);
    const groovedParts = createSteppedCadSplitParts(params, 2);

    expect(plainParts).toHaveLength(2);
    expect(groovedParts).toHaveLength(2);

    expect(measureVolume(groovedParts[0].geometry)).toBeLessThan(
      measureVolume(plainParts[0].geometry),
    );
    const [[, , plainHighMinZ]] = measureBoundingBox(plainParts[1].geometry);
    const [[, , groovedHighMinZ]] = measureBoundingBox(groovedParts[1].geometry);
    expect(groovedHighMinZ).toBeLessThan(plainHighMinZ);
  });

  it.each(["profile", "inset"] as const)("上件 %s 榫头避开被部分遮挡的下层槽口", async splitGrooveType => {
    const params: SteppedLayoutParams = {
      ...createParams(), footprintStyle: "rectangular", enableSplitRecess: true, splitGrooveType,
    };
    const [, clear] = createSteppedCadSplitParts(params);
    params.slots[1].x = 107;
    const [lower, upper] = createSteppedCadSplitParts(params);
    // 圆槽本身不相交，但榫头边缘压入了下槽。让出的区域应回到原来两层的交界面。
    const relief = sumHorizontalFaceAreaNear(clear.geometry, 8) - sumHorizontalFaceAreaNear(upper.geometry, 8);
    expect(relief).toBeGreaterThan(20);
    expect(sumHorizontalFaceAreaNear(upper.geometry, 10) - sumHorizontalFaceAreaNear(clear.geometry, 10))
      .toBeCloseTo(relief, 4);
    expect(measureVolume(lower.geometry) + measureVolume(upper.geometry))
      .toBeLessThan(measureVolume(createSteppedCadTrayModel(params)));
    await exportStl(upper.geometry, "上件.stl", true);
  });

  it.each([
    [0, false, 3], [1.2, true, 3.6], [2, false, 4.2], [2, true, 4.2],
  ] as const)("上层深槽延续至下件的实际槽底（装配深度 %s，内缩 %s，槽深 %s）", (splitGrooveDepth, enableSplitRecess, holeDepth) => {
    const params = createParams();
    params.groups[1].bottomHeight = 12;
    params.slots.push({ ...params.slots[0], id: "low-right", x: 200 });
    Object.assign(params, { footprintStyle: "rectangular", splitGrooveType: "inset", splitGrooveDepth, enableSplitRecess, holeDepth });
    const [lower] = createSteppedCadSplitParts(params);
    const floor = 12 - holeDepth;
    const expected = sumHorizontalFaceAreaNear(createSteppedCadTrayModel(params), floor);
    expect(expected).toBeGreaterThan(480);
    expect(sumHorizontalFaceAreaNear(lower.geometry, floor)).toBeCloseTo(expected, 4);
  });

  it.each([
    [false, 2, true], [false, 4.8, true], [false, 4.9, false],
    [true, 2, true], [true, 2.8, true], [true, 3, false],
  ] as const)("分件定位柱和孔不得打穿上层槽底（装配槽 %s，高差 %s mm）", (recess, rise, blocked) => {
    const base = createParams();
    const params = {
      ...base, enableSplitRecess: recess, enableSplitLocators: true,
      groups: [base.groups[0], { ...base.groups[1], bottomHeight: 10 + rise }],
    };
    expect(measureVolume(createSteppedCadTrayModel(params))).toBeGreaterThan(0);
    if (blocked) expect(() => createSteppedCadSplitParts(params)).toThrow(/槽位 2.*定位.*槽底.*高度差/);
    else expect(createSteppedCadSplitParts(params)).toHaveLength(2);
    expect(createSteppedCadSplitParts({ ...params, enableSplitLocators: false })).toHaveLength(2);
  });

  it.each(["rectangular", "contoured"] as const)("%s 同高下件避开跨分界的定位销，只在一件上生成", footprintStyle => {
    const params = createParams();
    params.footprintStyle = footprintStyle;
    params.enableSplitLocators = true;
    params.groups.push({ ...params.groups[0], id: "right" });
    const [left, high] = params.slots;
    params.slots = [
      { ...left, x: 60, y: 80 },
      { ...left, id: "right", groupId: "right", x: 120, y: 80 },
      { ...high, x: 90, y: 120 },
    ];
    for (const enableSplitRecess of [false, true]) {
      const parts = createSteppedCadSplitParts({ ...params, enableSplitRecess });
      const { cx, cy } = buildSteppedCadFeatureGraph(params).slotHoles.find(hole => hole.id === high.id)!;
      const hasWall = (part: typeof parts[number]) => part.geometry.polygons.some(({ vertices }) =>
        vertices.every(([x, y]) => Math.hypot(x - cx, y - cy) < 3.5));
      expect(parts.slice(0, 2).filter(hasWall).length).toBe(1);
      expect(hasWall(parts[2])).toBe(true);
    }

    params.slots[0].x = 74.5;
    params.slots[1].x = 105.5;
    expect(() => createSteppedCadSplitParts(params)).toThrow(/定位.*归并/);
    expect(createSteppedCadSplitParts({ ...params, enableSplitLocators: false })).toHaveLength(3);
  });

  it("中间层高 1.2 mm 时，两侧定位销和孔逐层配对", () => {
    const params = { ...createParams(), enableSplitRecess: true, enableSplitLocators: true, holeDepth: 0.4 };
    params.groups.push({ ...params.groups[0], id: "mid", bottomHeight: 11.2 });
    params.slots.push({ ...params.slots[0], id: "slot-mid", groupId: "mid", x: 110 });
    const parts = createSteppedCadSplitParts(params);
    const { slotHoles } = buildSteppedCadFeatureGraph(params);
    for (const [index, id, base] of [[0, "slot-mid", 8.8], [1, "slot-high", 10]] as const) {
      const { cx, cy } = slotHoles.find(hole => hole.id === id)!;
      for (const part of [parts[index], parts[index + 1]]) {
        const heights = part.geometry.polygons.flatMap(polygon => polygon.vertices
          .filter(([x, y]) => Math.hypot(x - cx, y - cy) < 3.5)
          .map(v => +(v[2] - base).toFixed(4)));
        expect([...new Set(heights)].sort((a, b) => a - b)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1, 1.2]);
      }
    }
  });

  it("builds printable locator pins when selected", () => {
    const baseParams = createParams();
    const params = {
      ...baseParams,
      enableSplitLocators: true,
      slots: [
        ...baseParams.slots,
        {
          id: "slot-high-2",
          x: 160,
          y: 150,
          shape: "circle" as const,
          width: 25,
          height: 25,
          rotation: 0,
          groupId: "group-high",
        },
      ],
    };
    const plainParts = createSteppedCadSplitParts(params, 0);
    const groovedParts = createSteppedCadSplitParts(params, 2);

    expect(plainParts).toHaveLength(2);
    expect(groovedParts).toHaveLength(2);

    expect(groovedParts[1].geometry.polygons.length).toBeGreaterThan(
      plainParts[1].geometry.polygons.length,
    );

    const [, [, , plainLowMaxZ]] = measureBoundingBox(plainParts[0].geometry);
    const [, [, , groovedLowMaxZ]] = measureBoundingBox(groovedParts[0].geometry);
    const [[, , plainHighMinZ]] = measureBoundingBox(plainParts[1].geometry);
    const [[, , groovedHighMinZ]] = measureBoundingBox(groovedParts[1].geometry);

    expect(groovedLowMaxZ).toBeGreaterThan(plainLowMaxZ);
    expect(groovedHighMinZ).toBeCloseTo(plainHighMinZ, 3);
  });

  it.each([
    [false, "profile"], [true, "profile"], [true, "inset"],
  ] as const)("定位销与孔的收尖段保持单边间隙（装配槽 %s，%s）", (enableSplitRecess, splitGrooveType) => {
    const params = { ...createParams(), enableSplitLocators: true, enableSplitRecess, splitGrooveType };
    const { cx, cy } = buildSteppedCadFeatureGraph(params).slotHoles.find(hole => hole.id === "slot-high")!;
    const [lower, upper] = createSteppedCadSplitParts(params);
    const base = measureBoundingBox(upper.geometry)[0][2];
    for (const { geometry } of [lower, upper]) {
      const heights = new Set(geometry.polygons.flatMap(({ vertices }) =>
        vertices.map(v => +(v[2] - base).toFixed(4)).filter(z => z > 0 && z <= 1.8)));
      expect([...heights].sort((a, b) => a - b)).toEqual([0.6, 0.8, 1, 1.2, 1.4, 1.6, 1.8]);
    }
    // 只取穿过测量高度的竖壁，避免把台阶面混入圆周。
    const radiusAt = (part: typeof lower, z: number) => {
      const wall = part.geometry.polygons.find(({ vertices }) =>
        vertices.some(v => v[2] < z) && vertices.some(v => v[2] > z) &&
        vertices.every(([x, y]) => Math.hypot(x - cx, y - cy) < 4));
      const [x, y] = wall!.vertices[0];
      return Math.hypot(x - cx, y - cy);
    };
    for (const height of [0.1, 0.59, 0.79, 0.99, 1.19, 1.39, 1.59, 1.79]) {
      const pin = radiusAt(lower, base + height);
      expect(radiusAt(upper, base + height) - pin, `距销根 ${height} mm`).toBeCloseTo(0.35, 3);
    }
  });

  it("builds matching 2mm outline recesses and upper tabs when selected", () => {
    const baseParams = createParams();
    const params = {
      ...baseParams,
      enableSplitRecess: true,
      slots: [
        ...baseParams.slots,
        {
          id: "slot-high-2",
          x: 160,
          y: 150,
          shape: "circle" as const,
          width: 25,
          height: 25,
          rotation: 0,
          groupId: "group-high",
        },
      ],
    };
    const plainParts = createSteppedCadSplitParts(params, 0);
    const groovedParts = createSteppedCadSplitParts(params, 2);

    expect(plainParts).toHaveLength(2);
    expect(groovedParts).toHaveLength(2);

    const [[, , plainHighMinZ]] = measureBoundingBox(plainParts[1].geometry);
    const [[, , groovedHighMinZ]] = measureBoundingBox(groovedParts[1].geometry);
    const plainBottomArea = sumHorizontalFaceAreaNear(
      plainParts[1].geometry as unknown as {
        polygons: { vertices: number[][] }[];
      },
      plainHighMinZ,
    );
    const groovedBottomArea = sumHorizontalFaceAreaNear(
      groovedParts[1].geometry as unknown as {
        polygons: { vertices: number[][] }[];
      },
      groovedHighMinZ,
    );

    expect(groovedHighMinZ).toBeLessThan(plainHighMinZ - 1.5);
    expect(groovedBottomArea).toBeGreaterThan(plainBottomArea * 0.75);
    expect(
      countHorizontalFacesNear(
        groovedParts[0].geometry as unknown as {
          polygons: { vertices: number[][] }[];
        },
        8,
      ),
    ).toBeGreaterThan(0);
  });

  it("builds inset recess tabs from the contact outline inset by 1mm", () => {
    const baseParams = createParams();
    const params = {
      ...baseParams,
      enableSplitRecess: true,
      slots: [
        ...baseParams.slots,
        {
          id: "slot-high-2",
          x: 160,
          y: 150,
          shape: "circle" as const,
          width: 25,
          height: 25,
          rotation: 0,
          groupId: "group-high",
        },
      ],
    };
    const plainParts = createSteppedCadSplitParts(params, 0);
    const profileParts = createSteppedCadSplitParts({
      ...params,
      splitGrooveType: "profile",
    }, 2);
    const insetParts = createSteppedCadSplitParts({
      ...params,
      splitGrooveType: "inset",
    }, 2);

    const [[, , plainHighMinZ]] = measureBoundingBox(plainParts[1].geometry);
    const [[, , profileHighMinZ]] = measureBoundingBox(profileParts[1].geometry);
    const [[, , insetHighMinZ]] = measureBoundingBox(insetParts[1].geometry);
    const profileBottomArea = sumHorizontalFaceAreaNear(
      profileParts[1].geometry as unknown as {
        polygons: { vertices: number[][] }[];
      },
      profileHighMinZ,
    );
    const insetBottomArea = sumHorizontalFaceAreaNear(
      insetParts[1].geometry as unknown as {
        polygons: { vertices: number[][] }[];
      },
      insetHighMinZ,
    );

    expect(profileHighMinZ).toBeLessThan(plainHighMinZ - 1.5);
    expect(insetHighMinZ).toBeLessThan(plainHighMinZ - 1.5);
    expect(insetBottomArea).toBeGreaterThan(0);
    expect(insetBottomArea).toBeLessThan(profileBottomArea * 0.95);
  });

  it("Rectangular Stepped Footprint 生成正体积主模型", () => {
    const params = {
      ...createParams(),
      footprintStyle: "rectangular" as const,
      traySizingMode: "auto" as const,
      cornerRadius: 6,
      boundarySpacing: 5,
      boundarySpacingIndependent: true,
    };
    const geometry = createSteppedCadTrayModel(params);
    expect(measureVolume(geometry)).toBeGreaterThan(0);
  });

  it.each([false, true])("贴合分件保留高层平滑连接正下方的支撑，同高上件分开 %s", separate => {
    const params = createParams();
    params.splitGrooveDepth = 0;
    params.smoothingRadius = 100;
    params.groups[0].useGroupSmoothingRadius = true;
    params.groups[0].groupSmoothingRadius = 10;
    if (separate) params.groups.push({ ...params.groups[1], id: "second" });
    const [low, high] = params.slots;
    params.slots = [
      { ...low, x: 30, y: 90 },
      { ...high, x: 120, y: 130 },
      { ...high, id: "middle", x: 165, y: 130 },
      { ...high, id: "end", x: 201, y: 130, groupId: separate ? "second" : high.groupId },
    ];
    const whole = createSteppedCadTrayModel(params);
    const parts = createSteppedCadSplitParts(params);
    expect(parts).toHaveLength(separate ? 3 : 2);
    expect(sumHorizontalFaceAreaNear(parts[0].geometry, 0)).toBeCloseTo(sumHorizontalFaceAreaNear(whole, 0), 2);
    expect(parts.reduce((sum, part) => sum + measureVolume(part.geometry), 0)).toBeCloseTo(measureVolume(whole), 1);
  });

  it.each(["auto", "fixed"] as const)("矩形分件保留 %s 整板、圆角及中层对高层的支撑", (traySizingMode) => {
    const params: SteppedLayoutParams = {
      ...createParams(), footprintStyle: "rectangular", traySizingMode, cornerRadius: 4, splitGrooveDepth: 0,
    };
    params.groups.push({ ...params.groups[1], id: "top", bottomHeight: 30 });
    params.slots.push({ ...params.slots[1], id: "slot-top", x: 200, groupId: "top" });
    const whole = createSteppedCadTrayModel(params);
    const parts = createSteppedCadSplitParts(params);
    expect(parts).toHaveLength(3);
    expect(measureBoundingBox(parts[0].geometry)[0]).toEqual(measureBoundingBox(whole)[0]);
    expect(sumHorizontalFaceAreaNear(parts[0].geometry, 0)).toBeCloseTo(sumHorizontalFaceAreaNear(whole, 0), 5);
    expect(parts.reduce((sum, part) => sum + measureVolume(part.geometry), 0)).toBeCloseTo(measureVolume(whole), 4);
  });

  it.each([
    ["相邻重合", 50, 150, 70, 181, 70],
    ["独立交错", 50, 150, 70, 95, 70],
    ["仅切边缘", 72, 166, 85, 154, 124],
  ] as const)("同高贴合分件保留整件轮廓与槽底（%s）", (_, firstX, otherX, otherY, x, y) => {
    const params = createParams();
    params.groups[1].bottomHeight = 10;
    const [left, right] = params.slots;
    params.slots = [
      { ...left, x: firstX, y: 70 },
      { ...left, id: "other", x: otherX, y: otherY },
      { ...right, x, y },
    ];
    const parts = createSteppedCadSplitParts(params);
    expect(parts).toHaveLength(2);
    expect(parts.reduce((sum, part) => sum + measureVolume(part.geometry), 0))
      .toBeCloseTo(measureVolume(createSteppedCadTrayModel(params)), 1);
  });

  it.each(["contoured", "rectangular"] as const)("%s 归并一部分同高组时每层材料只分配一次", footprintStyle => {
    const params = createParams();
    params.footprintStyle = footprintStyle;
    params.splitGrooveDepth = 0;
    params.slots[1].x = 114;
    params.groups[0].splitPartGroupId = "group-high";
    params.groups.push({ ...params.groups[1], id: "other" });
    params.slots.push({ ...params.slots[1], id: "slot-other", x: 148, groupId: "other" });
    const parts = createSteppedCadSplitParts(params);
    expect(parts).toHaveLength(2);
    expect(parts.reduce((sum, part) => sum + measureVolume(part.geometry), 0))
      .toBeCloseTo(measureVolume(createSteppedCadTrayModel(params)), 1);
  });

  it("拆件归并跳过中间高度时拒绝分件，整件仍可建模", () => {
    const params = createParams();
    params.groups[0].splitPartGroupId = "top";
    params.groups.push({ ...params.groups[1], id: "top", bottomHeight: 30 });
    params.slots.push({ ...params.slots[1], id: "slot-top", x: 200, groupId: "top" });
    expect(() => createSteppedCadSplitParts(params)).toThrow(/归并.*中间.*20 mm/);
    expect(measureVolume(createSteppedCadTrayModel(params))).toBeGreaterThan(0);
  });

  it.each(["同高分开", "合并外伸"] as const)("矩形阶梯%s时按真实高度带分件", (mode) => {
    const params: SteppedLayoutParams = {
      ...createParams(), footprintStyle: "rectangular", traySizingMode: "fixed",
      trayWidth: 180, trayDepth: 180, splitGrooveDepth: 0,
    };
    if (mode === "同高分开") params.groups[1].bottomHeight = 10;
    else {
      params.groups[1].splitPartGroupId = params.groups[0].id;
      params.slots[1].x = 180;
    }
    const parts = createSteppedCadSplitParts(params);
    expect(parts).toHaveLength(mode === "同高分开" ? 2 : 1);
    expect(parts.reduce((sum, part) => sum + measureVolume(part.geometry), 0))
      .toBeCloseTo(measureVolume(createSteppedCadTrayModel(params)), 4);
  });

  it("Rectangular Stepped Footprint 生成有效的拆件", () => {
    const params = {
      ...createParams(),
      footprintStyle: "rectangular" as const,
      cornerRadius: 4,
      boundarySpacing: 5,
      boundarySpacingIndependent: true,
    };
    const parts = createSteppedCadSplitParts(params, 2);
    expect(parts.length).toBeGreaterThan(0);
    for (const part of parts) {
      expect(measureVolume(part.geometry)).toBeGreaterThan(0);
    }
  });
});

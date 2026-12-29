import { describe, expect, it } from "vitest";
import { booleans, extrusions, geometries, measurements, transforms } from "@jscad/modeling";
import stlSerializer from "@jscad/stl-serializer";
import { CUSTOM_LAYOUT_DEFAULTS } from "@/lib/custom-config";
import { createCircleSlotSnapshot } from "@/lib/slot-definitions";
import {
  calculateCustomTrayDimensions,
  createCustomTrayModel,
} from "@/lib/custom-tray-model";
import {
  constructCustomContouredFootprintOutcome,
  projectCustomContouredFootprintInput,
} from "@/lib/custom-contoured-footprint";
import type { CustomLayoutParams } from "@/types/custom-tray";
import { getCustomCornerIssues } from "@/lib/flat-tray-construction";
import { createCustomBaseHoleConstructionPlan } from "@/lib/base-hole-planning";
import { layerMeshStep, triangulateJscad } from "@/lib/jscad-triangulation";
import { openEdges } from "@/lib/mesh-junctions";
import { hollowingPairedParams } from "@/test/fixtures/hollowing-paired";

describe("自动矩形槽口圆角", () => {
  const params: CustomLayoutParams = { ...CUSTOM_LAYOUT_DEFAULTS, cornerRadius: 10,
    boundarySpacingIndependent: true, boundarySpacing: 1,
    slots: [[30, 20], [54, 44], [42, 32]].map(([x, y], i) => ({
      id: String(i), x, y, shape: "circle", width: 10, height: 10, slotWidth: 10, slotHeight: 10, rotation: 0,
    })) };

  it("只定位切穿或过薄的角槽，分清顶面、休眠配置和单槽限幅", () => {
    const issues = getCustomCornerIssues(params);
    expect(issues?.labels).toEqual(new Map([["0", "槽口切边"], ["1", "槽口切边"]]));
    expect(issues?.message).toContain("圆角相交");
    const thin = getCustomCornerIssues({ ...params, cornerRadius: 8 });
    expect(thin?.labels).toEqual(new Map([["0", "圆角薄壁"], ["1", "圆角薄壁"]]));
    for (const patch of [{ cornerRadius: 7 }, { sideBevelWidth: 3 }, { boundarySpacing: 2 },
      { slots: params.slots.slice(0, 1) }, { slots: [] }, { traySizingMode: "fixed" as const },
      { footprintStyle: "contoured" as const }, { footprintStyle: "polygonal" as const },
      { stackableBox: { ...params.stackableBox!, enabled: true } }]) {
      expect(getCustomCornerIssues({ ...params, ...patch })).toBeUndefined();
    }
  });

  it("按旋转椭圆的实际轮廓检查，不用外接框代替", () => {
    const slots = [0, 1].map(i => ({ id: String(i), shape: "ellipse" as const, width: 21, height: 10,
      x: 50 + i * 38, y: 25 + i * 34, rotation: 37, outerOffset: 0.3, profileExponent: 2.6 }));
    expect(getCustomCornerIssues({ ...params, slots })?.labels.size).toBe(2);
    expect(getCustomCornerIssues({ ...params, slots: slots.map(s => ({ ...s, width: 10, height: 21 })) }))
      .toBeUndefined();
  });
});

const { measureBoundingBox, measureVolume } = measurements;
const { geom3 } = geometries;

function readyState(params: CustomLayoutParams) {
  const outcome = constructCustomContouredFootprintOutcome(
    projectCustomContouredFootprintInput(params),
  );
  if (!outcome.ok) throw new Error(outcome.error.message);
  return { status: "ready" as const, value: outcome.value };
}

function measureBoundsAtZ(
  model: ReturnType<typeof createCustomTrayModel>,
  z: number,
) {
  const points = geom3
    .toPoints(model)
    .flat()
    .filter((point) => Math.abs(point[2] - z) < 1e-5);
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);

  return {
    width: Math.max(...xs) - Math.min(...xs),
    depth: Math.max(...ys) - Math.min(...ys),
  };
}

function createCustomCircleSlot(
  id: string,
  x: number,
  y: number,
  baseDiameter: number,
) {
  return {
    id,
    x,
    y,
    width: baseDiameter,
    height: baseDiameter,
    rotation: 0,
    shape: "circle" as const,
    ...createCircleSlotSnapshot(baseDiameter),
  };
}

describe("custom tray model", () => {
  it.each(["manual", "tangent"] as const)("直边底板以 %s 轮廓拉伸并导出有效 STL，固定长宽和斜角休眠", async polygonCornerStyle => {
    const params: CustomLayoutParams = { ...CUSTOM_LAYOUT_DEFAULTS,
      footprintStyle: "polygonal", traySizingMode: "fixed", trayWidth: 300, trayDepth: 250,
      cornerRadius: 30, polygonCornerStyle, sideBevelWidth: 8,
      slots: [createCustomCircleSlot("a", 0, 0, 25),
        createCustomCircleSlot("b", 60, 0, 25), createCustomCircleSlot("c", 30, 50, 25)] };
    const state = readyState(params);
    const model = createCustomTrayModel(params, state);
    const [min, max] = measureBoundingBox(model);
    expect(measureVolume(model)).toBeGreaterThan(0);
    expect(max[0] - min[0]).toBeCloseTo(state.value.bounds!.maxX - state.value.bounds!.minX, 5);
    expect(max[1] - min[1]).toBeCloseTo(state.value.bounds!.maxY - state.value.bounds!.minY, 5);
    expect(max[2] - min[2]).toBeCloseTo(params.baseThickness + params.holeDepth, 5);
    const buffer = await new Blob(stlSerializer.serialize({ binary: true }, model) as BlobPart[]).arrayBuffer();
    const view = new DataView(buffer);
    const triangles = view.getUint32(80, true);
    expect(triangles).toBeGreaterThan(0);
    expect(buffer.byteLength).toBe(84 + triangles * 50);
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < triangles; i++) {
      for (let vertex = 0; vertex < 3; vertex++) {
        for (let axis = 0; axis < 3; axis++) {
          const value = view.getFloat32(84 + i * 50 + 12 + vertex * 12 + axis * 4, true);
          expect(Number.isFinite(value)).toBe(true);
          low[axis] = Math.min(low[axis], value);
          high[axis] = Math.max(high[axis], value);
        }
      }
    }
    // STL 序列化会吸附顶点，检查误差仍远小于界面 0.1mm 的显示精度。
    for (let axis = 0; axis < 3; axis++) expect(Math.abs(high[axis] - low[axis] - (max[axis] - min[axis]))).toBeLessThan(0.01);
    expect(() => createCustomTrayModel(params)).toThrow();
  });

  it("falls back to configured tray dimensions when there are no slots", () => {
    expect(calculateCustomTrayDimensions(CUSTOM_LAYOUT_DEFAULTS)).toEqual({
      width: 260,
      depth: 260,
      height: 6,
    });
  });

  it("uses fixed outer dimensions without recentering placed slots", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      traySizingMode: "fixed" as const,
      trayWidth: 100,
      trayDepth: 80,
      cornerRadius: 0,
      slots: [createCustomCircleSlot("slot-1", 20, 30, 20)],
    };
    const model = createCustomTrayModel(params);
    const [[minX, minY], [maxX, maxY]] = measureBoundingBox(model);
    const slotLeftEdgeX = -50 + 20 - 10.2;
    const slotCenterY = -40 + 30;

    expect(calculateCustomTrayDimensions(params)).toEqual({
      width: 100,
      depth: 80,
      height: 6,
    });
    expect(maxX - minX).toBeCloseTo(100, 5);
    expect(maxY - minY).toBeCloseTo(80, 5);
    expect(
      geom3.toPoints(model).flat().some(
        (point) =>
          Math.abs(point[0] - slotLeftEdgeX) < 1e-5 &&
          Math.abs(point[1] - slotCenterY) < 1e-5,
      ),
    ).toBe(true);
  });

  it("insets the custom tray top edge by the configured side bevel width", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      sideBevelWidth: 4,
    };
    const model = createCustomTrayModel(params);
    const dimensions = calculateCustomTrayDimensions(params);
    const lowerBounds = measureBoundsAtZ(model, 0);
    const upperBounds = measureBoundsAtZ(model, dimensions.height);

    expect(lowerBounds.width).toBeCloseTo(dimensions.width, 5);
    expect(lowerBounds.depth).toBeCloseTo(dimensions.depth, 5);
    expect(upperBounds.width).toBeCloseTo(dimensions.width - 8, 5);
    expect(upperBounds.depth).toBeCloseTo(dimensions.depth - 8, 5);
  });

  it("derives occupied bounds from rotated slots and boundary spacing", () => {
    const dimensions = calculateCustomTrayDimensions({
      ...CUSTOM_LAYOUT_DEFAULTS,
      spacing: 8,
      boundarySpacingIndependent: true,
      boundarySpacing: 10,
      slots: [
        {
          id: "slot-1",
          x: 10,
          y: 10,
          width: 40,
          height: 20,
          rotation: 0,
          shape: "ellipse",
        },
        {
          id: "slot-2",
          x: 80,
          y: 20,
          width: 30,
          height: 50,
          rotation: 90,
          shape: "ellipse",
        },
      ],
    });

    expect(dimensions.width).toBe(135.4);
    expect(dimensions.depth).toBe(55.4);
    expect(dimensions.height).toBe(6);
  });

  it("calculates the custom tray dimensions", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      spacing: 5,
      boundarySpacing: 5,
      boundarySpacingIndependent: true,
      slots: [
        createCustomCircleSlot("slot-1", 20, 40, 25),
        createCustomCircleSlot("slot-2", 55, 40, 25),
      ],
    };

    expect(calculateCustomTrayDimensions(params)).toEqual({
      width: 70.6,
      depth: 35.6,
      height: 6,
    });
  });

  it("keeps positive volume and removes more material when enabling base holes", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      baseThickness: 3.2,
      baseHoleStructure: "magnetic-base-hole" as const,
      baseHoleSize: "25" as const,
      slots: [
        {
          id: "slot-1",
          x: 30,
          y: 40,
          width: 40,
          height: 20,
          rotation: 30,
          shape: "ellipse" as const,
        },
      ],
    };
    const plainModel = createCustomTrayModel({ ...params, baseHoleStructure: "none" });
    const baseHoleModel = createCustomTrayModel(params);

    const plainVolume = measureVolume(plainModel);
    const baseHoleVolume = measureVolume(baseHoleModel);
    const [[minX, minY, minZ], [maxX, maxY, maxZ]] =
      measureBoundingBox(baseHoleModel);
    const dimensions = calculateCustomTrayDimensions(params);

    expect(plainVolume).toBeGreaterThan(0);
    expect(baseHoleVolume).toBeGreaterThan(0);
    expect(baseHoleVolume).toBeLessThan(plainVolume);
    expect(maxX - minX).toBeCloseTo(dimensions.width, 1);
    expect(maxY - minY).toBeCloseTo(dimensions.depth, 1);
    expect(maxZ - minZ).toBeCloseTo(dimensions.height, 1);
  });

  it("从每个自定义槽底向下切出磁铁桩孔", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      baseThickness: 3,
      baseHoleStructure: "magnet-post-hole" as const,
      magnetPostHoleDiameter: 5,
      magnetPostHoleDepth: 2,
      slots: [createCustomCircleSlot("slot-post", 40, 40, 25)],
    };
    const plainModel = createCustomTrayModel({ ...params, baseHoleStructure: "none" });
    const postModel = createCustomTrayModel(params);

    expect(measureVolume(postModel)).toBeLessThan(measureVolume(plainModel));
  });

  it("auto-selects the magnet hole preset from the largest slot size instead of the stored field", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      baseThickness: 4,
      baseHoleStructure: "magnetic-base-hole" as const,
      baseHoleSize: "25" as const,
      slots: [
        {
          id: "slot-1",
          x: 80,
          y: 80,
          width: 120,
          height: 92,
          rotation: 0,
          shape: "ellipse" as const,
        },
      ],
    };

    const autoResolvedModel = createCustomTrayModel(params);
    const legacyFieldModel = createCustomTrayModel({
      ...params,
      baseHoleSize: "40" as const,
    });

    expect(measureVolume(autoResolvedModel)).toBeCloseTo(
      measureVolume(legacyFieldModel),
      5,
    );
  });

  it("still cuts a magnet hole for 65mm custom slots when base holes are enabled", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      baseThickness: 2.4,
      baseHoleStructure: "magnetic-base-hole" as const,
      baseHoleSize: "25" as const,
      slots: [
        {
          id: "slot-1",
          x: 80,
          y: 80,
          width: 65,
          height: 65,
          rotation: 0,
          shape: "circle" as const,
        },
      ],
    };

    const plainModel = createCustomTrayModel({ ...params, baseHoleStructure: "none" });
    const baseHoleModel = createCustomTrayModel(params);

    expect(measureVolume(baseHoleModel)).toBeLessThan(measureVolume(plainModel));
  });

  it("uses slot-level ellipse geometry instead of a global fullness parameter", () => {
    const shallowEllipse = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      slots: [
        {
          id: "slot-1",
          x: 60,
          y: 50,
          width: 90,
          height: 52,
          rotation: 45,
          shape: "ellipse" as const,
          outerOffset: 0.4,
          profileExponent: 2.2,
        },
      ],
    };
    const fullerEllipse = {
      ...shallowEllipse,
      slots: [
        {
          ...shallowEllipse.slots[0],
          outerOffset: 0.9,
          profileExponent: 3.8,
        },
      ],
    };

    const baselineEllipse = {
      ...shallowEllipse,
      slots: [
        {
          ...shallowEllipse.slots[0],
          outerOffset: undefined,
          profileExponent: undefined,
        },
      ],
    };

    const baselineDimensions = calculateCustomTrayDimensions(baselineEllipse);
    const shallowDimensions = calculateCustomTrayDimensions(shallowEllipse);
    const fullerDimensions = calculateCustomTrayDimensions(fullerEllipse);
    const shallowVolume = measureVolume(createCustomTrayModel(shallowEllipse));
    const fullerVolume = measureVolume(createCustomTrayModel(fullerEllipse));

    expect(shallowDimensions.width).not.toBeCloseTo(baselineDimensions.width);
    expect(shallowDimensions.depth).not.toBeCloseTo(baselineDimensions.depth);
    expect(fullerDimensions.width).toBeGreaterThan(shallowDimensions.width);
    expect(fullerDimensions.depth).toBeGreaterThan(shallowDimensions.depth);
    expect(fullerVolume).toBeGreaterThan(shallowVolume);
  });

  it("contoured footprint 生成正体积模型且不应用圆角与侧面斜角", () => {
    const contouredParams = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      footprintStyle: "contoured" as const,
      cornerRadius: 8,
      sideBevelWidth: 4,
      slots: [createCustomCircleSlot("a", 0, 0, 25)],
    };
    const rectangularParams = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      footprintStyle: "rectangular" as const,
      cornerRadius: 8,
      sideBevelWidth: 4,
      slots: [createCustomCircleSlot("a", 0, 0, 25)],
    };

    const state = readyState(contouredParams);
    const contouredModel = createCustomTrayModel(contouredParams, state);
    const rectangularModel = createCustomTrayModel(rectangularParams);

    expect(measureVolume(contouredModel)).toBeGreaterThan(0);
    expect(measureVolume(rectangularModel)).toBeGreaterThan(0);
    // contoured 不应用 side bevel，底面积应小于 rectangular（rectangular 因 bevel 外扩）
    const contouredDims = calculateCustomTrayDimensions(contouredParams, state);
    const rectangularDims = calculateCustomTrayDimensions(rectangularParams);
    expect(rectangularDims.width).toBeGreaterThan(contouredDims.width);
  });

  it("contoured footprint 远距离多槽生成可打印模型", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      footprintStyle: "contoured" as const,
      slots: [
        createCustomCircleSlot("a", 0, 0, 25),
        createCustomCircleSlot("b", 200, 200, 25),
      ],
    };
    const model = createCustomTrayModel(params, readyState(params));
    expect(measureVolume(model)).toBeGreaterThan(0);
  });

  it("builds a stackable box body for rectangular footprint with user outer dimensions", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      footprintStyle: "rectangular" as const,
      stackableBox: {
        ...CUSTOM_LAYOUT_DEFAULTS.stackableBox!,
        enabled: true,
        outerWidth: 120,
        outerDepth: 100,
        outerHeight: 50,
        minimumWallClearance: 2,
      },
      slots: [createCustomCircleSlot("slot-1", 60, 50, 25)],
    };
    const model = createCustomTrayModel(params);
    const [[minX, minY, minZ], [maxX, maxY, maxZ]] = measureBoundingBox(model);

    expect(maxX - minX).toBeCloseTo(120, 2);
    expect(maxY - minY).toBeCloseTo(100, 2);
    expect(maxZ - minZ).toBeCloseTo(50, 2);
    expect(measureVolume(model)).toBeGreaterThan(0);
  });

  it("builds an empty stackable box without slots", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      footprintStyle: "rectangular" as const,
      stackableBox: {
        ...CUSTOM_LAYOUT_DEFAULTS.stackableBox!,
        enabled: true,
        outerWidth: 80,
        outerDepth: 60,
        outerHeight: 40,
      },
      slots: [],
    };
    const model = createCustomTrayModel(params);
    expect(measureVolume(model)).toBeGreaterThan(0);
  });

  it("projects box base holes from the box center even when tray sizing is auto", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      baseHoleStructure: "magnet-post-hole" as const,
      footprintStyle: "rectangular" as const,
      stackableBox: {
        ...CUSTOM_LAYOUT_DEFAULTS.stackableBox!,
        enabled: true,
        outerWidth: 200,
        outerDepth: 150,
        outerHeight: 50,
      },
      slots: [
        createCustomCircleSlot("a", 40, 30, 25),
        createCustomCircleSlot("b", 120, 100, 25),
      ],
    };
    const plan = createCustomBaseHoleConstructionPlan(params);
    expect(plan.instructions.map((instruction) => [instruction.x, instruction.y])).toEqual([
      [-60, -45],
      [20, 25],
    ]);
  });
});

describe("自定义托盘底板与镂空", () => {
  function hollowParams(overrides: Partial<CustomLayoutParams> = {}): CustomLayoutParams {
    return {
      ...CUSTOM_LAYOUT_DEFAULTS,
      baseHoleStructure: "none",
      traySizingMode: "fixed",
      trayWidth: 120,
      trayDepth: 120,
      cornerRadius: 0,
      slots: [createCustomCircleSlot("a", 60, 60, 60)],
      bottomHollowing: {
        enabled: true,
        rimWidth: 2,
        ribWidth: 2,
        magnetWallThickness: 1,
        magnetDiameter: 5,
        magnetDepth: 2,
        magnetsBySlotId: { a: [{ id: "m1", offsetX: 0, offsetY: 0 }] },
      },
      ...overrides,
    };
  }

  function measureProbe(model: ReturnType<typeof createCustomTrayModel>, point: [number, number, number], size = 0.4) {
    const half = size / 2;
    const box = extrusions.extrudeLinear(
      { height: size },
      geometries.geom2.fromPoints([
        [point[0] - half, point[1] - half],
        [point[0] + half, point[1] - half],
        [point[0] + half, point[1] + half],
        [point[0] - half, point[1] + half],
      ]),
    );
    const moved = transforms.translate([0, 0, point[2] - half], box);
    const clipped = booleans.intersect(model, moved);
    return measureVolume(clipped) > 1e-6;
  }

  it("普通直壁托盘按槽底和孔底分层，保留空槽与旋转后的偏心桩孔", () => {
    const params: CustomLayoutParams = {
      ...hollowingPairedParams,
      bottomHollowing: undefined,
      baseHoleStructure: "magnet-post-hole",
      magnetPostHoles: hollowingPairedParams.bottomHollowing!.magnetPostHoles,
      slots: hollowingPairedParams.slots.map(slot => ({ ...slot, rotation: 90 })),
    };
    const model = createCustomTrayModel(params);
    const step = layerMeshStep(model);
    expect(step).toBeDefined();
    const faces = triangulateJscad(model, step).map(face => face.vertices);
    expect(openEdges(faces)).toEqual([]);
    // 1.5 mm 位于 0.2 mm 层高的半层边界，孔底的微小偏移也会改变切片层数。
    expect(new Set(faces.flat().map(point => point[2]))).toEqual(new Set([0, 1.5, 3, 6]));
    expect(measureProbe(model, [-44, 4, 2])).toBe(true);
    expect(measureProbe(model, [36, 4, 2])).toBe(false);
    expect(measureProbe(model, [36, 4, 1])).toBe(true);
    expect(measureProbe(model, [44, 4, 2])).toBe(true);

    const split = createCustomTrayModel(params, undefined, source => expect(source.grooves).toHaveLength(3));
    expect(layerMeshStep(split)).toBeUndefined();
    expect(layerMeshStep(createCustomTrayModel({ ...params, sideBevelWidth: 1 }))).toBeUndefined();
  });

  it("镂空后的模型体积下降而外尺寸与槽位高度不变", () => {
    const solidParams = hollowParams({
      bottomHollowing: { ...hollowParams().bottomHollowing!, enabled: false },
    });
    const solid = createCustomTrayModel(solidParams);
    const hollow = createCustomTrayModel(hollowParams());
    const solidBox = measureBoundingBox(solid);
    const hollowBox = measureBoundingBox(hollow);
    expect(hollowBox[0][0]).toBeCloseTo(solidBox[0][0], 5);
    expect(hollowBox[1][0]).toBeCloseTo(solidBox[1][0], 5);
    expect(hollowBox[1][2]).toBeCloseTo(solidBox[1][2], 5);
    expect(measureVolume(hollow)).toBeLessThan(measureVolume(solid));
    expect(measureVolume(hollow)).toBeGreaterThan(0);
  });

  it("槽内底板贯通，承托圈、筋与磁铁座保留在底板高度内", () => {
    const params = hollowParams();
    const model = createCustomTrayModel(params);
    const centerX = 0;
    const centerY = 0;
    // 孔的盲孔底壁：孔底 1mm 处保留材料，孔深范围内被挖空
    expect(measureProbe(model, [centerX, centerY, 0.5])).toBe(true);
    expect(measureProbe(model, [centerX, centerY, 2])).toBe(false);
    // 承托圈外缘保留材料：槽半径 30.2，内缩 2mm，承托圈在 x≈29 处
    expect(measureProbe(model, [29.1, 0, 1.5])).toBe(true);
    // 槽内 45° 方向的镂空区域
    expect(measureProbe(model, [18, 18, 1.5])).toBe(false);
  });

  it("镂空空槽与偏心双孔混排时，STL 槽底与孔底没有反向薄片", () => {
    const model = createCustomTrayModel(hollowingPairedParams);
    const triangles = triangulateJscad(model, layerMeshStep(model) ?? measurements.measureEpsilon(model));
    const floors = triangles.filter(({ vertices: v }) => v[0][2] > 0 && v.every(p => p[2] === v[0][2]));
    expect(floors.every(face => geometries.poly3.plane(face)[2] > 0)).toBe(true);
    expect(openEdges(triangles.map(face => face.vertices))).toEqual([]);
    expect(new Set(floors.map(face => face.vertices[0][2]))).toEqual(new Set([1.5, 3, 6]));
    expect(measureProbe(model, [-40, 0, 2])).toBe(true);
    expect(measureProbe(model, [44, 4, 2])).toBe(false);
  });

  it("固定镂空托盘按成品净距判断分层，保留实际相切或贴边时的切削路径", () => {
    const params = { ...hollowingPairedParams, spacing: 0 };
    const diameter = params.slots[0].slotWidth!;
    const model = createCustomTrayModel(params);
    expect(layerMeshStep(model)).toBeDefined();
    expect(measureVolume(model)).toBe(measureVolume(createCustomTrayModel(hollowingPairedParams)));
    for (const xs of [[diameter / 2, 60, 100], [20, 20 + diameter, 100]]) {
      const slots = params.slots.map((slot, i) => ({ ...slot, x: xs[i] }));
      expect(layerMeshStep(createCustomTrayModel({ ...params, slots }))).toBeUndefined();
    }
  });

  it("盒体主体有镂空而盖子保持原构造", () => {
    const params = hollowParams({
      traySizingMode: "auto",
      stackableBox: {
        ...CUSTOM_LAYOUT_DEFAULTS.stackableBox!,
        enabled: true,
      },
    });
    const model = createCustomTrayModel(params);
    expect(measureVolume(model)).toBeGreaterThan(0);
  });

  it("非法镂空结构阻止生成而不是回退为实心模型", () => {
    const params = hollowParams({
      baseThickness: 2,
      bottomHollowing: { ...hollowParams().bottomHollowing!, magnetDepth: 2 },
    });
    expect(() => createCustomTrayModel(params)).toThrow(/底板厚度|盲孔|不适配/);
  });

  it.each([
    { trayWidth: 50, sideBevelWidth: 0 },
    { trayWidth: 61, sideBevelWidth: 2 },
  ])("拦截底板顶面截断了承托圈的镂空（宽 $trayWidth，斜角 $sideBevelWidth）", (bounds) => {
    const params = hollowParams({
      trayWidth: 80,
      trayDepth: 80,
      slots: [createCustomCircleSlot("a", 40, 40, 40)],
      bottomHollowing: { ...hollowParams().bottomHollowing!, magnetsBySlotId: { a: [] } },
    });
    expect(() => createCustomTrayModel(params)).not.toThrow();
    expect(() => createCustomTrayModel({ ...params, ...bounds })).toThrow(/底板边界/);
  });

  it("底板圆角截断承托圈时保留提示而不切削", () => {
    const params = hollowParams({
      cornerRadius: 10,
      slots: [createCustomCircleSlot("a", 5, 5, 9)],
      bottomHollowing: { ...hollowParams().bottomHollowing!, magnetsBySlotId: { a: [] } },
    });
    expect(() => createCustomTrayModel({ ...params, cornerRadius: 0 })).not.toThrow();
    expect(() => createCustomTrayModel(params)).toThrow(/底板边界/);
  });

  it("关闭镂空时几何与旧实心底板一致", () => {
    const params = hollowParams({
      bottomHollowing: { ...hollowParams().bottomHollowing!, enabled: false },
      baseHoleStructure: "none",
    });
    const model = createCustomTrayModel(params);
    const [[, , minZ], [, , maxZ]] = measureBoundingBox(model);
    expect(minZ).toBeCloseTo(0, 6);
    expect(maxZ).toBeCloseTo(params.baseThickness + params.holeDepth, 6);
  });
});

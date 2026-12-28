import { beforeAll, describe, expect, it } from "vitest";
import { exportSTEP, importSTEP, makeBox, measureVolume } from "replicad";
import { booleans, measurements, primitives } from "@jscad/modeling";
import { DEFAULT_TRAY_PARAMS } from "@/lib/grid-config";
import { CUSTOM_LAYOUT_DEFAULTS } from "@/lib/custom-config";
import { createFreeSlotInstance } from "@/lib/slot-instance-factory";
import { createTrayModel } from "@/lib/tray-model";
import { createCustomTrayModel } from "@/lib/custom-tray-model";
import { createStackableBoxLid } from "@/lib/stackable-box-model";
import type { FlatTraySnapshot } from "@/lib/manual-split-plan";
import { loadStepKernel } from "./step-kernel";
import { extrudeStepRegion, prepareStepConstruction, realizeStepLid, realizeStepTray, requireStepSolid, validateStepSolid } from "./step-realization";

const grid = { ...DEFAULT_TRAY_PARAMS, rows: 2, columns: 2 };
const custom = { ...CUSTOM_LAYOUT_DEFAULTS, traySizingMode: "fixed" as const,
  trayWidth: 100, trayDepth: 80, baseHoleStructure: "none" as const };
const box = { ...DEFAULT_TRAY_PARAMS.stackableBox!, enabled: true, outerWidth: 120, outerDepth: 110, outerHeight: 25 };
const cases: [string, FlatTraySnapshot][] = [
  ["网格圆槽和封闭磁吸腔", { mode: "grid", params: grid }],
  ["圆角斜面", { mode: "grid", params: { ...grid, sideBevelWidth: 3 } }],
  ["斜面大于圆角", { mode: "grid", params: { ...grid, cornerRadius: 1, sideBevelWidth: 4 } }],
  ["直角斜面", { mode: "grid", params: { ...grid, cornerRadius: 0, sideBevelWidth: 3 } }],
  ["横排半圆槽", { mode: "grid", params: { ...grid, rows: 1, halfCircleSlots: true } }],
  ["竖排半圆槽与斜面", { mode: "grid", params: { ...grid, columns: 1, halfCircleSlots: true, sideBevelWidth: 2 } }],
  ["零间距去岛", { mode: "grid", params: { ...grid, rows: 3, columns: 3, spacing: 0, boundarySpacingIndependent: true } }],
  ["网格矩形槽", { mode: "grid", params: { ...grid, slotShape: "rectangle",
    slotBaseWidth: 25, slotBaseHeight: 50, slotWidth: 25.4, slotHeight: 50.4, baseHoleStructure: "none" } }],
  ["长方形槽双铁片", { mode: "grid", params: { ...grid, slotShape: "rectangle",
    slotBaseWidth: 30, slotBaseHeight: 60, dualMagneticBaseHoles: true } }],
  ["带磁铁桩孔的底板", { mode: "grid", params: { ...grid, basePlateOnly: true, baseHoleStructure: "magnet-post-hole" } }],
  ["自定义圆槽", { mode: "custom", params: { ...custom,
    slots: [createFreeSlotInstance({ id: "a", x: 35, y: 40, width: 25 })] } }],
  ["网格堆叠盒体", { mode: "grid", params: { ...grid, stackableBox: box } }],
  ["自定义堆叠盒体", { mode: "custom", params: { ...custom, stackableBox: box,
    slots: [createFreeSlotInstance({ id: "a", x: 35, y: 40, width: 25 })] } }],
  ["自定义旋转超椭圆槽", { mode: "custom", params: { ...custom,
    slots: [createFreeSlotInstance({ id: "a", x: 50, y: 40, width: 50, height: 30, rotation: 35 })] } }],
  ["自定义断连轮廓", { mode: "custom", params: { ...custom, footprintStyle: "contoured", disconnectDistance: 0,
    slots: [0, 200].map((x) => createFreeSlotInstance({ id: String(x), x, y: x, width: 25 })) } }],
  ["自定义底部镂空圆槽单孔", { mode: "custom", params: bottomHollowing({
    slots: [createFreeSlotInstance({ id: "a", x: 50, y: 40, width: 60 })],
  }) }],
  ["自定义底部镂空非对称双孔旋转椭圆", { mode: "custom", params: bottomHollowing({
    slots: [createFreeSlotInstance({ id: "e", x: 50, y: 40, width: 75, height: 43.2, rotation: 30,
      ellipseConfig: { outerOffset: 0.6, profileExponent: 2.08 } })],
    magnets: [{ id: "m1", offsetX: 12, offsetY: 4 }, { id: "m2", offsetX: -14, offsetY: -6 }],
  }) }],
  ["自定义底部镂空零磁铁", { mode: "custom", params: bottomHollowing({
    slots: [createFreeSlotInstance({ id: "a", x: 50, y: 40, width: 60 })],
    magnets: [],
  }) }],
  ["自定义底部镂空堆叠盒体", { mode: "custom", params: bottomHollowing({
    stackableBox: box,
    slots: [createFreeSlotInstance({ id: "a", x: 50, y: 40, width: 25 })],
  }) }],
  ...(["manual", "tangent"] as const).map((polygonCornerStyle): [string, FlatTraySnapshot] => [
    `自定义直边包络 ${polygonCornerStyle}`, { mode: "custom", params: { ...custom,
      footprintStyle: "polygonal", polygonCornerStyle, cornerRadius: 30, sideBevelWidth: 8,
      slots: [[0, 0], [60, 0], [30, 50]].map(([x, y]) => createFreeSlotInstance({ id: String(x), x, y, width: 25 })) } },
  ]),
];

function bottomHollowing(overrides: {
  slots: ReturnType<typeof createFreeSlotInstance>[];
  magnets?: { id: string; offsetX: number; offsetY: number }[];
  stackableBox?: typeof box;
}): typeof custom {
  const magnets = overrides.magnets ?? [{ id: "m1", offsetX: 0, offsetY: 0 }];
  return {
    ...custom,
    stackableBox: overrides.stackableBox ?? custom.stackableBox,
    slots: overrides.slots,
    bottomHollowing: {
      enabled: true,
      rimWidth: 2,
      ribWidth: 2,
      magnetWallThickness: 1,
      magnetDiameter: 5,
      magnetDepth: 2,
      magnetsBySlotId: Object.fromEntries(
        overrides.slots.map((slot) => [slot.id, magnets]),
      ),
    },
  } as typeof custom;
}

it("记录旧中心孔与旋转镂空双孔的几何基准", () => {
  const centered = { ...grid, rows: 1, columns: 2, baseThickness: 3,
    baseHoleStructure: "magnet-post-hole" as const, magnetPostHoleDiameter: 5, magnetPostHoleDepth: 2 };
  const rotated = cases.find(([name]) => name === "自定义底部镂空非对称双孔旋转椭圆")![1];
  if (rotated.mode !== "custom") throw new Error("几何基准需要自定义模式样例");
  const snapshots: FlatTraySnapshot[] = [{ mode: "grid", params: centered }, rotated];
  expect(snapshots.map((snapshot) => {
    const plan = prepareStepConstruction(snapshot);
    const model = snapshot.mode === "grid" ? createTrayModel(snapshot.params) : createCustomTrayModel(snapshot.params);
    const round = (value: number) => Number(value.toFixed(4));
    return {
      bounds: measurements.measureBoundingBox(model).map((point) => point.map(round)),
      volume: round(measurements.measureVolume(model)),
      holes: [
        ...plan.baseHoles.instructions.map(({ x, y, diameter, bottom, top }) => [x, y, diameter, bottom, top]),
        ...("bottomHollowing" in plan && plan.bottomHollowing
          ? plan.bottomHollowing.holes.map(({ x, y, radius, bottom, top }) =>
            [x, y, radius * 2, bottom, top])
          : []),
      ].map((hole) => hole.map(round)),
    };
  })).toMatchInlineSnapshot(`
    [
      {
        "bounds": [
          [
            -39.9,
            -21.2,
            0,
          ],
          [
            39.9,
            21.2,
            6,
          ],
        ],
        "holes": [
          [
            -18.7,
            0,
            5,
            1,
            3,
          ],
          [
            18.7,
            0,
            5,
            1,
            3,
          ],
        ],
        "volume": 15199.4303,
      },
      {
        "bounds": [
          [
            -50,
            -40,
            0,
          ],
          [
            50,
            40,
            6,
          ],
        ],
        "holes": [
          [
            8.3923,
            9.4641,
            5,
            1,
            3,
          ],
          [
            -9.1244,
            -12.1962,
            5,
            1,
            3,
          ],
        ],
        "volume": 34139.7806,
      },
    ]
  `);
});

it("STEP 构造拒绝被固定底板边缘截断的镂空槽位", () => {
  const params = bottomHollowing({
    slots: [createFreeSlotInstance({ id: "a", x: 40, y: 40, width: 40 })],
    magnets: [],
  });
  expect(() => prepareStepConstruction({ mode: "custom", params })).not.toThrow();
  expect(() => prepareStepConstruction({
    mode: "custom", params: { ...params, trayWidth: 50 },
  })).toThrow(/底板边界/);
});

describe("真实内核 STEP 往返", () => {
  beforeAll(async () => { await loadStepKernel(); }, 15000);

  it("旋转椭圆的两枚偏心孔在 JSCAD 与 STEP 保留各自孔深", () => {
    const params = {
      ...custom,
      baseThickness: 3,
      baseHoleStructure: "magnet-post-hole" as const,
      slots: [createFreeSlotInstance({ id: "a", x: 50, y: 40, width: 50, height: 30, rotation: 90 })],
      magnetPostHoles: {
        schemaVersion: 1 as const,
        defaultPattern: { diameter: 5, depth: 2, holes: [
          { id: "a", offsetX: -7, offsetY: 0 },
          { id: "b", offsetX: 9, offsetY: 0, diameter: 3, depth: 1 },
        ] },
        overridesByTargetId: {},
      },
    };
    const mesh = createCustomTrayModel(params);
    const plan = prepareStepConstruction({ mode: "custom", params });
    const step = realizeStepTray(plan);
    try {
      expect(plan.baseHoles.instructions).toMatchObject([
        { y: -7, bottom: 1, diameter: 5 }, { y: 9, bottom: 2, diameter: 3 },
      ]);
      for (const [y, z, solid] of [[-7, 0.99, true], [-7, 1.01, false], [9, 1.99, true], [9, 2.01, false]] as const) {
        const probe = makeBox([-0.1, y - 0.1, z - 0.004], [0.1, y + 0.1, z + 0.004]);
        const slice = step.intersect(probe);
        try {
          const meshSlice = booleans.intersect(mesh, primitives.cuboid({ center: [0, y, z], size: [0.2, 0.2, 0.008] }));
          expect(measurements.measureVolume(meshSlice) > 0.0001).toBe(solid);
          expect(measureVolume(slice) > 0.0001).toBe(solid);
        } finally { slice.delete(); probe.delete(); }
      }
    } finally { step.delete(); }
  });

  it("共享镂空布局独占切孔计划，普通孔保持休眠", () => {
    const initial = bottomHollowing({ slots: [createFreeSlotInstance({ id: "a", x: 50, y: 40, width: 60 })] });
    const params = {
      ...initial,
      baseHoleStructure: "magnet-post-hole" as const,
      bottomHollowing: {
        ...initial.bottomHollowing!,
        magnetPostHoles: {
          schemaVersion: 1 as const,
          defaultPattern: { diameter: 5, depth: 2, holes: [
            { id: "one", offsetX: -8, offsetY: 0 },
            { id: "two", offsetX: 8, offsetY: 0, diameter: 3, depth: 1 },
          ] },
          overridesByTargetId: {},
        },
      },
    };
    const plan = prepareStepConstruction({ mode: "custom", params });
    expect(plan.baseHoles.instructions).toMatchObject([
      { x: -8, diameter: 5, ownerId: "custom-hollowing" },
      { x: 8, diameter: 3, ownerId: "custom-hollowing" },
    ]);
    const step = realizeStepTray(plan);
    try {
      const meshVolume = measurements.measureVolume(createCustomTrayModel(params));
      expect(Math.abs(measureVolume(step) - meshVolume) / meshVolume).toBeLessThan(0.002);
    } finally { step.delete(); }
  });

  it("STL 和 STEP 的磁铁盲孔都保留 1 mm 底壁", () => {
    const params = bottomHollowing({
      slots: [createFreeSlotInstance({ id: "a", x: 50, y: 40, width: 40 })],
    });
    const model = createCustomTrayModel(params);
    const meshProbe = primitives.cuboid({ center: [0, 0, 0.99], size: [1, 1, 0.01] });
    const meshSlice = booleans.intersect(model, meshProbe);
    const step = realizeStepTray(prepareStepConstruction({ mode: "custom", params }));
    const stepProbe = makeBox([-0.5, -0.5, 0.985], [0.5, 0.5, 0.995]);
    const stepSlice = step.intersect(stepProbe);
    try {
      expect(measureVolume(stepSlice)).toBeCloseTo(0.01, 4);
      expect(measurements.measureVolume(meshSlice)).toBeCloseTo(0.01, 4);
    } finally {
      stepSlice.delete();
      stepProbe.delete();
      step.delete();
    }
  });

  it.each(cases)("%s", async (_name, snapshot) => {
    const plan = prepareStepConstruction(snapshot);
    const model = snapshot.mode === "grid" ? createTrayModel(snapshot.params) : createCustomTrayModel(snapshot.params, plan.contoured);
    const shape = realizeStepTray(plan);
    try {
      const { volume, bounds, solidCount } = validateStepSolid(shape, "托盘");
      expect(solidCount).toBe(plan.contoured.status === "ready" ? Math.max(1, plan.contoured.value.bodyCount) : 1);
      const reference = measurements.measureVolume(model);
      expect(Math.abs(volume - reference) / reference).toBeLessThan(0.002);
      const refBounds = measurements.measureBoundingBox(model);
      for (const [index, coordinate] of bounds.flat().entries()) {
        expect(Math.abs(coordinate - refBounds.flat()[index])).toBeLessThan(0.001);
      }
      const blob = exportSTEP([{ shape, name: "tray" }], { unit: "MM", modelUnit: "MM" });
      const step = await blob.text();
      expect(step).toMatch(/MANIFOLD_SOLID_BREP|BREP_WITH_VOIDS/);
      expect(step).toContain("SI_UNIT(.MILLI.,.METRE.)");
      expect(step).toContain("AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF");
      if (plan.grooves.some(({ shape }) => shape === "circle")) {
        expect(step).toContain("CYLINDRICAL_SURFACE");
      }
      const restored = requireStepSolid(await importSTEP(blob));
      try {
        const roundTrip = validateStepSolid(restored, "读回托盘");
        expect(roundTrip.solidCount).toBe(solidCount);
        expect(Math.abs(measureVolume(restored) - volume)).toBeLessThan(Math.max(0.001, volume * 1e-8));
        for (const [index, coordinate] of roundTrip.bounds.flat().entries()) {
          expect(Math.abs(coordinate - bounds.flat()[index])).toBeLessThan(0.001);
        }
      } finally { restored.delete(); }
    } finally { shape.delete(); }
  }, 15000);

  it("拒绝非有限参数和无法容纳的底孔", () => {
    expect(() => prepareStepConstruction({ mode: "grid", params: { ...grid, rows: Infinity } })).toThrow("网格行列");
    expect(() => prepareStepConstruction({ mode: "grid", params: { ...grid, slotDiameter: 10 } })).toThrow();
  });

  it("盒盖在自己的构造坐标中落地，并保存现有配合尺寸", async () => {
    const plan = prepareStepConstruction({ mode: "grid", params: { ...grid, stackableBox: box } });
    const lid = realizeStepLid(plan);
    try {
      const { bounds, volume, solidCount } = validateStepSolid(lid, "盖子");
      const reference = createStackableBoxLid(plan.box);
      expect(solidCount).toBe(1);
      expect(bounds[0][2]).toBeCloseTo(0, 5);
      expect(bounds[1][0] - bounds[0][0]).toBeCloseTo(box.outerWidth, 5);
      expect(bounds[1][2]).toBeCloseTo(measurements.measureBoundingBox(reference)[1][2], 5);
      expect(Math.abs(volume - measurements.measureVolume(reference)) / volume).toBeLessThan(0.002);
      const restored = requireStepSolid(await importSTEP(exportSTEP([{ shape: lid, name: "lid" }], { unit: "MM" })));
      try { expect(validateStepSolid(restored, "盖子").volume).toBeCloseTo(volume, 4); }
      finally { restored.delete(); }
    } finally { lid.delete(); }
  });

  it("拉伸采样底座时保留内环通孔", () => {
    const body = extrudeStepRegion([[0, 0], [20, 0], [20, 20], [0, 20]],
      [[[5, 5], [5, 15], [15, 15], [15, 5]]], 0, 5);
    try { expect(validateStepSolid(body, "有孔底座").volume).toBeCloseTo(1500, 8); }
    finally { body.delete(); }
  });
});

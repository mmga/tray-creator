import { describe, expect, it } from "vitest";
import {
  applyFlatTrayBaseHoleSupportingThickness,
  createCustomBaseHoleConstructionPlan,
  createGridBaseHoleConstructionPlan,
  createSteppedBaseHoleConstructionPlan,
} from "@/lib/base-hole-planning";
import { getRequiredBaseHoleSupportingThickness } from "@/lib/base-hole-construction-plan";
import { resolveMagneticBaseHolePreset } from "@/lib/base-hole-config";
import { DEFAULT_TRAY_PARAMS } from "@/lib/grid-config";
import { validateGridBox } from "@/lib/grid-layout-math";
import { STACKABLE_BOX_DEFAULTS } from "@/lib/stackable-box";
import { CUSTOM_LAYOUT_DEFAULTS } from "@/lib/custom-config";
import { STEPPED_LAYOUT_DEFAULTS } from "@/lib/stepped-config";
import { customContouredStateForTest, steppedContouredStateForTest } from "@/test/contoured-state";
import type { CustomLayoutParams, SteppedLayoutParams } from "@/types/custom-tray";

describe("Base-hole Construction Plan Interface", () => {
  it.each([
    [40.03, 0.405, true], // 宽度 66.44 舍入为 66.4，实测侧壁 0.585。
    [40, 0.39, false], // 宽度 66.38 舍入为 66.4，实测侧壁 0.6。
    [40, 0.4, false],
  ])("自动底板按成品外形检查磁吸孔，中心距 %s mm、边距 %s mm", (distance, margin, blocked) => {
    const plan = createCustomBaseHoleConstructionPlan({
      ...CUSTOM_LAYOUT_DEFAULTS, footprintStyle: "rectangular", traySizingMode: "auto",
      baseHoleStructure: "magnetic-base-hole", smallBaseHoleSize: "25",
      boundarySpacingIndependent: true, boundarySpacing: margin, cornerRadius: 10,
      slots: [55, 55 + distance].map((x, i) => ({
        id: String(i), shape: "circle", width: 25, height: 25, rotation: 0, x, y: 30,
      })),
    });
    expect(plan.blocked).toBe(blocked);
    expect(plan.violations.map(v => v.slotIds)).toEqual(blocked ? [["0"], ["1"]] : []);
  });

  it("堆叠盒按实际盒底校验磁吸孔，不受休眠的托盘边距影响", () => {
    const params = { ...DEFAULT_TRAY_PARAMS, rows: 1, columns: 1, spacing: 0,
      holeDiameter: 25, slotDiameter: 25.4, smallBaseHoleSize: "25" as const };
    expect(createGridBaseHoleConstructionPlan(params).blocked).toBe(true);
    const box = { ...params, stackableBox: { ...STACKABLE_BOX_DEFAULTS, enabled: true } };
    expect(validateGridBox(box).valid).toBe(true);
    expect(createGridBaseHoleConstructionPlan(box).blocked).toBe(false);
  });

  it.each([[32.8, false], [32.7, true]])("盒底斜面按磁吸腔最低截面检查侧壁，盒宽 %s mm", (outerWidth, blocked) => {
    const stackableBox = { ...STACKABLE_BOX_DEFAULTS, enabled: true, outerWidth, minimumWallClearance: 0 };
    const grid = { ...DEFAULT_TRAY_PARAMS, rows: 1, columns: 1, holeDiameter: 20, slotDiameter: 20.4, stackableBox };
    expect(validateGridBox(grid).valid).toBe(true);
    expect(createGridBaseHoleConstructionPlan(grid).blocked).toBe(blocked);
    const custom = { ...CUSTOM_LAYOUT_DEFAULTS, stackableBox, baseThickness: 3,
      baseHoleStructure: "magnetic-base-hole" as const,
      slots: [{ id: "a", x: outerWidth / 2, y: 50, shape: "circle" as const, width: 20, height: 20, rotation: 0 }] };
    expect(createCustomBaseHoleConstructionPlan(custom).blocked).toBe(blocked);
  });

  it("长方形双铁片按名义长边等分，零间距与仅底板模式均保留孔距", () => {
    const params = { ...DEFAULT_TRAY_PARAMS, rows: 2, columns: 1, spacing: 0,
      slotShape: "rectangle" as const, slotBaseWidth: 30, slotBaseHeight: 60 };
    expect(createGridBaseHoleConstructionPlan(params).instructions).toMatchObject([
      { x: 0, y: -30 }, { x: 0, y: 30 },
    ]);
    const dual = { ...params, dualMagneticBaseHoles: true };
    for (const basePlateOnly of [false, true]) {
      const plan = createGridBaseHoleConstructionPlan({ ...dual, basePlateOnly });
      expect(plan.blocked).toBe(false);
      expect(plan.instructions.map(({ x, y, diameter }) => [x, y, diameter])).toEqual(
        [-45, -15, 15, 45].map((y) => [0, y, 25.2]),
      );
    }
    expect(createGridBaseHoleConstructionPlan({ ...dual, rows: 1, slotBaseWidth: 60,
      slotBaseHeight: 30 }).instructions).toMatchObject([{ x: -15, y: 0 }, { x: 15, y: 0 }]);
    expect(createGridBaseHoleConstructionPlan({ ...dual, slotBaseHeight: 30 }).instructions).toHaveLength(2);
    expect(createGridBaseHoleConstructionPlan({ ...dual, baseHoleStructure: "magnet-post-hole" })
      .instructions).toHaveLength(2);
  });

  it("双铁片按实际孔心检查同槽隔墙和外侧壁", () => {
    const params = { ...DEFAULT_TRAY_PARAMS, rows: 1, columns: 1, dualMagneticBaseHoles: true,
      slotShape: "rectangle" as const, slotBaseWidth: 50, slotBaseHeight: 75 };
    const plan = createGridBaseHoleConstructionPlan(params);
    expect(plan.blocked).toBe(true);
    expect(plan.violations[0].message).toContain("隔墙");
    const tight = createGridBaseHoleConstructionPlan({ ...params, slotBaseHeight: 82,
      spacing: 0, zeroSpacingTolerance: 0 });
    expect(tight.violations[0].message).toContain("侧壁");
  });

  it("按圆形直径或非圆形短边匹配磁吸孔", () => {
    expect(resolveMagneticBaseHolePreset("circle", 25, 25)).toBe("20");
    expect(resolveMagneticBaseHolePreset("circle", 25, 25, "25")).toBe("25");
    expect(resolveMagneticBaseHolePreset("rectangle", 25, 50)).toBe("20");
    expect(resolveMagneticBaseHolePreset("rectangle", 25, 50, "25")).toBe("25");
    expect(resolveMagneticBaseHolePreset("ellipse", 60, 25)).toBe("20");
    expect(resolveMagneticBaseHolePreset("ellipse", 25, 60, "25")).toBe("25");
    expect(resolveMagneticBaseHolePreset("circle", 32, 32)).toBe("25");
    expect(resolveMagneticBaseHolePreset("circle", 59, 59)).toBe("25");
    expect(resolveMagneticBaseHolePreset("circle", 60, 60)).toBe("40");
    expect(resolveMagneticBaseHolePreset("ellipse", 60, 35)).toBe("25");
    expect(resolveMagneticBaseHolePreset("ellipse", 75, 42)).toBe("40");
    expect(resolveMagneticBaseHolePreset("rectangle", 40, 100)).toBe("25");
    expect(resolveMagneticBaseHolePreset("rectangle", 50, 75)).toBe("40");
  });

  it("返回同一托盘逐槽位匹配后的混合磁吸孔规格", () => {
    expect(createCustomBaseHoleConstructionPlan({
      ...CUSTOM_LAYOUT_DEFAULTS,
      baseHoleStructure: "magnetic-base-hole",
      smallBaseHoleSize: "20",
      slots: [
        { id: "small", x: 30, y: 30, shape: "circle", width: 25, height: 25, rotation: 0 },
        { id: "large", x: 90, y: 30, shape: "ellipse", width: 75, height: 42, rotation: 0 },
      ],
    }).resolvedMagneticPresets).toEqual(["20", "40"]);

    expect(createCustomBaseHoleConstructionPlan({
      ...CUSTOM_LAYOUT_DEFAULTS,
      baseHoleStructure: "magnetic-base-hole",
      smallBaseHoleSize: "25",
      slots: [
        { id: "small", x: 30, y: 30, shape: "circle", width: 25, height: 25, rotation: 0 },
      ],
    }).instructions).toMatchObject([{ preset: "25", diameter: 25.2 }]);
  });

  it("计算两种孔位结构的最小承载厚度", () => {
    expect(getRequiredBaseHoleSupportingThickness({
      baseHoleStructure: "magnetic-base-hole",
      magnetPostHoleDepth: 2,
    })).toBe(2.4);
    expect(getRequiredBaseHoleSupportingThickness({
      baseHoleStructure: "magnet-post-hole",
      magnetPostHoleDepth: 3,
    })).toBe(4);
  });

  it("未启用底孔时在进入 Mode 槽位 Adapter 前返回", () => {
    let slotsReadCount = 0;
    const params = new Proxy(
      {
        ...STEPPED_LAYOUT_DEFAULTS,
        baseHoleStructure: "none" as const,
      },
      {
        get(target, property, receiver) {
          if (property === "slots") {
            slotsReadCount += 1;
            throw new Error("无底孔校验不应读取槽位");
          }
          return Reflect.get(target, property, receiver);
        },
      },
    ) as SteppedLayoutParams;

    expect(createSteppedBaseHoleConstructionPlan(params).violations).toEqual([]);
    expect(slotsReadCount).toBe(0);
  });

  it("按孔位结构自动提高平底和简易阶梯承载厚度", () => {
    expect(applyFlatTrayBaseHoleSupportingThickness({
      ...CUSTOM_LAYOUT_DEFAULTS,
      baseThickness: 1,
      baseHoleStructure: "magnet-post-hole",
      magnetPostHoleDepth: 3,
    }).baseThickness).toBe(4);
  });

  it("报告磁铁桩孔大于槽位最短成品尺寸", () => {
    const smallParams = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      baseHoleStructure: "magnet-post-hole",
      magnetPostHoleDiameter: 15,
      slots: [{
        id: "small-slot",
        x: 50,
        y: 50,
        shape: "ellipse",
        width: 20,
        height: 10,
        slotWidth: 20.4,
        slotHeight: 10.4,
        rotation: 0,
      }],
    };
    const violations = createCustomBaseHoleConstructionPlan(
      smallParams as CustomLayoutParams,
    ).violations;
    expect(violations).toMatchObject([
      { kind: "magnet-post-hole-fit", slotIds: ["small-slot"] },
    ]);
  });

  it("报告贴近外壁和间距不足的磁吸孔", () => {
    const edge = createCustomBaseHoleConstructionPlan({
      ...CUSTOM_LAYOUT_DEFAULTS,
      traySizingMode: "fixed",
      trayWidth: 40,
      trayDepth: 40,
      baseHoleStructure: "magnetic-base-hole",
      slots: [{ id: "edge", x: 10, y: 20, shape: "circle", width: 25, height: 25, rotation: 0 }],
    }).violations;
    expect(edge.some((item) => item.slotIds.includes("edge"))).toBe(true);

    const adjacent = createGridBaseHoleConstructionPlan({
      ...DEFAULT_TRAY_PARAMS,
      rows: 1,
      columns: 2,
      holeDiameter: 20,
      slotDiameter: 20.4,
      spacing: 5,
      spacingX: 5,
      spacingY: 5,
      boundarySpacing: 13,
      boundarySpacingIndependent: true,
      baseHoleStructure: "magnetic-base-hole",
    }).violations;
    expect(adjacent.some((item) => item.slotIds.length === 2)).toBe(true);
  });

  it.each([[0.4, true], [0.5, false]] as const)("旋转椭圆按最薄处检查弧形磁吸腔侧壁，边距 %s mm", (spacing, blocked) => {
    const slot = { id: "tilted", shape: "ellipse" as const, width: 60, height: 25, x: 60, y: 50,
      rotation: 5.625, outerOffset: 0.25, profileExponent: 2.05 };
    const common = { footprintStyle: "contoured" as const, spacing, boundarySpacingIndependent: false,
      baseHoleStructure: "magnetic-base-hole" as const, smallBaseHoleSize: "25" as const };
    const custom = { ...CUSTOM_LAYOUT_DEFAULTS, ...common, slots: [slot] };
    const stepped = { ...STEPPED_LAYOUT_DEFAULTS, ...common,
      slots: [{ ...slot, groupId: STEPPED_LAYOUT_DEFAULTS.groups[0].id }] };
    const plans = [
      createCustomBaseHoleConstructionPlan(custom, { contouredState: customContouredStateForTest(custom) }),
      createSteppedBaseHoleConstructionPlan(stepped, { contouredState: steppedContouredStateForTest(stepped) }),
    ];
    for (const plan of plans) {
      expect(plan.instructions).toMatchObject([{ diameter: 25.2 }]);
      expect(plan.blocked).toBe(blocked);
      expect(plan.violations.map(v => v.slotIds)).toEqual(blocked ? [["tilted"]] : []);
    }
  });

  it.each(["contoured", "polygonal"] as const)("%s 按实际外缘评估磁吸孔边缘", (footprintStyle) => {
    // 一个远离其它槽的槽位：contoured footprint 会在它周围形成独立的小实体，
    // 磁吸孔半径加 0.6mm 侧壁要求，对小槽位应触发不适配
    const contouredSmallParams = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      footprintStyle,
      baseHoleStructure: "magnetic-base-hole",
      slots: [
        { id: "small", x: 0, y: 0, shape: "circle", width: 10, height: 10, rotation: 0 },
      ],
    } satisfies CustomLayoutParams;
    const violations = createCustomBaseHoleConstructionPlan(
      contouredSmallParams,
      { contouredState: customContouredStateForTest(contouredSmallParams) },
    ).violations;
    expect(violations.some((item) => item.slotIds.includes("small"))).toBe(true);

    // 较大槽位在 contoured 下应能容纳对应磁吸孔
    const largeParams = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      footprintStyle,
      baseHoleStructure: "magnetic-base-hole",
      slots: [
        { id: "large", x: 0, y: 0, shape: "circle", width: 40, height: 40, rotation: 0 },
      ],
    } satisfies CustomLayoutParams;
    const ok = createCustomBaseHoleConstructionPlan(
      largeParams,
      { contouredState: customContouredStateForTest(largeParams) },
    ).violations;
    expect(ok.some((item) => item.slotIds.includes("large"))).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import {
  createBaseHoleConstructionPlan,
  createProjectedMagnetPostHolePlan,
  getRequiredBaseHoleSupportingThickness,
  projectMagnetPostHoles,
  type BaseHoleProjectedSlot,
} from "@/lib/base-hole-construction-plan";
import type { BaseHoleParams } from "@/types/tray";

function params(overrides: Partial<BaseHoleParams> = {}): BaseHoleParams {
  return {
    baseHoleStructure: "magnetic-base-hole",
    baseHoleSize: "25",
    magnetPostHoleDiameter: 5,
    magnetPostHoleDepth: 2,
    ...overrides,
  };
}

function slot(overrides: Partial<BaseHoleProjectedSlot> = {}): BaseHoleProjectedSlot {
  return {
    id: "slot-1",
    shape: "circle",
    nominalWidth: 32,
    nominalHeight: 32,
    finalWidth: 32.4,
    finalHeight: 32.4,
    x: 10,
    y: 20,
    floorHeight: 3,
    containsExpandedHole: () => true,
    ...overrides,
  };
}

describe("Base-hole Construction Plan", () => {
  it("新版计划只在同一零件检查孔间距，并按实际材料检测底壁", () => {
    const layout = {
      schemaVersion: 1 as const,
      defaultPattern: { diameter: 5, depth: 2, holes: [{ id: "center", offsetX: 0, offsetY: 0 }] },
      overridesByTargetId: {},
    };
    const left = { id: "left", x: 0, y: 0, floorHeight: 3, partId: "one",
      containsOpening: () => true, containsMaterial: (_x: number, _y: number, _r: number, bottom: number) => bottom >= -1e-6 };
    const right = { ...left, id: "right", x: 5.6 };
    expect(createProjectedMagnetPostHolePlan(layout, "grid", [left, right]).blocked).toBe(false);
    const thin = { ...right, x: 5.599, floorHeight: 2.999 };
    const plan = createProjectedMagnetPostHolePlan(layout, "grid", [left, thin]);
    expect(plan.violations.map(({ code }) => code)).toEqual(["bottom-wall", "hole-spacing"]);
    expect(createProjectedMagnetPostHolePlan(layout, "grid", [left, { ...thin, partId: "two" }])
      .violations.map(({ code }) => code)).toEqual(["bottom-wall"]);
  });

  it("共享布局按槽位旋转逐孔投影，保持独立规格和孔归属", () => {
    const holes = projectMagnetPostHoles({
      schemaVersion: 1,
      defaultPattern: { diameter: 5, depth: 2, holes: [
        { id: "a", offsetX: 4, offsetY: 0 },
        { id: "b", offsetX: 0, offsetY: -2, diameter: 3, depth: 1 },
      ] },
      overridesByTargetId: { omitted: { diameter: 5, depth: 2, holes: [] } },
    }, "custom", [slot({ rotation: 90, floorHeight: 5 }), slot({ id: "omitted" })]);
    expect(holes).toMatchObject([
      { holeId: '["custom","slot-1","a"]', targetId: "slot-1", x: 10, y: 24, diameter: 5, bottom: 3, top: 5 },
      { holeId: '["custom","slot-1","b"]', targetId: "slot-1", x: 12, y: 20, diameter: 3, bottom: 4, top: 5 },
    ]);
  });

  it.each([[0.6, false], [0.599, true]])("磁吸孔在隔墙为 %s mm 时的阻断结果为 %s", (wall, blocked) => {
    const plan = createBaseHoleConstructionPlan(params(), [
      slot(),
      slot({ id: "slot-2", x: 10 + 25.2 + wall }),
    ]);
    expect(plan.instructions.map((hole) => hole.diameter)).toEqual([25.2, 25.2]);
    expect(plan.blocked).toBe(blocked);
  });

  it("异径孔按原切割顺序报告所有冲突，保留双铁片提示并排除上下错层", () => {
    const plan = createBaseHoleConstructionPlan(params(), [
      slot({ id: "large", nominalWidth: 60, nominalHeight: 60, x: 33.399 }),
      slot({ id: "twin", magneticHoleCenters: [{ x: 25, y: 20 }, { x: 0, y: 20 }] }),
      slot({ id: "above", x: 25, floorHeight: 4.4 }),
      slot({ id: "diagonal", x: 30, y: 45.8 }),
      slot({ id: "right", x: 50 }),
    ]);
    expect(plan.violations.map(({ slotIds }) => slotIds)).toEqual([
      ["large", "twin"], ["large", "twin"], ["large", "diagonal"], ["large", "right"],
      ["twin"], ["twin", "right"],
    ]);
    expect(plan.violations[4].message).toContain("双铁片");
  });

  it.each([[25, 2.2], [32, 2.4], [60, 2.4]])(
    "%s mm 槽按实际磁片检查底壁，少 0.001 mm 就阻止切削",
    (nominalWidth, minimum) => {
      const plan = (floorHeight: number) => createBaseHoleConstructionPlan(params(), [
        slot({ nominalWidth, nominalHeight: nominalWidth, floorHeight }),
      ]);
      expect(plan(minimum).blocked).toBe(false);
      expect(plan(minimum - 0.001)).toMatchObject({
        blocked: true, violations: [{ code: "bottom-wall", slotIds: ["slot-1"] }],
      });
    },
  );

  it("为每个投影槽位生成不可变语义的磁吸孔切割指令", () => {
    const plan = createBaseHoleConstructionPlan(params(), [
      slot(),
      slot({ id: "slot-2", nominalWidth: 60, nominalHeight: 60, x: 60 }),
    ]);

    expect(plan).toMatchObject({
      structure: "magnetic-base-hole",
      supportingThickness: 2.4,
      resolvedMagneticPresets: ["25", "40"],
      blocked: false,
    });
    expect(plan.instructions).toMatchObject([
      { kind: "magnetic-base-hole", slotId: "slot-1", preset: "25", top: 2.4, bottom: 1.2 },
      { kind: "magnetic-base-hole", slotId: "slot-2", preset: "40", top: 2.4, bottom: 1 },
    ]);
  });

  it("保留全部违规和切割指令，但把计划标记为阻断", () => {
    const plan = createBaseHoleConstructionPlan(params(), [
      slot({ containsExpandedHole: () => false }),
      slot({ id: "slot-2", x: 20, containsExpandedHole: () => false }),
    ]);

    expect(plan.instructions).toHaveLength(2);
    expect(plan.violations.map((violation) => violation.slotIds)).toEqual([
      ["slot-1"],
      ["slot-2"],
      ["slot-1", "slot-2"],
    ]);
    expect(plan.blocked).toBe(true);
  });

  it("磁铁桩孔使用显式尺寸并从 Slot Floor 向下延伸", () => {
    const plan = createBaseHoleConstructionPlan(params({
      baseHoleStructure: "magnet-post-hole",
      magnetPostHoleDiameter: 6,
      magnetPostHoleDepth: 2.5,
    }), [slot({ floorHeight: 4 })]);

    expect(plan.supportingThickness).toBe(3.5);
    expect(plan.instructions).toEqual([{
      kind: "magnet-post-hole",
      slotId: "slot-1",
      x: 10,
      y: 20,
      floorHeight: 4,
      diameter: 6,
      depth: 2.5,
      bottom: 1.5,
      top: 4,
    }]);
  });

  it("无孔结构不生成指令，并由 Module 统一给出支撑厚度", () => {
    expect(createBaseHoleConstructionPlan(params({ baseHoleStructure: "none" }), [slot()]))
      .toMatchObject({ instructions: [], violations: [], blocked: false });
    expect(getRequiredBaseHoleSupportingThickness(params({
      baseHoleStructure: "magnet-post-hole",
      magnetPostHoleDepth: 3,
    }))).toBe(4);
  });
});

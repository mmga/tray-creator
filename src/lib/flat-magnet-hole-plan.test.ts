import { expect, it } from "vitest";
import { DEFAULT_TRAY_PARAMS } from "./grid-config";
import { planCustomTrayConstruction, planGridTrayConstruction } from "./flat-tray-construction";
import { CUSTOM_LAYOUT_DEFAULTS } from "./custom-config";
import { STACKABLE_BOX_DEFAULTS } from "./stackable-box";
import { validateCustomBox } from "./custom-layout-math";
import { createTrayModel } from "./tray-model";

const base = { ...DEFAULT_TRAY_PARAMS, rows: 1, columns: 1, spacing: 0,
  boundarySpacing: 0, boundarySpacingIndependent: true, sideBevelWidth: 0, cornerRadius: 0,
  baseThickness: 3, baseHoleStructure: "magnet-post-hole" as const, basePlateOnly: false };
const withHole = (offsetX: number, baseThickness = 3) => ({
  ...base,
  baseThickness,
  magnetPostHoles: {
    schemaVersion: 1 as const,
    defaultPattern: { diameter: 5, depth: 2, holes: [{ id: "h", offsetX, offsetY: 0 }] },
    overridesByTargetId: {},
  },
});

it("普通桩孔按实际平面底板判断 0.6 mm 侧壁和 1 mm 底壁", () => {
  const edge = planGridTrayConstruction(base).grooves[0].width / 2;
  expect(planGridTrayConstruction(withHole(edge - 2.5 - 0.6)).baseHoles.blocked).toBe(false);
  expect(planGridTrayConstruction(withHole(edge - 2.5 - 0.599)).baseHoles.violations[0].code).toBe("side-wall");
  expect(planGridTrayConstruction(withHole(0, 2.999)).baseHoles.violations[0].code).toBe("bottom-wall");
  expect(() => createTrayModel(withHole(edge - 2))).toThrow("孔口超出");
});

it("旧磁吸底板路径保持可用，新磁铁桩孔布局不能用于该结构", () => {
  expect(() => planGridTrayConstruction({ ...base, basePlateOnly: true, baseHoleStructure: "magnetic-base-hole" }))
    .not.toThrow();
  expect(() => createTrayModel({ ...withHole(0), basePlateOnly: true })).toThrow("磁吸底板");
});

it("带桩孔的矮盒仍可计算编辑计划，由盒体校验阻止生成", () => {
  const params = { ...CUSTOM_LAYOUT_DEFAULTS, baseHoleStructure: "magnet-post-hole" as const,
    magnetPostHoles: withHole(0).magnetPostHoles,
    stackableBox: { ...STACKABLE_BOX_DEFAULTS, enabled: true, outerHeight: 10 },
    slots: [{ id: "a", x: 50, y: 50, shape: "circle" as const, width: 32, height: 32, rotation: 0 }] };
  expect(validateCustomBox(params).valid).toBe(false);
  expect(planCustomTrayConstruction(params, { status: "inactive" }).baseHoles.instructions).toHaveLength(1);
});

import { expect, it } from "vitest";
import { getMagnetPatternForTarget } from "./magnet-post-hole-layout";
import {
  getActiveMagnetHoleLayout, migrateImportedHollowingMagnetHoles,
  migrateLegacyHollowingMagnetHoles, migrateLegacyMagnetPostHoles,
} from "./magnet-post-hole-migration";
import { CUSTOM_LAYOUT_DEFAULTS, createDefaultBottomHollowingParams } from "./custom-config";
import { setBottomHollowingEnabled } from "./custom-bottom-hollowing";
import { buildCurrentParamArtifact } from "./current-param-artifact-encoder";
import { planCustomTrayConstruction } from "./flat-tray-construction";
import { readDraftParamArtifact } from "./historical-param-artifact-reader";

it("普通与镂空历史编排分别迁移，开关只选择当前布局", () => {
  const ordinary = migrateLegacyMagnetPostHoles({ magnetPostHoleDiameter: 6, magnetPostHoleDepth: 1 });
  const hollowing = migrateLegacyHollowingMagnetHoles({
    magnetDiameter: 5,
    magnetDepth: 2,
    magnetsBySlotId: { empty: [], ["__proto__"]: [{ id: "offset", offsetX: -4, offsetY: 3 }] },
  });
  const input = {
    baseHoleStructure: "magnet-post-hole" as const,
    magnetPostHoles: ordinary,
    bottomHollowing: { enabled: true, magnetPostHoles: hollowing },
  };
  expect(getActiveMagnetHoleLayout(input)).toBe(hollowing);
  expect(getMagnetPatternForTarget(hollowing, "empty").holes).toEqual([]);
  expect(getMagnetPatternForTarget(hollowing, "__proto__").holes).toEqual([
    { id: "offset", offsetX: -4, offsetY: 3 },
  ]);
  expect(getMagnetPatternForTarget(hollowing, "missing").holes).toEqual([
    { id: "center", offsetX: 0, offsetY: 0 },
  ]);
  const disabled = { ...input, bottomHollowing: { ...input.bottomHollowing, enabled: false } };
  expect(getActiveMagnetHoleLayout(disabled)).toBe(ordinary);
  expect(getActiveMagnetHoleLayout({ ...disabled, baseHoleStructure: "magnetic-base-hole" })).toBeUndefined();
});

it("根据原始镂空字段区分未初始化与已保存布局，并排除规范化临时孔", () => {
  const config = {
    ...createDefaultBottomHollowingParams(),
    enabled: true,
    magnetsBySlotId: { temporary: [{ id: "random", offsetX: 0, offsetY: 0 }], empty: [] },
  };
  expect(migrateImportedHollowingMagnetHoles(undefined, config)).toBeUndefined();
  const migrated = migrateImportedHollowingMagnetHoles({
    enabled: true, magnetsBySlotId: { empty: [] },
  }, config)!;
  expect(Object.keys(migrated.overridesByTargetId)).toEqual(["empty"]);
  expect(getMagnetPatternForTarget(migrated, "temporary").holes[0].id).toBe("center");
  expect(() => migrateImportedHollowingMagnetHoles({
    enabled: true,
    magnetPostHoles: {
      ...migrated,
      defaultPattern: { ...migrated.defaultPattern, holes: [
        ...migrated.defaultPattern.holes, ...migrated.defaultPattern.holes,
      ] },
    },
  }, config)).toThrow("bottomHollowing.magnetPostHoles");
});

const slots = [40, 100].map((x, i) => ({
  id: String(i), x, y: 40, width: 40, height: 40, rotation: 0, shape: "circle" as const,
}));
const idFactory = { createId: () => "temporary" };

it("旧档未记录镂空时首次开启复制普通布局，包括偏心双孔和明确零孔，之后相互独立", () => {
  const raw = { ...CUSTOM_LAYOUT_DEFAULTS, slots, bottomHollowing: undefined };
  const restored = readDraftParamArtifact({ version: 1, mode: "custom", params: raw }, "custom");
  const pattern = {
    diameter: 4, depth: 1.5, holes: [
      { id: "a", offsetX: -7, offsetY: 0 },
      { id: "b", offsetX: 7, offsetY: 0, diameter: 5, depth: 2 },
    ],
  };
  const ordinary = {
    schemaVersion: 1 as const, defaultPattern: pattern,
    overridesByTargetId: { "1": { ...pattern, holes: [] } },
  };
  const params = { ...restored, baseHoleStructure: "magnet-post-hole" as const, magnetPostHoles: ordinary };
  const before = buildCurrentParamArtifact({ mode: "custom", params });
  const enabled = setBottomHollowingEnabled(readDraftParamArtifact(before, "custom"), true, idFactory);
  expect(enabled.bottomHollowing?.magnetPostHoles).toEqual(ordinary);
  expect(enabled.bottomHollowing?.magnetPostHoles).not.toBe(enabled.magnetPostHoles);
  expect(enabled.bottomHollowing?.magnetsBySlotId).toEqual({});
  const changed = { ...enabled, magnetPostHoles: migrateLegacyMagnetPostHoles(params) };
  const closed = setBottomHollowingEnabled(changed, false, idFactory);
  const reloaded = readDraftParamArtifact(buildCurrentParamArtifact({ mode: "custom", params: closed }), "custom");
  const again = setBottomHollowingEnabled(reloaded, true, idFactory);
  const plan = planCustomTrayConstruction(again, { status: "inactive" });
  expect(plan.bottomHollowing.blocked).toBe(false);
  expect(plan.baseHoles.instructions).toMatchObject([
    { slotId: "0", diameter: 4, depth: 1.5, x: -37 },
    { slotId: "0", diameter: 5, depth: 2, x: -23 },
  ]);
  expect(again.magnetPostHoles).toEqual(changed.magnetPostHoles);
  expect(before.params.bottomHollowing?.magnetPostHoles).toBeUndefined();
  expect(readDraftParamArtifact(buildCurrentParamArtifact({ mode: "custom", params: again }), "custom"))
    .toEqual(again);
});

it.each([true, false])("旧档实际保存过镂空时优先迁移原设计，开关为 %s", (enabled) => {
  const stored = { ...createDefaultBottomHollowingParams(), enabled, magnetDiameter: 6,
    magnetsBySlotId: { "0": [] } };
  const params = { ...CUSTOM_LAYOUT_DEFAULTS, slots, baseHoleStructure: "magnet-post-hole", bottomHollowing: stored };
  const read = () => readDraftParamArtifact({ version: 1, mode: "custom", params }, "custom");
  const original = read();
  if (enabled) expect(original.bottomHollowing?.magnetsBySlotId["1"][0].id).toBe("1:magnet-0");
  const opened = setBottomHollowingEnabled(original, true, idFactory);
  expect(opened.bottomHollowing?.magnetPostHoles).toEqual(migrateLegacyHollowingMagnetHoles(stored));
  expect(opened.magnetPostHoles?.defaultPattern.diameter).toBe(5);
  expect(planCustomTrayConstruction(opened, { status: "inactive" }).baseHoles.instructions)
    .toMatchObject([{ slotId: "1", diameter: 6 }]);
  expect(read()).toEqual(original);
  expect(params.bottomHollowing).toEqual(stored);
});

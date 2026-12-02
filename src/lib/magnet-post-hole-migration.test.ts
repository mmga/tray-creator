import { expect, it } from "vitest";
import { getMagnetPatternForTarget } from "./magnet-post-hole-layout";
import {
  getActiveMagnetHoleLayout, migrateImportedHollowingMagnetHoles,
  migrateLegacyHollowingMagnetHoles, migrateLegacyMagnetPostHoles,
} from "./magnet-post-hole-migration";
import { createDefaultBottomHollowingParams } from "./custom-config";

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

import { expect, it } from "vitest";
import type { MagnetHoleLayout } from "@/types/magnet-post-hole";
import {
  createMagnetHoleKey, editMagnetHoleLayout, getMagnetPatternForTarget,
  resolveMagnetPatternHoles, validateMagnetHoleLayout,
} from "./magnet-post-hole-layout";

const hole = { id: "h", offsetX: 0, offsetY: 0, diameter: 1, depth: 3 };
const pattern = { diameter: 5, depth: 2, holes: [hole] };
const layout: MagnetHoleLayout = { schemaVersion: 1, defaultPattern: pattern, overridesByTargetId: {} };

it("允许独立孔尺寸与显式零孔，并验证特殊目标键", () => {
  expect(validateMagnetHoleLayout({
    ...layout,
    overridesByTargetId: { ["__proto__"]: { ...pattern, holes: [] } },
  })).toBeUndefined();
  expect(validateMagnetHoleLayout({
    ...layout,
    overridesByTargetId: { ["__proto__"]: { ...pattern, holes: [hole, hole] } },
  })).toEqual({ code: "duplicate-hole-id", targetId: "__proto__", holeIndex: 1 });
});

it.each([{ offsetX: Infinity }, { diameter: 15.1 }, { depth: 0.4 }, { id: "" }])(
  "报告坏孔的索引 %j",
  (overrides) => {
    expect(validateMagnetHoleLayout({
      ...layout,
      defaultPattern: { ...pattern, holes: [{ ...hole, ...overrides }] },
    })).toMatchObject({ code: "invalid-hole", holeIndex: 0 });
  },
);

it("区分分隔符出现在拥有者、目标或孔 ID 中的情况", () => {
  expect(createMagnetHoleKey("a:b", "c", "d")).not.toBe(createMagnetHoleKey("a", "b:c", "d"));
});

it("设定新增目标默认样式时保留未选中目标，且清空有别于恢复默认", () => {
  const ids = ["a", "__proto__"];
  const replacement = { diameter: 4, depth: 1.5, holes: [{ id: "r", offsetX: 2, offsetY: 0 }] };
  const updated = editMagnetHoleLayout(layout, ids, ["a"], {
    kind: "replace", pattern: replacement, updateDefault: true,
  });
  expect(getMagnetPatternForTarget(updated, "a")).toEqual(replacement);
  expect(getMagnetPatternForTarget(updated, "new-target")).toEqual(replacement);
  expect(getMagnetPatternForTarget(updated, "__proto__")).toEqual(pattern);
  const cleared = editMagnetHoleLayout(updated, ids, ["__proto__"], { kind: "clear" });
  expect(getMagnetPatternForTarget(cleared, "__proto__").holes).toEqual([]);
  const restored = editMagnetHoleLayout(cleared, ids, ["__proto__"], { kind: "restore" });
  expect(getMagnetPatternForTarget(restored, "__proto__")).toEqual(replacement);
});

it("追加保留原孔标识与规格，新孔继承自身样式的规格", () => {
  const updated = editMagnetHoleLayout(layout, ["a"], ["a"], {
    kind: "append", pattern: { diameter: 7, depth: 1, holes: [{ id: "h", offsetX: 8, offsetY: 0 }] },
  });
  const holes = resolveMagnetPatternHoles(getMagnetPatternForTarget(updated, "a"));
  expect(holes).toEqual([hole, { id: "appended-1", offsetX: 8, offsetY: 0, diameter: 7, depth: 1 }]);
  expect(editMagnetHoleLayout(updated, ["a"], ["a"], {
    kind: "append", pattern: { ...pattern, holes: [] },
  })).toBe(updated);
  expect(() => editMagnetHoleLayout(layout, ["a"], ["a", "deleted"], { kind: "clear" })).toThrow("目标已不存在");
});

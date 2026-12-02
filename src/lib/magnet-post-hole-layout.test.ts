import { expect, it } from "vitest";
import { createMagnetHoleKey, validateMagnetHoleLayout } from "./magnet-post-hole-layout";

const hole = { id: "h", offsetX: 0, offsetY: 0, diameter: 1, depth: 3 };
const pattern = { diameter: 5, depth: 2, holes: [hole] };
const layout = { schemaVersion: 1, defaultPattern: pattern, overridesByTargetId: {} };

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

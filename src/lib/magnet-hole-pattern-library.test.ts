import { expect, it } from "vitest";
import { readMagnetHolePatternLibrary, writeMagnetHolePatternLibrary } from "./magnet-hole-pattern-library";

const legacyKey = "tray-creator:magnet-patterns:v1";
const currentKey = "tray-creator:magnet-patterns:v2";
const legacy = JSON.stringify([{
  id: "a", name: "旧样式", magnetDiameter: 5, magnetDepth: 2, offsets: [{ offsetX: 1.25, offsetY: -2 }],
}]);

function setup() {
  const records = new Map([[legacyKey, legacy]]);
  const storage = {
    getItem: (key: string) => records.get(key) ?? null,
    setItem: (key: string, value: string) => { records.set(key, value); },
  };
  return { storage, records };
}

it("旧样式按需迁移，保留备份且空库不会复活旧样式", () => {
  const { storage, records } = setup();
  const read = readMagnetHolePatternLibrary(storage);
  expect(read.items[0].geometry.holes).toEqual([{ id: "legacy-1", offsetX: 1.25, offsetY: -2 }]);
  expect(readMagnetHolePatternLibrary(storage)).toEqual(read);
  expect(records.has(currentKey)).toBe(false);
  writeMagnetHolePatternLibrary(storage, read, []);
  expect(readMagnetHolePatternLibrary(storage).items).toEqual([]);
  expect(records.get(legacyKey)).toBe(legacy);
});

it("储存冲突、损坏与写入失败均保留现有数据", () => {
  const { storage, records } = setup();
  const read = readMagnetHolePatternLibrary(storage);
  expect(() => writeMagnetHolePatternLibrary({
    ...storage, setItem: () => { throw new Error("配额已满"); },
  }, read, read.items)).toThrow("配额已满");
  expect(records.has(currentKey)).toBe(false);
  records.set(currentKey, "{}");
  expect(() => readMagnetHolePatternLibrary(storage)).toThrow("版本无效");
  expect(() => writeMagnetHolePatternLibrary(storage, read, [])).toThrow("已更新");
  expect(records.get(currentKey)).toBe("{}");
});

import { expect, it } from "vitest";
import { BASE_CONVERTER_DEFAULTS } from "@/lib/base-converter-config";
import { createSteppedBaseHoleConstructionPlan } from "@/lib/base-hole-planning";
import { createDefaultBottomHollowingParams, CUSTOM_LAYOUT_DEFAULTS } from "@/lib/custom-config";
import { planCustomTrayConstruction, planGridTrayConstruction } from "@/lib/flat-tray-construction";
import { DEFAULT_TRAY_PARAMS } from "@/lib/grid-config";
import { hasActiveMagnetPostHoles, magnetHoleCsv, summarizeMagnetHoles } from "@/lib/magnet-hole-summary";
import { createFreeSlotInstance } from "@/lib/slot-instance-factory";
import { STACKABLE_BOX_DEFAULTS } from "@/lib/stackable-box";
import { buildSteppedPerfFixture } from "@/lib/stepped-perf-fixtures";
import { createDefaultStorageSteppedParams, withStorageSteppedDepthPreset } from "@/lib/storage-stepped-config";
import type { MagnetHoleLayout } from "@/types/magnet-post-hole";

const mixed: MagnetHoleLayout = {
  schemaVersion: 1,
  defaultPattern: { diameter: 5, depth: 2, holes: [
    { id: "a", offsetX: -8, offsetY: 0 },
    { id: "b", offsetX: 8, offsetY: 0, diameter: 3, depth: 1.2 },
  ] },
  overridesByTargetId: {},
};

it("仅按当前目标判断桩孔，忽略休眠结构、已清空的覆盖和其他底盘的孔", () => {
  const empty = { ...mixed.defaultPattern, holes: [] };
  const grid = { ...DEFAULT_TRAY_PARAMS, rows: 1, columns: 1, magnetPostHoles: mixed };
  expect(hasActiveMagnetPostHoles(grid)).toBe(false);
  const cleared = { ...mixed, overridesByTargetId: { "grid-0-0": empty } };
  expect(hasActiveMagnetPostHoles({
    ...grid, baseHoleStructure: "magnet-post-hole", magnetPostHoles: cleared,
  })).toBe(false);
  expect(hasActiveMagnetPostHoles({
    ...grid, columns: 2, baseHoleStructure: "magnet-post-hole", magnetPostHoles: cleared,
  })).toBe(true);

  const base = { ...BASE_CONVERTER_DEFAULTS, magnetPostHolesEnabled: true,
    magnetPostHoles: { ...mixed, overridesByTargetId: { conversion: empty } } };
  expect(hasActiveMagnetPostHoles(base)).toBe(false);
  expect(hasActiveMagnetPostHoles({ ...base, generationKind: "plain" })).toBe(true);
  expect(hasActiveMagnetPostHoles({ ...base, generationKind: "plain", magnetPostHolesEnabled: false })).toBe(false);
});

it("镂空覆盖普通底板的孔位，旧档和共享布局都尊重逐槽清空", () => {
  const params = {
    ...CUSTOM_LAYOUT_DEFAULTS, slots: [createFreeSlotInstance({ id: "s", x: 100, y: 100, width: 50 })],
    baseHoleStructure: "magnet-post-hole" as const, magnetPostHoles: mixed,
  };
  const bottomHollowing = { ...createDefaultBottomHollowingParams(), enabled: true, magnetsBySlotId: { s: [] } };
  expect(hasActiveMagnetPostHoles({ ...params, bottomHollowing })).toBe(false);
  expect(hasActiveMagnetPostHoles({ ...params, bottomHollowing: { ...bottomHollowing, magnetPostHoles: mixed } })).toBe(true);
  expect(hasActiveMagnetPostHoles({ ...params, bottomHollowing: { ...bottomHollowing, magnetPostHoles: {
    ...mixed, overridesByTargetId: { s: { ...mixed.defaultPattern, holes: [] } },
  } } })).toBe(false);
});

it("统计托盘槽位时包含清空的槽，孔数不同时不显示每槽平均值", () => {
  const count = (lengths: number[]) => {
    const overridesByTargetId = Object.fromEntries(lengths.map((count, i) => [
      `grid-0-${i}`, { ...mixed.defaultPattern, holes: mixed.defaultPattern.holes.slice(0, count) },
    ]));
    const { baseHoles } = planGridTrayConstruction({
      ...DEFAULT_TRAY_PARAMS, rows: 1, columns: lengths.length, baseHoleStructure: "magnet-post-hole",
      magnetPostHoles: { ...mixed, overridesByTargetId },
    });
    return summarizeMagnetHoles({ mode: "grid", slotCount: lengths.length, plan: baseHoles });
  };
  const uniform = count([2, 2, 2]);
  expect(uniform).toMatchObject({ slotCount: 3, holesPerSlot: 2 });
  expect(uniform.rows.map(row => row.count)).toEqual([3, 3]);
  for (const counts of [[0, 2], [1, 2]]) {
    const result = count(counts);
    expect(result.slotCount).toBe(2);
    expect(result.holesPerSlot).toBeUndefined();
  }
});

it("带盖网格只统计一次磁片，区分标称规格与开孔尺寸", () => {
  const { baseHoles } = planGridTrayConstruction({
    ...DEFAULT_TRAY_PARAMS, rows: 2, columns: 2,
    stackableBox: { ...STACKABLE_BOX_DEFAULTS, enabled: true },
  });
  expect(summarizeMagnetHoles({ mode: "grid", plan: baseHoles, slotCount: 4 }).rows).toEqual([
    { label: "磁片 25 mm", diameter: 25.2, depth: 1.2, count: 4, perStep: [],
      cavities: [{ bottom: 1.2, top: 2.4, count: 4 }] },
  ]);
  expect(() => summarizeMagnetHoles({ mode: "grid", slotCount: 4, plan: { ...baseHoles, blocked: true } }))
    .toThrow("底板孔位不适配");
});

it("分件阶梯按整套槽位统计，关闭结构后不计休眠孔", () => {
  const params = { ...buildSteppedPerfFixture(20), enableSplitAssembly: true };
  const plan = createSteppedBaseHoleConstructionPlan({ ...params, baseHoleStructure: "magnet-post-hole" });
  expect(summarizeMagnetHoles({ mode: "stepped", plan, slotCount: params.slots.length }).rows).toMatchObject([
    { label: "磁铁桩孔", diameter: 5, depth: 2, count: 20 },
  ]);
  expect(summarizeMagnetHoles({ mode: "stepped", slotCount: params.slots.length, plan: createSteppedBaseHoleConstructionPlan(params) }).rows)
    .toEqual([]);
});

it.each([true, false])("镂空只计生效的孔，使用共享孔位图案为 %s", shared => {
  const { baseHoles, bottomHollowing } = planCustomTrayConstruction({
    ...CUSTOM_LAYOUT_DEFAULTS,
    slots: [createFreeSlotInstance({ id: "s", x: 100, y: 100, width: 50 })],
    baseHoleStructure: "magnetic-base-hole",
    bottomHollowing: {
      ...createDefaultBottomHollowingParams(), enabled: true,
      magnetsBySlotId: { s: [{ id: "old", offsetX: 0, offsetY: 0 }] },
      magnetPostHoles: shared ? mixed : undefined,
    },
  }, { status: "inactive" });
  expect(baseHoles.instructions).toHaveLength(shared ? 2 : 0);
  const { rows, holesPerSlot } = summarizeMagnetHoles({
    mode: "custom", slotCount: 1, plan: baseHoles, hollowing: bottomHollowing,
  });
  expect(holesPerSlot).toBe(shared ? 2 : 1);
  expect(rows).toEqual([
    ...(shared ? [{ label: "镂空磁孔", diameter: 3, depth: 1.2, count: 1, perStep: [] }] : []),
    { label: "镂空磁孔", diameter: 5, depth: 2, count: 1, perStep: [] },
  ]);
});

it.each(["240", "300-60-60-80-100"])("收纳按真实阶号汇总同规格，导出带分阶列的清单，预设 %s", preset => {
  const params = withStorageSteppedDepthPreset(createDefaultStorageSteppedParams(), preset);
  const last = params.trays.length - 1;
  for (const index of [0, last]) {
    params.trays[index].slots = [createFreeSlotInstance({ id: "a", x: 40, y: 25, width: 25 })];
    params.trays[index].baseHoleStructure = "magnetic-base-hole";
  }
  params.trays[last].holeDepth = 2;
  params.trays.reverse();
  const { rows, slotCount, holesPerSlot } = summarizeMagnetHoles({ mode: "storage-stepped", params });
  expect(slotCount).toBe(2);
  expect(holesPerSlot).toBe(1);
  const perStep = last === 2 ? [1, 0, 1] : [1, 0, 0, 1];
  expect(rows).toEqual([{
    label: "磁片 20 mm", diameter: 20.2, depth: 1, count: 2, perStep,
    cavities: [
      { step: 0, bottom: 1.4, top: 2.4, count: 1 },
      { step: last, bottom: 2.4, top: 3.4, count: 1 },
    ],
  }]);
  expect(magnetHoleCsv(rows)).toMatch(/^\uFEFF孔型或标称磁片/);
  expect(magnetHoleCsv(rows)).toContain(`第${last + 1}阶\r\n磁片 20 mm,20.2,1,2,${perStep.join(",")}`);
  params.trays[0].holeDepth = 5.5;
  expect(() => summarizeMagnetHoles({ mode: "storage-stepped", params })).toThrow("槽深");
});

it("底盘只取启用的当前目标图案，清空覆盖不回退默认图案", () => {
  const params = { ...BASE_CONVERTER_DEFAULTS, floorThickness: 3, magnetPostHolesEnabled: true,
    magnetPostHoles: { ...mixed, overridesByTargetId: {
      "plain-circle": { ...mixed.defaultPattern, holes: [] },
    } },
  };
  const read = (input: typeof BASE_CONVERTER_DEFAULTS) =>
    summarizeMagnetHoles({ mode: "base-converter", params: input }).rows;
  expect(read(params)).toMatchObject([{ diameter: 3, depth: 1.2 }, { diameter: 5, depth: 2 }]);
  expect(read({ ...params, generationKind: "plain", plainBaseShape: "circle" })).toEqual([]);
  expect(read({ ...params, magnetPostHolesEnabled: false })).toEqual([]);
});

import { describe, expect, it } from "vitest";
import { CUSTOM_LAYOUT_DEFAULTS } from "@/lib/custom-config";
import { validateCustomBox } from "@/lib/custom-layout-math";
import type { IdFactory } from "@/lib/model-ports";
import {
  addCustomSlot,
  applyCustomSlotUpdates,
  duplicateCustomSlots,
  expandCustomBoxToFit,
  insertCustomSlots,
  removeCustomSlots,
  trimCustomBaseplate,
  updateCustomLayoutParam,
  updateCustomSlotPosition,
  updateCustomSlotRotation,
} from "@/lib/custom-layout-actions";
import { setBottomHollowingEnabled } from "@/lib/custom-bottom-hollowing";
import type { CustomLayoutParams } from "@/types/custom-tray";

function createIdFactory(...ids: string[]): IdFactory {
  let index = 0;
  return {
    createId: () => ids[index++] ?? `generated-${index}`,
  };
}

describe("custom layout actions", () => {
  it("直边样式关闭盒体并保留槽位和休眠参数", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      traySizingMode: "fixed" as const,
      cornerRadius: 8,
      smoothingRadius: 22,
      stackableBox: { ...CUSTOM_LAYOUT_DEFAULTS.stackableBox!, enabled: true },
    };
    const next = updateCustomLayoutParam(params, "footprintStyle", "polygonal");
    expect(next).toMatchObject({
      footprintStyle: "polygonal", traySizingMode: "fixed",
      cornerRadius: 8, smoothingRadius: 22, stackableBox: { enabled: false },
    });
    expect(next.slots).toBe(params.slots);
    expect(updateCustomLayoutParam(next, "stackableBox", {
      ...next.stackableBox!, enabled: true,
    }).stackableBox?.enabled).toBe(false);
  });

  it("sizes a box on first enable from the existing custom slots", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      stackableBox: {
        ...CUSTOM_LAYOUT_DEFAULTS.stackableBox!,
        enabled: false,
        outerWidth: 20,
        outerDepth: 20,
      },
      slots: [
        {
          id: "slot-1",
          x: 55,
          y: 42,
          shape: "circle" as const,
          width: 24,
          height: 24,
          rotation: 0,
        },
      ],
    };
    const requested = { ...params.stackableBox, enabled: true };
    const next = updateCustomLayoutParam(params, "stackableBox", requested);
    const expected = expandCustomBoxToFit({ ...params, stackableBox: requested });

    expect(next.stackableBox).toMatchObject({
      enabled: true,
      outerWidth: expected.stackableBox?.outerWidth,
      outerDepth: expected.stackableBox?.outerDepth,
    });
    expect(next.slots[0]).toMatchObject({
      x: expected.slots[0].x,
      y: expected.slots[0].y,
    });
  });

  it("turns off the box when switching custom footprint to contoured", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      stackableBox: {
        ...CUSTOM_LAYOUT_DEFAULTS.stackableBox!,
        enabled: true,
      },
    };

    const next = updateCustomLayoutParam(params, "footprintStyle", "contoured");

    expect(next.footprintStyle).toBe("contoured");
    expect(next.stackableBox?.enabled).toBe(false);
  });

  it("places the first slot at the box center when the box is enabled", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      stackableBox: {
        ...CUSTOM_LAYOUT_DEFAULTS.stackableBox!,
        enabled: true,
        outerWidth: 180,
        outerDepth: 120,
      },
    };

    const next = addCustomSlot(params, createIdFactory("slot-1"), 20);

    expect(next.slots[0]).toMatchObject({ x: 90, y: 60 });
  });

  it("keeps spacing and boundary spacing in sync when required", () => {
    const base = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      spacing: 5,
      boundarySpacing: 9,
      boundarySpacingIndependent: false,
    };

    expect(updateCustomLayoutParam(base, "spacing", 8)).toMatchObject({
      spacing: 8,
      boundarySpacing: 8,
    });

    expect(
      updateCustomLayoutParam(
        { ...base, boundarySpacingIndependent: true, boundarySpacing: 12 },
        "boundarySpacingIndependent",
        false,
      ),
    ).toMatchObject({
      boundarySpacingIndependent: false,
      boundarySpacing: 5,
    });
  });

  it("adds, removes, and updates custom slots", () => {
    const empty = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      trayWidth: 200,
      trayDepth: 160,
    };
    const withFirst = addCustomSlot(empty, createIdFactory("slot-1"), 25);
    const withSecond = addCustomSlot(withFirst, createIdFactory("slot-2"), 25);

    expect(withFirst.slots[0]).toMatchObject({
      id: "slot-1",
      x: 100,
      y: 80,
      shape: "circle",
      slotDefinitionId: "circle-25",
      slotWidth: 25.6,
      slotHeight: 25.6,
    });
    expect(withSecond.slots[1].x).toBeCloseTo(130.6, 5);

    const moved = updateCustomSlotPosition(withSecond, "slot-1", 20, 30);
    const rotated = updateCustomSlotRotation(moved, "slot-2", 45);
    const applied = applyCustomSlotUpdates(rotated, [
      { id: "slot-1", x: 40, y: 50, rotation: 90 },
    ]);
    const removed = removeCustomSlots(applied, ["slot-2"]);

    expect(applied.slots[0]).toMatchObject({ x: 40, y: 50, rotation: 90 });
    expect(removed.slots.map((slot) => slot.id)).toEqual(["slot-1"]);
  });

  it("keeps a manually entered circle diameter exact", () => {
    const params = addCustomSlot(
      CUSTOM_LAYOUT_DEFAULTS,
      createIdFactory("custom-circle"),
      13.5,
      undefined,
      undefined,
      { applyTolerance: false },
    );

    expect(params.slots[0]).toMatchObject({
      width: 13.5,
      height: 13.5,
      slotWidth: 13.5,
      slotHeight: 13.5,
    });
    expect(params.slots[0].slotDefinitionId).toBeUndefined();
    const next = addCustomSlot(params, createIdFactory("manual-next"), 25, undefined, undefined, { applyTolerance: false });
    expect(next.slots[1].x - next.slots[0].x).toBeCloseTo((13.5 + 25) / 2 + params.spacing, 8);
  });

  it("stores ellipse preset geometry on the slot instance", () => {
    const empty = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      trayWidth: 200,
      trayDepth: 160,
    };

    const withEllipse = addCustomSlot(
      empty,
      createIdFactory("ellipse-1"),
      60,
      35.5,
      {
        outerOffset: 0.2,
        profileExponent: 2.05,
      },
    );

    expect(withEllipse.slots[0]).toMatchObject({
      id: "ellipse-1",
      shape: "ellipse",
      width: 60,
      height: 35.5,
      slotDefinitionId: "ellipse-60x35.5",
      outerOffset: 0.2,
      profileExponent: 2.05,
    });
  });

  it("inserts and duplicates slots with generated ids", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      slots: [
        {
          id: "slot-1",
          x: 20,
          y: 30,
          shape: "ellipse" as const,
          width: 30,
          height: 20,
          rotation: 0,
          outerOffset: 0.45,
          profileExponent: 3.2,
        },
      ],
    };

    const inserted = insertCustomSlots(
      params,
      createIdFactory("slot-2", "slot-3"),
      [
        {
          x: 60,
          y: 70,
          shape: "ellipse",
          width: 30,
          height: 20,
          rotation: 15,
          outerOffset: 0.6,
          profileExponent: 3.4,
        },
        {
          x: 90,
          y: 100,
          shape: "circle",
          width: 32,
          height: 32,
          rotation: 0,
        },
      ],
    );

    expect(inserted.slots.slice(1)).toEqual([
      {
        id: "slot-2",
        x: 60,
        y: 70,
        shape: "ellipse",
        width: 30,
        height: 20,
        rotation: 15,
        outerOffset: 0.6,
        profileExponent: 3.4,
      },
      {
        id: "slot-3",
        x: 90,
        y: 100,
        shape: "circle",
        width: 32,
        height: 32,
        rotation: 0,
      },
    ]);

    const duplicated = duplicateCustomSlots(
      inserted,
      createIdFactory("copy-1"),
      ["slot-1"],
    );

    expect(duplicated.newIds).toEqual(["copy-1"]);
    expect(duplicated.params.slots.at(-1)).toMatchObject({
      id: "copy-1",
      x: 30,
      y: 20,
      outerOffset: 0.45,
      profileExponent: 3.2,
    });
  });

  it("trims the baseplate and recenters slots", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      trayWidth: 200,
      trayDepth: 160,
      slots: [
        {
          id: "slot-1",
          x: 30,
          y: 40,
          shape: "circle" as const,
          width: 25,
          height: 25,
          rotation: 0,
        },
      ],
    };

    expect(
      trimCustomBaseplate(params, {
        width: 120,
        depth: 90,
        minX: 20,
        maxX: 80,
        minY: 10,
        maxY: 60,
      }),
    ).toMatchObject({
      trayWidth: 120,
      trayDepth: 90,
      slots: [{ id: "slot-1", x: 40, y: 50 }],
    });
  });

  it("expands the box to fit slots and recenters the group", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      footprintStyle: "rectangular" as const,
      stackableBox: {
        ...CUSTOM_LAYOUT_DEFAULTS.stackableBox!,
        enabled: true,
        outerWidth: 100,
        outerDepth: 80,
        minimumWallClearance: 2,
      },
      slots: [
        {
          id: "slot-1",
          x: 40,
          y: 30,
          shape: "circle" as const,
          width: 20,
          height: 20,
          rotation: 0,
        },
      ],
    };
    const expanded = expandCustomBoxToFit(params);

    expect(expanded.stackableBox?.enabled).toBe(true);
    // 槽位最终直径 20.4（含公差）+ 2×8mm 内缩 = 36.4mm，向上取 0.1mm。
    expect(expanded.stackableBox?.outerWidth).toBeCloseTo(36.4, 5);
    expect(expanded.stackableBox?.outerDepth).toBeCloseTo(36.4, 5);
    // 整组居中：原槽位中心 (40, 30) 平移到新盒中心 (18.2, 18.2)。
    expect(expanded.slots[0]).toMatchObject({ x: 18.2, y: 18.2 });
  });

  it.each([[20, 36.4], [10, 30]])("离原点较远的 %s mm 圆槽按最终盒体居中且不误报越界", (width, outerWidth) => {
    const expanded = expandCustomBoxToFit({
      ...CUSTOM_LAYOUT_DEFAULTS,
      stackableBox: { ...CUSTOM_LAYOUT_DEFAULTS.stackableBox!, enabled: true },
      slots: [{ id: "a", x: 130.001, y: 130.001, shape: "circle", width, height: width, rotation: 0 }],
    });
    expect(expanded.stackableBox?.outerWidth).toBe(outerWidth);
    expect(expanded.slots[0].x).toBeCloseTo(outerWidth / 2, 8);
    expect(validateCustomBox(expanded).valid).toBe(true);
  });

  it("leaves an empty custom box unchanged", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      stackableBox: {
        ...CUSTOM_LAYOUT_DEFAULTS.stackableBox!,
        enabled: true,
        outerWidth: 100,
        outerDepth: 80,
      },
      slots: [],
    };
    expect(expandCustomBoxToFit(params)).toEqual(params);
  });
});

describe("底部镂空与槽位生命周期", () => {
  const idFactory = { createId: (() => { let n = 0; return () => `id-${++n}`; })() };
  const enabledParams = {
    ...CUSTOM_LAYOUT_DEFAULTS,
    trayWidth: 200,
    trayDepth: 200,
    bottomHollowing: {
      enabled: true,
      rimWidth: 2,
      ribWidth: 2,
      magnetWallThickness: 1,
      magnetDiameter: 5,
      magnetDepth: 2,
      magnetsBySlotId: {},
    },
  } as CustomLayoutParams;

  function withSlot(params: CustomLayoutParams) {
    return addCustomSlot(params, idFactory, 60);
  }

  it("开启时新增槽位同一事务初始化居中磁铁槽", () => {
    const withNewSlot = withSlot(enabledParams);
    const slotId = withNewSlot.slots[0].id;
    expect(withNewSlot.bottomHollowing?.magnetsBySlotId[slotId]).toHaveLength(1);
    expect(withNewSlot.bottomHollowing?.magnetsBySlotId[slotId][0]).toMatchObject({
      offsetX: 0,
      offsetY: 0,
    });
  });

  it("关闭时新增槽位不生成休眠孔位，重新开启再初始化", () => {
    const disabled = {
      ...enabledParams,
      bottomHollowing: { ...enabledParams.bottomHollowing!, enabled: false },
    };
    const withNewSlot = withSlot(disabled);
    const slotId = withNewSlot.slots[0].id;
    expect(withNewSlot.bottomHollowing?.magnetsBySlotId[slotId]).toBeUndefined();
    const enabled = setBottomHollowingEnabled(withNewSlot, true, idFactory);
    expect(enabled.bottomHollowing?.magnetsBySlotId[slotId]).toHaveLength(1);
  });

  it("复制槽位深复制编排并分配新磁铁 ID，零孔配置照常复制", () => {
    const params = withSlot(enabledParams);
    const sourceId = params.slots[0].id;
    const sourceMagnetId = params.bottomHollowing!.magnetsBySlotId[sourceId][0].id;
    const { params: copied, newIds } = duplicateCustomSlots(params, idFactory, [sourceId]);
    const targetId = newIds[0];
    const copiedMagnets = copied.bottomHollowing!.magnetsBySlotId[targetId];
    expect(copiedMagnets).toHaveLength(1);
    expect(copiedMagnets[0].id).not.toBe(sourceMagnetId);
    expect(copied.bottomHollowing!.magnetsBySlotId[sourceId]).toHaveLength(1);

    const zero = {
      ...params,
      bottomHollowing: {
        ...params.bottomHollowing!,
        magnetsBySlotId: { [sourceId]: [] },
      },
    };
    const zeroCopy = duplicateCustomSlots(zero, idFactory, [sourceId]);
    expect(zeroCopy.params.bottomHollowing!.magnetsBySlotId[zeroCopy.newIds[0]]).toEqual([]);
  });

  it("批量删除只清理选中槽位的普通和镂空编排，保留显式零孔和原快照", () => {
    const params = withSlot(withSlot(withSlot(enabledParams)));
    const [a, b, c] = params.slots.map(slot => slot.id);
    const pattern = { diameter: 4, depth: 1.5, holes: [] };
    const layout = {
      schemaVersion: 1 as const,
      defaultPattern: pattern,
      overridesByTargetId: { [a]: pattern, [b]: pattern, [c]: pattern },
    };
    params.magnetPostHoles = layout;
    params.bottomHollowing!.magnetPostHoles = layout;
    params.bottomHollowing!.magnetsBySlotId[b] = [];
    const original = structuredClone(params);

    const next = removeCustomSlots(params, [c, a, a]);
    expect(next.slots).toEqual([params.slots[1]]);
    expect(next.bottomHollowing!.magnetsBySlotId).toEqual({ [b]: [] });
    expect(next.bottomHollowing!.magnetPostHoles!.overridesByTargetId).toEqual({ [b]: pattern });
    expect(next.magnetPostHoles!.overridesByTargetId).toEqual({ [b]: pattern });
    expect(params).toEqual(original);
    expect(removeCustomSlots(params, [])).toBe(params);
  });

  it("删除槽位清理关联磁铁数据", () => {
    const params = withSlot(enabledParams);
    const slotId = params.slots[0].id;
    const removed = removeCustomSlots(params, [slotId]);
    expect(removed.bottomHollowing!.magnetsBySlotId[slotId]).toBeUndefined();
  });

  it("镜像复制按世界坐标变换孔位并分配新 ID", () => {
    const params = withSlot({ ...enabledParams, slots: [] });
    const sourceId = params.slots[0].id;
    const withOffset = {
      ...params,
      slots: [{ ...params.slots[0], x: 40, y: 100 }],
      bottomHollowing: {
        ...params.bottomHollowing!,
        magnetsBySlotId: { [sourceId]: [{ id: "m1", offsetX: 6, offsetY: 0 }] },
      },
    };
    const inserted = insertCustomSlots(withOffset, idFactory, [{
      x: 160, y: 100, shape: "circle", width: 60, height: 60, rotation: 180,
      slotWidth: 60, slotHeight: 60, sourceSlotId: sourceId,
      mirror: { mode: "mirror-x", axisValue: 100 },
    }]);
    const target = inserted.slots[inserted.slots.length - 1];
    const magnets = inserted.bottomHollowing!.magnetsBySlotId[target.id];
    expect(magnets).toHaveLength(1);
    expect(magnets[0].id).not.toBe("m1");
    // 目标槽位旋转 180°，镜像世界孔位 154 反算回槽位局部偏移为 +6
    expect(magnets[0].offsetX).toBeCloseTo(6, 6);
    expect(magnets[0].offsetY).toBeCloseTo(0, 6);
  });

  it("原地镜像重算局部偏移而不是整体搬运", () => {
    const params = withSlot(enabledParams);
    const slotId = params.slots[0].id;
    const withOffset = {
      ...params,
      slots: [{ ...params.slots[0], x: 40, y: 100, rotation: 0 }],
      bottomHollowing: {
        ...params.bottomHollowing!,
        magnetsBySlotId: { [slotId]: [{ id: "m1", offsetX: 6, offsetY: 2 }] },
      },
    };
    const updated = applyCustomSlotUpdates(withOffset, [{
      id: slotId, x: 160, y: 100, rotation: 180,
      mirror: { mode: "mirror-x", axisValue: 100 },
    }]);
    const magnet = updated.bottomHollowing!.magnetsBySlotId[slotId][0];
    expect(magnet.id).toBe("m1");
    // 世界孔位镜像后应落在 x=160-6=154
    expect(updated.slots[0].x + magnet.offsetX * Math.cos(Math.PI)
      - magnet.offsetY * Math.sin(Math.PI)).toBeCloseTo(154, 6);
  });

  it("对齐与整体平移保留局部偏移", () => {
    const params = withSlot(enabledParams);
    const slotId = params.slots[0].id;
    const withOffset = {
      ...params,
      bottomHollowing: {
        ...params.bottomHollowing!,
        magnetsBySlotId: { [slotId]: [{ id: "m1", offsetX: 7, offsetY: -2 }] },
      },
    };
    const moved = applyCustomSlotUpdates(withOffset, [{ id: slotId, x: 30, y: 70 }]);
    expect(moved.bottomHollowing!.magnetsBySlotId[slotId][0]).toMatchObject({
      id: "m1",
      offsetX: 7,
      offsetY: -2,
    });
  });
});

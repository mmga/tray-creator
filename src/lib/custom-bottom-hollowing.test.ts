import { describe, expect, it } from "vitest";
import { CUSTOM_LAYOUT_DEFAULTS, createDefaultBottomHollowingParams } from "@/lib/custom-config";
import { createCircleSlotSnapshot } from "@/lib/slot-definitions";
import {
  addBottomHollowingMagnet,
  applyMirroredMagnetOffsets,
  convexSignedDistance,
  copyBottomHollowingSlotMagnets,
  getBottomHollowingConfig,
  insetConvexPolygon,
  initializeBottomHollowingSlots,
  isBottomHollowingEnabled,
  localPointToModel,
  mirrorMagnetPlacements,
  modelPointToLocal,
  planCustomBottomHollowing,
  polygonSignedArea,
  removeBottomHollowingMagnet,
  pruneBottomHollowingSlots,
  resolveSlotMagnetPlacements,
  setBottomHollowingEnabled,
  updateBottomHollowingMagnetOffset,
} from "@/lib/custom-bottom-hollowing";
import type { CustomLayoutParams, FreeSlot } from "@/types/custom-tray";

let nextId = 0;
const idFactory = { createId: () => `test-${++nextId}` };

function circleSlot(id: string, x: number, y: number, diameter = 25, rotation = 0): FreeSlot {
  return {
    id,
    x,
    y,
    width: diameter,
    height: diameter,
    rotation,
    shape: "circle",
    ...createCircleSlotSnapshot(diameter),
  };
}

function ellipseSlot(
  id: string,
  x: number,
  y: number,
  rotation = 0,
  width = 75,
  height = 43.2,
): FreeSlot {
  return {
    id,
    x,
    y,
    width,
    height,
    rotation,
    shape: "ellipse",
    outerOffset: 0.6,
    profileExponent: 2.08,
  };
}

function hollowingParams(
  slots: FreeSlot[],
  config: Partial<ReturnType<typeof createDefaultBottomHollowingParams>> = {},
): CustomLayoutParams {
  const params: CustomLayoutParams = {
    ...CUSTOM_LAYOUT_DEFAULTS,
    trayWidth: 200,
    trayDepth: 200,
    slots,
    bottomHollowing: {
      ...createDefaultBottomHollowingParams(),
      enabled: true,
      ...config,
    },
  } as CustomLayoutParams;
  return "magnetsBySlotId" in config
    ? params
    : initializeBottomHollowingSlots(params, idFactory);
}

function plan(params: CustomLayoutParams) {
  return planCustomBottomHollowing({ params, centerX: 100, centerY: 100 });
}

describe("底部镂空参数语义", () => {
  it.each([[3, false], [2.999, true]])("磁铁孔深 2 mm，底板 %s mm 时的底壁违规为 %s", (baseThickness, blocked) => {
    const params = hollowingParams([circleSlot("a", 100, 100)], { magnetDepth: 2 });
    expect(plan({ ...params, baseThickness }).violations.some(({ code }) => code === "bottom-wall")).toBe(blocked);
  });

  it("缺键表示未初始化，空数组表示用户明确不要磁铁槽", () => {
    const config = createDefaultBottomHollowingParams();
    expect(resolveSlotMagnetPlacements(config, "slot-a")).toEqual([
      { id: "pending-center:slot-a", offsetX: 0, offsetY: 0 },
    ]);
    expect(resolveSlotMagnetPlacements(
      { ...config, magnetsBySlotId: { "slot-a": [] } },
      "slot-a",
    )).toEqual([]);
  });

  it("旧参数缺失 entire 配置时按默认关闭处理", () => {
    const legacy = { ...CUSTOM_LAYOUT_DEFAULTS } as Record<string, unknown>;
    delete legacy.bottomHollowing;
    expect(isBottomHollowingEnabled(legacy)).toBe(false);
    expect(planCustomBottomHollowing({
      params: legacy as unknown as CustomLayoutParams,
      centerX: 0,
      centerY: 0,
    }).enabled).toBe(false);
  });

  it("首次开启只初始化缺少键的槽位，空数组不被补回", () => {
    const params = hollowingParams([circleSlot("a", 100, 100), circleSlot("b", 150, 100)], {
      enabled: false,
      magnetsBySlotId: { a: [] },
    });
    const enabled = setBottomHollowingEnabled(params, true, idFactory);
    expect(enabled.bottomHollowing?.magnetsBySlotId.a).toEqual([]);
    expect(enabled.bottomHollowing?.magnetsBySlotId.b).toHaveLength(1);

    const again = setBottomHollowingEnabled(enabled, true, idFactory);
    expect(again.bottomHollowing).toEqual(enabled.bottomHollowing);
  });

  it("删除槽位清理关联编排，关闭功能保留编排", () => {
    const params = initializeBottomHollowingSlots(
      hollowingParams([circleSlot("a", 100, 100)], { enabled: false }),
      idFactory,
    );
    const removed = pruneBottomHollowingSlots({ ...params, slots: [] });
    expect(getBottomHollowingConfig(removed).magnetsBySlotId.a).toBeUndefined();

    const disabled = setBottomHollowingEnabled(params, false, idFactory);
    expect(disabled.bottomHollowing?.magnetsBySlotId.a).toHaveLength(1);
    expect(disabled.bottomHollowing?.enabled).toBe(false);
  });

  it("空槽位增加磁铁槽放中心", () => {
    const params = hollowingParams([circleSlot("a", 100, 100, 60)], {
      magnetsBySlotId: { a: [] },
    });
    const added = addBottomHollowingMagnet(params, "a", idFactory);
    expect(added.magnetId).toBeDefined();
    expect(added.params.bottomHollowing!.magnetsBySlotId.a).toEqual([
      { id: added.magnetId, offsetX: 0, offsetY: 0 },
    ]);
  });

  it("已有孔时沿局部轴按最小隔墙步进搜索，不叠放同心孔", () => {
    const params = hollowingParams([circleSlot("a", 100, 100, 60)], {
      magnetsBySlotId: { a: [{ id: "existing", offsetX: 0, offsetY: 0 }] },
    });
    const added = addBottomHollowingMagnet(params, "a", idFactory);
    expect(added.magnetId).toBeDefined();
    const placements = added.params.bottomHollowing!.magnetsBySlotId.a;
    expect(placements).toHaveLength(2);
    const distance = Math.hypot(placements[1].offsetX, placements[1].offsetY);
    expect(distance).toBeGreaterThanOrEqual(
      getBottomHollowingConfig(added.params).magnetDiameter +
        getBottomHollowingConfig(added.params).magnetWallThickness - 1e-6,
    );
    expect(distance).toBeLessThan(12);
  });

  it("小槽位没有可用位置时返回原因且不叠放同心孔", () => {
    const params = hollowingParams([circleSlot("a", 100, 100, 9)], {
      magnetsBySlotId: { a: [{ id: "existing", offsetX: 0, offsetY: 0 }] },
      magnetDiameter: 5,
      magnetWallThickness: 1,
      rimWidth: 0.5,
    });
    const added = addBottomHollowingMagnet(params, "a", idFactory);
    expect(added.magnetId).toBeUndefined();
    expect(added.reason).toContain("没有满足");
    expect(added.params).toBe(params);
  });

  it("删除磁铁槽只删除当前磁铁，删除最后一个后保留零孔配置", () => {
    const params = hollowingParams([circleSlot("a", 100, 100)]);
    const magnetId = params.bottomHollowing!.magnetsBySlotId.a[0].id;
    const removed = removeBottomHollowingMagnet(params, "a", magnetId);
    expect(removed.bottomHollowing!.magnetsBySlotId.a).toEqual([]);
    expect(removed.bottomHollowing!.magnetsBySlotId.a).toBeDefined();
  });

  it("偏移修改保留毫米值并写入局部坐标", () => {
    const params = hollowingParams([circleSlot("a", 100, 100)]);
    const magnetId = params.bottomHollowing!.magnetsBySlotId.a[0].id;
    const moved = updateBottomHollowingMagnetOffset(params, "a", magnetId, 4.5, -2);
    expect(moved.bottomHollowing!.magnetsBySlotId.a[0]).toMatchObject({
      id: magnetId,
      offsetX: 4.5,
      offsetY: -2,
    });
    expect(updateBottomHollowingMagnetOffset(moved, "a", magnetId, 4.5, -2)).toBe(moved);
  });

  it("复制槽位深复制编排并分配新 ID，显式空数组也复制", () => {
    const params = hollowingParams([circleSlot("a", 100, 100), circleSlot("b", 150, 100)], {
      magnetsBySlotId: { a: [] },
    });
    const copied = copyBottomHollowingSlotMagnets(params, "a", "b", idFactory);
    expect(copied.bottomHollowing!.magnetsBySlotId.b).toEqual([]);

    const withMagnets = initializeBottomHollowingSlots(
      hollowingParams([circleSlot("a", 100, 100), circleSlot("b", 150, 100)]),
      idFactory,
    );
    const source = withMagnets.bottomHollowing!.magnetsBySlotId.a;
    const copy = copyBottomHollowingSlotMagnets(withMagnets, "a", "b", idFactory);
    expect(copy.bottomHollowing!.magnetsBySlotId.b).toHaveLength(source.length);
    expect(copy.bottomHollowing!.magnetsBySlotId.b[0].id).not.toBe(source[0].id);
    expect(copy.bottomHollowing!.magnetsBySlotId.a).not.toBe(source);
  });
});

describe("底部镂空单槽几何", () => {
  it("圆槽中心单孔生成承托圈、四向筋、磁铁座与盲孔", () => {
    const layout = plan(hollowingParams([circleSlot("a", 100, 100)]));
    expect(layout.enabled).toBe(true);
    expect(layout.blocked).toBe(false);
    const slot = layout.slots[0];
    // 承托圈宽度：等距内缩 2mm
    const rimDistance = convexSignedDistance({ x: 0, y: 0 }, slot.outline) -
      convexSignedDistance({ x: 0, y: 0 }, slot.inset!);
    expect(rimDistance).toBeCloseTo(2, 6);
    expect(slot.seats).toHaveLength(1);
    expect(slot.seats[0].radius).toBeCloseTo(5 / 2 + 1, 6);
    // 两条筋矩形被槽轮廓裁切，各自都退化为一整片
    expect(slot.ribs).toHaveLength(2);
    expect(layout.holes).toHaveLength(1);
    expect(layout.holes[0]).toMatchObject({
      slotId: "a",
      magnetId: slot.seats[0].magnetId,
      x: 0,
      y: 0,
      radius: 2.5,
      bottom: 1,
      top: 3,
    });
    expect(layout.hasOpenableArea).toBe(true);
  });

  it("椭圆槽等距内缩不按长短轴各减两倍宽度", () => {
    const layout = plan(hollowingParams([ellipseSlot("e", 100, 100)]));
    const slot = layout.slots[0];
    // 长轴方向内缩量 = 2mm，短轴方向同为 2mm
    const insetHalfWidth = Math.max(...slot.inset!.map((point) => point.x));
    const insetHalfHeight = Math.max(...slot.inset!.map((point) => point.y));
    const outlineHalfWidth = Math.max(...slot.outline.map((point) => point.x));
    const outlineHalfHeight = Math.max(...slot.outline.map((point) => point.y));
    expect(outlineHalfWidth - insetHalfWidth).toBeCloseTo(2, 1);
    expect(outlineHalfHeight - insetHalfHeight).toBeCloseTo(2, 1);
  });

  it("旋转槽位的局部与世界坐标可往返", () => {
    const layout = plan(hollowingParams([ellipseSlot("e", 100, 100, 30)]));
    const slot = layout.slots[0];
    const local = { x: 7.5, y: -3 };
    const roundTrip = modelPointToLocal(slot, localPointToModel(slot, local));
    expect(roundTrip.x).toBeCloseTo(local.x, 9);
    expect(roundTrip.y).toBeCloseTo(local.y, 9);
    const world = localPointToModel(slot, local);
    expect(world.x).toBeCloseTo(7.5 * Math.cos(Math.PI / 6) + 3 * Math.sin(Math.PI / 6), 9);
    expect(world.y).toBeCloseTo(7.5 * Math.sin(Math.PI / 6) - 3 * Math.cos(Math.PI / 6), 9);
    // 模型坐标 = 用户坐标 - 托盘构造中心
    expect(slot.centerX).toBeCloseTo(0, 9);
    expect(slot.centerY).toBeCloseTo(0, 9);
  });

  it("零磁铁保留基础十字筋且不生成盲孔", () => {
    const layout = plan(hollowingParams([circleSlot("a", 100, 100)], {
      magnetsBySlotId: { a: [] },
    }));
    expect(layout.magnetCount).toBe(0);
    expect(layout.holes).toEqual([]);
    expect(layout.slots[0].seats).toEqual([]);
    expect(layout.slots[0].ribs).toHaveLength(2);
    expect(layout.blocked).toBe(false);
    expect(layout.notices.join()).toContain("基础十字筋");
  });

  it("未使用的孔深不阻止零孔结构生成", () => {
    const layout = plan(hollowingParams([circleSlot("a", 100, 100)], {
      magnetsBySlotId: { a: [] },
      magnetDepth: 3,
      enabled: true,
    }));
    // 底板 3mm、孔深 3mm 会侵占底壁，但没有实际孔位时不应阻止
    expect(layout.blocked).toBe(false);
  });

  it("内缩区域消失时按磁铁孔无法避让承托圈报错", () => {
    const layout = plan(hollowingParams([circleSlot("a", 100, 100)], {
      rimWidth: 20,
    }));
    expect(layout.blocked).toBe(true);
    expect(layout.violations.map((violation) => violation.code)).toContain("hole-intrudes-rim");
  });

  it("大圈大筋使开口为空时给出提示并保留合法结构", () => {
    const layout = plan(hollowingParams([circleSlot("a", 100, 100, 25)], {
      rimWidth: 2,
      ribWidth: 30,
    }));
    expect(layout.blocked).toBe(false);
    expect(layout.hasOpenableArea).toBe(false);
    expect(layout.notices.join()).toContain("无可镂空区域");
  });
});

describe("底部镂空校验", () => {
  it("共享镂空布局用各孔实际规格生成磁铁座和底壁报告", () => {
    const params = hollowingParams([circleSlot("a", 100, 100, 50)], {
      magnetPostHoles: {
        schemaVersion: 1,
        defaultPattern: { diameter: 5, depth: 2, holes: [
          { id: "a", offsetX: -8, offsetY: 0 },
          { id: "b", offsetX: 8, offsetY: 0, diameter: 3, depth: 1 },
        ] },
        overridesByTargetId: {},
      },
    });
    const result = plan({ ...params, baseThickness: 3 });
    expect(result.blocked).toBe(false);
    expect(result.slots[0].seats.map(({ radius }) => radius)).toEqual([3.5, 2.5]);
    expect(result.holes.map(({ bottom, radius }) => [bottom, radius])).toEqual([[1, 2.5], [2, 1.5]]);
    expect(plan({ ...params, baseThickness: 2.5 }).violations.filter(({ code }) => code === "bottom-wall"))
      .toMatchObject([{ magnetIds: ["a"], suggestedBaseThickness: 3 }]);
  });

  it("底板厚度不足时用输入值报错并给出建议厚度", () => {
    const layout = plan({
      ...hollowingParams([circleSlot("a", 100, 100)]),
      baseThickness: 2,
    });
    expect(layout.blocked).toBe(true);
    const violation = layout.violations.find((item) => item.code === "bottom-wall");
    expect(violation).toBeDefined();
    expect(violation!.message).toContain("孔深 + 1mm");
    expect(violation!.suggestedBaseThickness).toBe(3);
    expect(layout.baseThickness).toBe(2);
  });

  it("磁铁座越界定位到具体槽位与磁铁", () => {
    const params = hollowingParams([circleSlot("a", 100, 100, 25)]);
    const magnetId = params.bottomHollowing!.magnetsBySlotId.a[0].id;
    const moved = updateBottomHollowingMagnetOffset(params, "a", magnetId, 100, 0);
    const layout = plan(moved);
    expect(layout.blocked).toBe(true);
    expect(layout.violations[0]).toMatchObject({
      code: "magnet-seat-outside-slot",
      slotIds: ["a"],
      magnetIds: [magnetId],
    });
  });

  it("磁铁孔侵入承托圈时报错而不是静默缩小孔", () => {
    const params = hollowingParams([circleSlot("a", 100, 100, 25)], { rimWidth: 10.5 });
    const magnetId = params.bottomHollowing!.magnetsBySlotId.a[0].id;
    const moved = updateBottomHollowingMagnetOffset(params, "a", magnetId, 0, 0);
    const layout = plan(moved);
    expect(layout.blocked).toBe(true);
    expect(layout.violations.some((violation) => violation.code === "hole-intrudes-rim")).toBe(true);
  });

  it("孔间壁厚不足时跨槽位检查", () => {
    const params = hollowingParams(
      [circleSlot("a", 100, 100, 25), circleSlot("b", 105, 100, 25)],
      { magnetsBySlotId: {} },
    );
    const initialized = initializeBottomHollowingSlots(params, idFactory);
    const layout = plan(initialized);
    expect(layout.blocked).toBe(true);
    expect(layout.violations.some((violation) => violation.code === "hole-spacing")).toBe(true);
  });

  it("四个方向的筋都被磁铁孔横断时报支撑不连通", () => {
    const params = hollowingParams([circleSlot("a", 100, 100, 40)], {
      magnetsBySlotId: {
        a: [
          { id: "center", offsetX: 0, offsetY: 0 },
          { id: "east", offsetX: 6, offsetY: 0 },
          { id: "west", offsetX: -6, offsetY: 0 },
          { id: "north", offsetX: 0, offsetY: 6 },
          { id: "south", offsetX: 0, offsetY: -6 },
        ],
      },
    });
    const layout = plan(params);
    const disconnected = layout.violations.filter(
      (violation) => violation.code === "support-disconnected",
    );
    expect(disconnected.length).toBeGreaterThan(0);
    expect(disconnected[0].magnetIds).toContain("center");
  });

  it("非有限结构尺寸被拒绝", () => {
    const layout = plan(hollowingParams([circleSlot("a", 100, 100)], {
      rimWidth: Number.NaN,
    }));
    expect(layout.blocked).toBe(true);
    expect(layout.violations[0].code).toBe("invalid-params");
  });
});

describe("底部镂空镜像", () => {
  it("镜像按世界坐标变换后反算局部偏移，圆槽不对称布局保持相对关系", () => {
    const source = circleSlot("a", 60, 100, 60);
    const target = { ...source, id: "b", x: 140 };
    const placements = [
      { id: "m1", offsetX: 10, offsetY: 0 },
      { id: "m2", offsetX: -3, offsetY: 6 },
    ];
    const mirrored = mirrorMagnetPlacements({
      source,
      target,
      placements,
      mode: "mirror-x",
      axisValue: 100,
      idFactory,
    });
    expect(mirrored).toHaveLength(2);
    expect(mirrored[0].offsetX).toBeCloseTo(-10, 6);
    expect(mirrored[0].offsetY).toBeCloseTo(0, 6);
    expect(mirrored[1].offsetX).toBeCloseTo(3, 6);
    expect(mirrored[1].offsetY).toBeCloseTo(6, 6);
    expect(mirrored[0].id).not.toBe(placements[0].id);
  });

  it("旋转椭圆镜像后每个磁铁的世界孔位落在镜像位置", () => {
    const source = ellipseSlot("a", 80, 100, 25);
    const target = { ...source, id: "b", x: 120, rotation: 155 };
    const placements = [
      { id: "m1", offsetX: 12, offsetY: 4 },
      { id: "m2", offsetX: -8, offsetY: -6 },
    ];
    const mirrored = mirrorMagnetPlacements({
      source,
      target,
      placements,
      mode: "mirror-x",
      axisValue: 100,
      idFactory,
    });
    const sourceLayout = plan(hollowingParams([source], { magnetsBySlotId: { a: placements } }));
    const targetLayout = plan(hollowingParams([target], { magnetsBySlotId: { b: mirrored } }));
    const sourceHoles = sourceLayout.holes.map((hole) => ({ x: hole.x, y: hole.y }));
    const targetHoles = targetLayout.holes.map((hole) => ({ x: hole.x, y: hole.y }));
    // 模型坐标以构造中心 (100,100) 为原点，镜像后模型坐标关于 0 对称
    sourceHoles.forEach((hole, index) => {
      expect(targetHoles[index].x).toBeCloseTo(-hole.x, 6);
      expect(targetHoles[index].y).toBeCloseTo(hole.y, 6);
    });
  });

  it("原地镜像保持磁铁 ID", () => {
    const params = hollowingParams([circleSlot("a", 60, 100, 60)]);
    const magnetId = params.bottomHollowing!.magnetsBySlotId.a[0].id;
    const before = params.slots[0];
    const after = { ...before, x: 140, rotation: 0 };
    const mirrored = applyMirroredMagnetOffsets(
      params,
      before,
      after,
      "mirror-x",
      100,
    );
    expect(mirrored.bottomHollowing!.magnetsBySlotId.a[0].id).toBe(magnetId);
  });
});

describe("等距内缩", () => {
  it("凸多边形等距内缩保持每条边距离", () => {
    const square = [
      { x: -10, y: -10 },
      { x: 10, y: -10 },
      { x: 10, y: 10 },
      { x: -10, y: 10 },
    ];
    const inset = insetConvexPolygon(square, 2)!;
    expect(polygonSignedArea(inset)).toBeCloseTo(16 * 16, 6);
    expect(inset.every((point) => Math.abs(point.x) === 8 || Math.abs(point.y) === 8)).toBe(true);
  });

  it("内缩量超过可用尺寸时返回空", () => {
    expect(insetConvexPolygon([
      { x: -1, y: -1 },
      { x: 1, y: -1 },
      { x: 1, y: 1 },
      { x: -1, y: 1 },
    ], 2)).toBeNull();
  });
});

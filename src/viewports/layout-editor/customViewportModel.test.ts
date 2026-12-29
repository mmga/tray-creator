import { describe, expect, it } from "vitest";
import { CUSTOM_LAYOUT_DEFAULTS } from "@/lib/custom-config";
import { createCircleSlotSnapshot } from "@/lib/slot-definitions";
import {
  constructCustomContouredFootprintOutcome,
  projectCustomContouredFootprintInput,
} from "@/lib/custom-contoured-footprint";
import type { CustomLayoutParams } from "@/types/custom-tray";
import { buildCustomLayoutEditorViewportModel } from "@/viewports/layout-editor/customViewportModel";

function readyState(params: CustomLayoutParams) {
  const outcome = constructCustomContouredFootprintOutcome(
    projectCustomContouredFootprintInput(params),
  );
  if (!outcome.ok) throw new Error(outcome.error.message);
  return { status: "ready" as const, value: outcome.value };
}

describe("custom layout editor viewport model", () => {
  it("直边模式使用同一多边形且不显示休眠的固定矩形", () => {
    const params: CustomLayoutParams = { ...CUSTOM_LAYOUT_DEFAULTS,
      footprintStyle: "polygonal", traySizingMode: "fixed",
      slots: [{ id: "a", x: 20, y: 20, shape: "circle", width: 25, height: 25, rotation: 0 }] };
    const state = readyState(params);
    const model = buildCustomLayoutEditorViewportModel(params, state);
    expect(model.trayFrame.showEffectiveBaseplate).toBe(false);
    expect(model.trayFrame.fixedUsableArea).toBeUndefined();
    expect(model.overlays.groupOutlines?.[0].points).toEqual(state.value.bodies[0].outerOutline);
    expect(model.overlays.groupOutlines?.[0].cornerMarkers).toEqual(state.value.polygonCornerMarkers);
    expect(model.overlays.groupOutlines?.[0].cornerMarkers).toHaveLength(4);
  });

  it("弧形按实际轮廓报告占地，休眠斜面不画边线也不参与超限", () => {
    const params: CustomLayoutParams = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      footprintStyle: "contoured", sideBevelWidth: 3, trayWidth: 300,
      boundarySpacingIndependent: true, boundarySpacing: 3,
      slots: [30, 272].map(x => ({
        id: String(x), x, y: 20, shape: "circle", width: 10, height: 10, slotWidth: 10, slotHeight: 10, rotation: 0,
      })),
    };
    const { trayFrame } = buildCustomLayoutEditorViewportModel(params, readyState(params));
    expect(trayFrame.outputSize).toMatchObject({ width: 258, depth: 16 });
    expect(trayFrame.sideBevelWidth).toBe(0);
    expect(params.sideBevelWidth).toBe(3);
    expect(buildCustomLayoutEditorViewportModel(params).trayFrame.outputSize).toBeUndefined();
  });

  it("keeps automatic mode on the dynamic effective-baseplate overlay", () => {
    const model = buildCustomLayoutEditorViewportModel(CUSTOM_LAYOUT_DEFAULTS);

    expect(model.trayFrame.showEffectiveBaseplate).toBe(true);
    expect(model.trayFrame.fixedUsableArea).toBeUndefined();
  });

  it("projects fixed mode as a fixed outer frame with an inset usable area", () => {
    const model = buildCustomLayoutEditorViewportModel({
      ...CUSTOM_LAYOUT_DEFAULTS,
      traySizingMode: "fixed",
      trayWidth: 100,
      trayDepth: 80,
      boundarySpacingIndependent: true,
      boundarySpacing: 5,
      cornerRadius: 12,
      sideBevelWidth: 3,
    });

    expect(model.trayFrame.showEffectiveBaseplate).toBe(false);
    expect(model.trayFrame.fixedUsableArea).toEqual({
      x: 8,
      y: 8,
      width: 84,
      depth: 64,
      cornerRadius: 4,
    });
  });

  it("projects an enabled box as the fixed outer frame and box usable area", () => {
    const model = buildCustomLayoutEditorViewportModel({
      ...CUSTOM_LAYOUT_DEFAULTS,
      traySizingMode: "auto",
      stackableBox: {
        ...CUSTOM_LAYOUT_DEFAULTS.stackableBox!,
        enabled: true,
        outerWidth: 200,
        outerDepth: 150,
      },
    });

    expect(model.trayFrame.width).toBe(200);
    expect(model.trayFrame.depth).toBe(150);
    expect(model.trayFrame.showEffectiveBaseplate).toBe(false);
    expect(model.trayFrame.fixedUsableArea).toEqual({
      x: 8,
      y: 8,
      width: 184,
      depth: 134,
      cornerRadius: 0,
    });
  });

  it("contoured footprint 用 groupOutlines 渲染贴合轮廓，关闭矩形 effective baseplate", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      footprintStyle: "contoured",
      traySizingMode: "fixed", // contoured 下 fixed sizing 应被休眠
      trayWidth: 100,
      trayDepth: 80,
      slots: [
        { id: "a", x: 20, y: 20, shape: "circle", width: 25, height: 25, rotation: 0 },
      ],
    } satisfies CustomLayoutParams;
    const model = buildCustomLayoutEditorViewportModel(
      params,
      readyState(params),
    );
    expect(model.trayFrame.showEffectiveBaseplate).toBe(false);
    expect(model.trayFrame.fixedUsableArea).toBeUndefined();
    expect(model.overlays.groupOutlines).not.toBeNull();
    expect(model.overlays.groupOutlines!.length).toBeGreaterThanOrEqual(1);
    expect(model.overlays.groupOutlines![0].cornerMarkers).toBeUndefined();
  });

  it("contoured footprint 远距多槽渲染为多个独立 outline", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      footprintStyle: "contoured",
      slots: [
        { id: "a", x: 0, y: 0, shape: "circle", width: 25, height: 25, rotation: 0 },
        { id: "b", x: 200, y: 200, shape: "circle", width: 25, height: 25, rotation: 0 },
      ],
    } satisfies CustomLayoutParams;
    const model = buildCustomLayoutEditorViewportModel(
      params,
      readyState(params),
    );
    expect(model.overlays.groupOutlines?.length).toBe(2);
  });

  it("contoured 构造失败时显示结构化错误而不要求 outline", () => {
    const model = buildCustomLayoutEditorViewportModel(
      { ...CUSTOM_LAYOUT_DEFAULTS, footprintStyle: "contoured" },
      {
        status: "failed",
        error: {
        code: "invalid-contour-parameters",
        message: "轮廓参数无效",
        },
      },
    );

    expect(model.overlays.groupOutlines).toBeNull();
    expect(model.overlays.footprintWarnings).toEqual(["轮廓参数无效"]);
  });
});

describe("底部镂空叠层", () => {
  const hollowParams: CustomLayoutParams = {
    ...CUSTOM_LAYOUT_DEFAULTS,
    traySizingMode: "fixed",
    trayWidth: 120,
    trayDepth: 120,
    cornerRadius: 0,
    slots: [{ id: "a", x: 60, y: 60, shape: "circle", width: 60, height: 60, rotation: 0,
      ...createCircleSlotSnapshot(60) }],
    bottomHollowing: {
      enabled: true,
      rimWidth: 2,
      ribWidth: 2,
      magnetWallThickness: 1,
      magnetDiameter: 5,
      magnetDepth: 2,
      magnetsBySlotId: { a: [{ id: "m1", offsetX: 4, offsetY: -3 }] },
    },
  };

  it("显示真实内缩、筋、磁铁座，并把构造中心换算回用户坐标", () => {
    const model = buildCustomLayoutEditorViewportModel(hollowParams);
    const display = model.overlays.bottomHollowing;
    expect(display?.enabled).toBe(true);
    const slot = display!.slots[0];
    expect(slot.centerX).toBeCloseTo(60, 6);
    expect(slot.centerY).toBeCloseTo(60, 6);
    expect(slot.seats[0]).toMatchObject({ magnetId: "m1", x: 4, y: -3 });
    expect(slot.inset).not.toBeNull();
    const insetHalfWidth = Math.max(...slot.inset!.map((point) => point.x));
    const outlineHalfWidth = Math.max(...slot.outline.map((point) => point.x));
    expect(outlineHalfWidth - insetHalfWidth).toBeCloseTo(2, 1);
  });

  it("关闭镂空时没有可编辑叠层", () => {
    const model = buildCustomLayoutEditorViewportModel({
      ...hollowParams,
      bottomHollowing: { ...hollowParams.bottomHollowing!, enabled: false },
    });
    expect(model.overlays.bottomHollowing).toBeNull();
  });
});

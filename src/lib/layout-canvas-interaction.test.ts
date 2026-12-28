import { describe, expect, it } from "vitest";
import {
  buildCanvasTransformUpdates,
  buildLayoutCanvasDragUpdates,
  resolveLayoutCanvasDragStart,
} from "@/lib/layout-canvas-interaction";
import type { LayoutEditorSlot } from "@/viewports/layout-editor/types";

function createSlot(id: string, x: number, y: number): LayoutEditorSlot {
  return {
    id,
    x,
    y,
    shape: "circle",
    width: 25,
    height: 25,
    rotation: 0,
  };
}

describe("layout canvas interaction", () => {
  it("resolves scoped drag origins from selection and slot lookup", () => {
    const slotById = new Map<string, LayoutEditorSlot>([
      ["slot-1", createSlot("slot-1", 10, 20)],
      ["slot-2", createSlot("slot-2", 30, 40)],
    ]);

    const dragStart = resolveLayoutCanvasDragStart({
      draggingId: "slot-1",
      selectedIds: ["slot-1", "slot-2"],
      slotById,
      slotMoveScopeResolver: () => ["slot-2", "missing"],
    });

    expect(dragStart).toEqual({
      draggingId: "slot-1",
      origins: new Map([["slot-2", { x: 30, y: 40 }]]),
    });
    expect(
      resolveLayoutCanvasDragStart({
        draggingId: "missing",
        selectedIds: ["missing"],
        slotById,
      }),
    ).toBeNull();
  });

  it("builds live drag updates from a final dragging position", () => {
    expect(
      buildLayoutCanvasDragUpdates({
        draggingId: "slot-1",
        dragOrigins: new Map([
          ["slot-1", { x: 10, y: 20 }],
          ["slot-2", { x: 30, y: 40 }],
        ]),
        finalDraggingPosition: { x: 15, y: 17 },
      }),
    ).toEqual([
      { id: "slot-1", x: 15, y: 17 },
      { id: "slot-2", x: 35, y: 37 },
    ]);
  });

});

describe("选区数值变换", () => {
  const center = { x: 50, y: 40 };
  const slots = [
    { ...createSlot("a", 30, 45), rotation: 305 },
    { ...createSlot("b", 70, 35), rotation: 20 },
  ];

  it("先绕选区中心逆时针旋转，再沿托盘轴整体移动", () => {
    expect(buildCanvasTransformUpdates(slots, center, { x: 60, y: 38.25 }, 90)).toEqual([
      { id: "a", x: 55, y: 18.25, rotation: 35 },
      { id: "b", x: 65, y: 58.25, rotation: 110 },
    ]);
    expect(slots[0].rotation).toBe(305);
  });

  it("负转角保持组内中心距，纯平移不改另一轴与角度", () => {
    const [a, b] = buildCanvasTransformUpdates(slots, center, center, -30.5);
    expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(Math.hypot(40, 10), 10);
    expect(b.rotation).toBe(349.5);
    const precise = createSlot("c", 1.23456789123, 20);
    expect(buildCanvasTransformUpdates([precise], precise, { x: precise.x, y: -1.05 }, 0))
      .toEqual([{ id: "c", x: precise.x, y: -1.05 }]);
  });

  it("整圈、无变化和无效值不生成更新", () => {
    for (const angle of [0, 360, -720, NaN, Infinity]) {
      expect(buildCanvasTransformUpdates(slots, center, center, angle)).toEqual([]);
    }
    expect(buildCanvasTransformUpdates(slots, center, { x: NaN, y: 20 }, 15)).toEqual([]);
  });
});

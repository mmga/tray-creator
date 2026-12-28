import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import AlignPanel from "@/components/canvas/AlignPanel";
import { getSlotClearance } from "@/lib/collision";
import { getSelectionBounds } from "@/lib/canvas-slot-geometry";
import type { FreeSlot } from "@/types/custom-tray";

function createSlot(overrides: Partial<FreeSlot> = {}): FreeSlot {
  return {
    id: "slot-1",
    x: 30,
    y: 40,
    shape: "circle",
    width: 25,
    height: 25,
    rotation: 0,
    ...overrides,
  };
}

describe("AlignPanel", { timeout: 15000 }, () => {
  it("aligns selected slots to the left edge of the selection bounds", () => {
    const onUpdateSlots = vi.fn();

    render(
      <AlignPanel
        selectedSlots={[
          createSlot({ id: "slot-1", x: 30, y: 40 }),
          createSlot({ id: "slot-2", x: 70, y: 80 }),
        ]}
        onUpdateSlots={onUpdateSlots}
        spacing={5}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /左/ }));

    expect(onUpdateSlots).toHaveBeenCalledWith([
      { id: "slot-1", x: 30, y: 40 },
      { id: "slot-2", x: 30, y: 80 },
    ]);
  });

  it("re-arranges a selection into a centered row using the current spacing", () => {
    const onUpdateSlots = vi.fn();

    render(
      <AlignPanel
        selectedSlots={[
          createSlot({ id: "slot-1", x: 20, y: 30 }),
          createSlot({ id: "slot-2", x: 80, y: 70 }),
        ]}
        onUpdateSlots={onUpdateSlots}
        spacing={5}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /一排/ }));

    const updates = onUpdateSlots.mock.calls[0]?.[0];
    expect(updates).toHaveLength(2);
    expect(updates[0]).toMatchObject({ id: "slot-1", y: 50 });
    expect(updates[1]).toMatchObject({ id: "slot-2", y: 50 });
    expect(updates[0].x).toBeCloseTo(34.7, 5);
    expect(updates[1].x).toBeCloseTo(65.3, 5);
  });

  it.each([["排成一排", "x"], ["排成一列", "y"]] as const)(
    "%s 按每对槽的高度留出保护间距，保留原选区中心",
    (name, axis) => {
      const slots = [
        createSlot({ id: "a", x: 10.15, y: 23.75, slotWidth: 28.9 }),
        createSlot({ id: "b", x: 52.6, y: 64.1, slotWidth: 25.6 }),
        createSlot({ id: "c", x: 100.7, y: 111.9, slotWidth: 32.4 }),
      ];
      const onUpdateSlots = vi.fn();
      render(<AlignPanel selectedSlots={[slots[2], slots[0], slots[1]]}
        spacing={5} getPairSpacing={(a, b, gap) => gap + Number(a.id === "c" || b.id === "c")}
        onUpdateSlots={onUpdateSlots} />);
      fireEvent.click(screen.getByRole("button", { name }));
      expect(onUpdateSlots).toHaveBeenCalledTimes(1);
      const moved = slots.map((slot, index) => ({ ...slot, ...onUpdateSlots.mock.calls[0][0][index] }));
      expect(moved.map(({ id }) => id)).toEqual(["a", "b", "c"]);
      expect(moved[0][axis]).toBeLessThan(moved[1][axis]);
      expect(getSlotClearance(moved[0], moved[1])).toBeCloseTo(5, 8);
      expect(getSlotClearance(moved[1], moved[2])).toBeCloseTo(6, 8);
      const before = getSelectionBounds(slots)!;
      const after = getSelectionBounds(moved)!;
      expect(after.minX + after.maxX).toBeCloseTo(before.minX + before.maxX, 8);
      expect(after.minY + after.maxY).toBeCloseTo(before.minY + before.maxY, 8);
    },
  );

  it.each(["排成一排", "排成一列"])("%s 重复操作时，旋转椭圆与圆槽的选区中心不漂移", (name) => {
    let slots = [
      createSlot({ id: "a", shape: "ellipse", width: 60, height: 35.5, rotation: 33, profileExponent: 2.6 }),
      createSlot({ id: "b", x: 120, y: 110 }),
    ];
    const before = getSelectionBounds(slots)!;
    const onUpdateSlots = vi.fn();
    const panel = () => <AlignPanel selectedSlots={slots} spacing={5} onUpdateSlots={onUpdateSlots} />;
    const { rerender } = render(panel());
    for (let i = 0; i < 2; i++) {
      fireEvent.click(screen.getByRole("button", { name }));
      slots = slots.map((slot, j) => ({ ...slot, ...onUpdateSlots.mock.calls[i][0][j] }));
      const after = getSelectionBounds(slots)!;
      expect(after.minX + after.maxX).toBeCloseTo(before.minX + before.maxX, 9);
      expect(after.minY + after.maxY).toBeCloseTo(before.minY + before.maxY, 9);
      rerender(panel());
    }
  });

  it("两枚相向旋转的椭圆排成一排后按连续轮廓保留槽距", () => {
    const a = createSlot({ shape: "ellipse", width: 60, height: 35.5, rotation: 33, profileExponent: 2.6 });
    const b = { ...a, id: "slot-2", x: 117, rotation: -33 };
    const onUpdateSlots = vi.fn();
    render(<AlignPanel selectedSlots={[a, b]} spacing={5} onUpdateSlots={onUpdateSlots} />);
    fireEvent.click(screen.getByRole("button", { name: "排成一排" }));
    const [first, second] = onUpdateSlots.mock.calls[0][0];
    expect(getSlotClearance({ ...a, ...first }, { ...b, ...second })).toBeCloseTo(5, 6);
  });

  it("disables align and arrange actions when fewer than two slots are selected", () => {
    render(
      <AlignPanel
        selectedSlots={[createSlot()]}
        onUpdateSlots={vi.fn()}
        spacing={5}
      />,
    );

    expect(screen.getByRole("button", { name: /左/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /一排/ })).toBeDisabled();
  });

  it("水平按实际槽宽均分容器留白，保留槽位顺序与 Y 坐标", () => {
    const onUpdateSlots = vi.fn();
    render(
      <AlignPanel
        selectedSlots={[
          createSlot({ id: "right", x: 120, y: 35, slotWidth: 10 }),
          createSlot({ id: "left", x: 50, y: 40, slotWidth: 20 }),
          createSlot({ id: "middle", x: 85, y: 60, slotWidth: 30 }),
        ]}
        distributionArea={{ x: 10, y: 5, width: 140, depth: 100, cornerRadius: 0 }}
        spacing={5}
        onUpdateSlots={onUpdateSlots}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "容器内水平均布" }));
    expect(onUpdateSlots).toHaveBeenCalledExactlyOnceWith([
      { id: "left", x: 40, y: 40 },
      { id: "middle", x: 85, y: 60 },
      { id: "right", x: 125, y: 35 },
    ]);
  });

  it("竖直均布保留 X 坐标，空间紧时优先满足最小槽距", () => {
    const onUpdateSlots = vi.fn();
    render(
      <AlignPanel
        selectedSlots={[
          createSlot({ id: "front", x: 15, y: 20, slotWidth: 20 }),
          createSlot({ id: "back", x: 45, y: 36, slotWidth: 20 }),
        ]}
        distributionArea={{ x: 0, y: 5, width: 65, depth: 52, cornerRadius: 0 }}
        spacing={8}
        onUpdateSlots={onUpdateSlots}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "容器内竖直均布" }));
    expect(onUpdateSlots).toHaveBeenCalledExactlyOnceWith([
      { id: "front", x: 15, y: 17 },
      { id: "back", x: 45, y: 45 },
    ]);
  });

  it("容器尺寸不够保留最小槽距时禁用对应方向", () => {
    render(
      <AlignPanel
        selectedSlots={[
          createSlot({ id: "first", x: 15, y: 15, slotWidth: 30 }),
          createSlot({ id: "second", x: 47, y: 70, slotWidth: 30 }),
        ]}
        distributionArea={{ x: 0, y: 0, width: 64, depth: 100, cornerRadius: 0 }}
        spacing={5}
        onUpdateSlots={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "容器内水平均布" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "容器内竖直均布" })).toBeEnabled();
  });
});

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import LayoutCanvas from "./LayoutCanvas";
import type { FreeSlot } from "@/types/custom-tray";
import type { LayoutEditorViewportModel } from "@/viewports/layout-editor/types";

function circle(id: string, x: number, y: number): FreeSlot {
  return { id, x, y, shape: "circle", width: 20, height: 20, slotWidth: 20, rotation: 0 };
}

function setup(slots: FreeSlot[], slotHeightById?: Record<string, number>) {
  const model: LayoutEditorViewportModel = {
    trayFrame: {
      width: 240, depth: 180, spacing: 5, boundarySpacing: 0, cornerRadius: 0,
      sideBevelWidth: 0, showEffectiveBaseplate: false, showMaxBuildBoundary: false,
      fixedUsableArea: { x: 0, y: 0, width: 240, depth: 180, cornerRadius: 0 },
    },
    slots, overlays: {}, interactions: { slotHeightById },
  };
  const commands = {
    selectionChanged: vi.fn(), updateSlotPosition: vi.fn(), removeSlot: vi.fn(),
    saveSnapshot: vi.fn(), updateMultipleSlots: vi.fn(),
  };
  const view = render(<LayoutCanvas model={model} commands={commands} />);
  const svg = screen.getByLabelText("凹槽布局画布");
  return {
    commands, svg,
    replace: (slots: FreeSlot[]) => view.rerender(<LayoutCanvas model={{ ...model, slots }} commands={commands} />),
    bounds: () => svg.getAttribute("viewBox")!.split(" ").map(Number),
  };
}

describe("布局定位和选区操作", () => {
  it("从越界槽循环定位到冲突对，修复、删槽后按最新布局定位", () => {
    const outside = circle("outside", 4, 30);
    const pair = [circle("a", 90, 105), circle("b", 102, 121)];
    const { commands, svg, replace, bounds } = setup([outside, ...pair]);
    const next = screen.getByRole("button", { name: "定位下一个布局问题" });
    fireEvent.click(next);
    expect(commands.selectionChanged).toHaveBeenLastCalledWith(["outside"]);
    expect(svg).toHaveFocus();
    const [x, y, w, h] = bounds();
    expect(x + w / 2).toBeCloseTo(4);
    expect(y + h / 2).toBeCloseTo(150);
    expect(w).toBeLessThan(280);
    fireEvent.click(next);
    expect(commands.selectionChanged).toHaveBeenLastCalledWith(["a", "b"]);
    expect(screen.getByText(/圆槽净距 0 mm/)).toBeInTheDocument();
    expect(next).toHaveTextContent("间距不足 · 2/2");
    fireEvent.click(next);
    expect(commands.selectionChanged).toHaveBeenLastCalledWith(["outside"]);
    fireEvent.click(screen.getByRole("button", { name: "定位上一个布局问题" }));
    expect(commands.selectionChanged).toHaveBeenLastCalledWith(["a", "b"]);
    replace([outside, pair[1]]);
    fireEvent.click(screen.getByRole("button", { name: "定位布局问题" }));
    expect(commands.selectionChanged).toHaveBeenLastCalledWith(["outside"]);
    replace([pair[1]]);
    expect(screen.queryByRole("group", { name: "布局问题定位" })).toBeNull();
    expect(commands.saveSnapshot).not.toHaveBeenCalled();
    expect(commands.updateSlotPosition).not.toHaveBeenCalled();
    expect(commands.updateMultipleSlots).not.toHaveBeenCalled();
  });

  it("全选与聚焦可通过按键和按钮操作，输入框保留原生全选，复原后回到初始视口", () => {
    const { commands, svg, bounds } = setup([circle("a", 45, 50), circle("b", 60, 70)]);
    const initial = bounds();
    const focus = screen.getByRole("button", { name: "聚焦选区" });
    expect(focus).toBeDisabled();
    const input = document.createElement("input");
    document.body.append(input);
    expect(fireEvent.keyDown(input, { key: "a", ctrlKey: true })).toBe(true);
    expect(commands.selectionChanged).not.toHaveBeenCalled();
    input.remove();
    fireEvent.keyDown(svg, { key: "a", metaKey: true });
    expect(commands.selectionChanged).toHaveBeenLastCalledWith(["a", "b"]);
    expect(screen.getByText(/圆槽净距 5 mm/)).toBeInTheDocument();
    expect(focus).toBeEnabled();
    fireEvent.keyDown(svg, { key: "f", ctrlKey: true });
    expect(bounds()).toEqual(initial);
    fireEvent.keyDown(svg, { key: "f" });
    const fitted = bounds();
    expect(fitted[2]).toBeLessThan(initial[2]);
    fireEvent.click(screen.getByRole("button", { name: "复原缩放" }));
    expect(bounds()).toEqual(initial);
    fireEvent.keyDown(svg, { code: "Escape" });
    expect(focus).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "全选凹槽" }));
    fireEvent.click(focus);
    expect(bounds()).toEqual(fitted);
    expect(commands.saveSnapshot).not.toHaveBeenCalled();
  });

  it("显示跨高度组叠加保护距离之后的实际间距要求", () => {
    setup([circle("a", 45, 50), circle("b", 70.5, 50)], { a: 4, b: 8 });
    const button = screen.getByRole("button", { name: "定位布局问题" });
    expect(button).toHaveTextContent("间距不足");
    fireEvent.click(button);
    expect(screen.getByText("圆槽净距 5.5 mm")).toBeInTheDocument();
    expect(screen.getByText("要求 ≥ 6 mm")).toBeInTheDocument();
  });

  it("混合选区显示轮廓净距，重叠时不显示虚假的负距离", () => {
    const a = circle("a", 45, 50);
    const b = { ...circle("b", 75, 50), shape: "ellipse" as const, height: 12, rotation: 90 };
    const { svg, replace } = setup([a, b]);
    fireEvent.keyDown(svg, { key: "a", ctrlKey: true });
    expect(screen.getByText("轮廓净距 13.8 mm")).toBeInTheDocument();
    replace([a, { ...b, x: 50 }]);
    expect(screen.getByText("槽位轮廓重叠")).toBeInTheDocument();
    replace([a, { ...b, profileExponent: 1 }]);
    expect(screen.getByText(/包围盒间距/)).toBeInTheDocument();
  });
});

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import LayoutCanvas from "./LayoutCanvas";
import type { FreeSlot } from "@/types/custom-tray";
import type { LayoutEditorViewportModel } from "@/viewports/layout-editor/types";

function circle(id: string, x: number, y: number): FreeSlot {
  return { id, x, y, shape: "circle", width: 20, height: 20, slotWidth: 20, rotation: 0 };
}

function setup(slots: FreeSlot[], slotHeightById?: Record<string, number>, boundaryLabels?: ReadonlyMap<string, string>, spacing = 5) {
  const model: LayoutEditorViewportModel = {
    trayFrame: {
      width: 240, depth: 180, spacing, boundarySpacing: 0, cornerRadius: 0,
      sideBevelWidth: 0, showEffectiveBaseplate: false, showMaxBuildBoundary: false,
      fixedUsableArea: { x: 0, y: 0, width: 240, depth: 180, cornerRadius: 0 },
    },
    slots, overlays: { boundaryLabels }, interactions: { slotHeightById },
  };
  const commands = {
    undo: vi.fn(),
    selectionChanged: vi.fn(), updateSlotPosition: vi.fn(), removeSlots: vi.fn(),
    saveSnapshot: vi.fn(), updateMultipleSlots: vi.fn(), liveUpdateMultipleSlots: vi.fn(),
    beginContinuousEdit: vi.fn(), cancelContinuousEdit: vi.fn(), commitContinuousEdit: vi.fn(),
  };
  const view = render(<LayoutCanvas model={model} commands={commands} canUndo />);
  const svg = screen.getByLabelText("凹槽布局画布");
  return {
    commands, svg,
    locate: (ids: string[]) => view.rerender(<LayoutCanvas model={model} commands={commands} locateSlotIds={ids} />),
    replace: (slots: FreeSlot[], canUndo = true) => view.rerender(<LayoutCanvas model={{ ...model, slots }} commands={commands} canUndo={canUndo} />),
    bounds: () => svg.getAttribute("viewBox")!.split(" ").map(Number),
  };
}

describe("布局定位和选区操作", () => {
  it("阶梯上层伸出固定底板时按成品尺寸预警，保留小数且不误报边界值", () => {
    const canvas = (width: number) => <LayoutCanvas model={{
      trayFrame: {
        width: 210, depth: 120, spacing: 3, boundarySpacing: 3, cornerRadius: 4,
        sideBevelWidth: 0, showEffectiveBaseplate: false, showMaxBuildBoundary: false,
        outputSize: { width, depth: 120 },
      },
      slots: [circle("a", 50, 30), circle("b", 160, 90)], overlays: {}, interactions: {},
    }} commands={{ updateSlotPosition: vi.fn(), removeSlots: vi.fn() }} />;
    const { rerender } = render(canvas(260.4));
    expect(screen.getByRole("alert")).toHaveTextContent("260.4 × 120 mm");
    rerender(canvas(260));
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("侧栏定位会聚焦真实画布、同步选区，普通重绘不重复抢回选择", async () => {
    const { commands, svg, locate, bounds } = setup([circle("a", 30, 50), circle("b", 70, 50)]);
    const ids = ["a", "b", "已删除"];
    locate(ids);
    await waitFor(() => expect(commands.selectionChanged).toHaveBeenLastCalledWith(["a", "b"]));
    expect(svg).toHaveFocus();
    const [x, , width] = bounds();
    expect(x + width / 2).toBeCloseTo(50);
    fireEvent.keyDown(svg, { code: "Escape", key: "Escape" });
    locate(ids);
    expect(commands.selectionChanged).toHaveBeenLastCalledWith([]);
    locate([...ids]);
    await waitFor(() => expect(commands.selectionChanged).toHaveBeenLastCalledWith(["a", "b"]));
    expect(commands.updateMultipleSlots).not.toHaveBeenCalled();
  });

  it("画布撤销使用当前模式的历史，预览未确认和历史为空时禁用", () => {
    const slots = [circle("a", 45, 50)];
    const { commands, svg, replace } = setup(slots);
    const undo = screen.getByRole("button", { name: "撤销上一步" });
    fireEvent.click(screen.getByRole("button", { name: "全选凹槽" }));
    fireEvent.click(screen.getByRole("button", { name: "变换" }));
    fireEvent.click(screen.getByRole("button", { name: "托盘居中" }));
    expect(undo).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "还原" }));
    fireEvent.click(undo);
    expect(commands.undo).toHaveBeenCalledTimes(1);
    expect(svg).toHaveFocus();
    replace([], false);
    expect(undo).toBeDisabled();
  });

  it("触屏从空白处单指框选只包含框内的槽心，不会提交几何编辑", () => {
    const { svg, commands } = setup([circle("a", 45, 50), circle("b", 90, 50), circle("c", 140, 50)]);
    Object.assign(svg, {
      getScreenCTM: () => ({}),
      createSVGPoint: () => ({ x: 0, y: 0, matrixTransform() { return this; } }),
    });
    const touch = { pointerId: 5, pointerType: "touch" };
    fireEvent.pointerDown(svg, { ...touch, clientX: 110, clientY: 150 });
    fireEvent.pointerMove(svg, { ...touch, clientX: 20, clientY: 105 });
    fireEvent.pointerUp(svg, touch);
    expect(commands.selectionChanged).toHaveBeenLastCalledWith(["a", "b"]);
    expect(commands.beginContinuousEdit).not.toHaveBeenCalled();
    expect(commands.updateMultipleSlots).not.toHaveBeenCalled();
  });

  it("单指拖动转为双指缩放时恢复选区和工作坐标，抬指不再提交", () => {
    const { svg, commands } = setup([circle("a", 45, 50), circle("b", 90, 50)]);
    Object.assign(svg, {
      getScreenCTM: () => ({ inverse: () => ({}) }),
      createSVGPoint: () => ({ x: 0, y: 0, matrixTransform() { return this; } }),
    });
    const touch = { pointerId: 1, pointerType: "touch", clientX: 45, clientY: 130 };
    const second = { ...touch, pointerId: 2, clientX: 90 };
    fireEvent.keyDown(svg, { key: "a", ctrlKey: true });
    const slot = svg.querySelector("g.cursor-move")!;
    fireEvent.pointerDown(slot, touch);
    fireEvent.pointerMove(svg, { ...touch, clientX: 55 });
    fireEvent.pointerDown(svg, second);
    fireEvent.touchStart(svg, { touches: [touch, second] });
    expect(commands.cancelContinuousEdit).toHaveBeenCalledTimes(1);
    fireEvent.touchMove(svg, { touches: [touch, { ...second, clientX: 135 }] });
    fireEvent.pointerUp(svg, second);
    fireEvent.touchEnd(svg, { touches: [touch] });
    fireEvent.pointerMove(svg, { ...touch, clientX: 23 });
    fireEvent.pointerUp(svg, touch);
    fireEvent.touchEnd(svg, { touches: [] });
    expect(commands.commitContinuousEdit).not.toHaveBeenCalled();
    expect(commands.updateMultipleSlots).not.toHaveBeenCalled();
    expect(commands.selectionChanged).toHaveBeenLastCalledWith(["a", "b"]);
    expect(svg.getAttribute("viewBox")!.split(" ")[2]).toBe("140");
    fireEvent.pointerDown(svg, touch);
    fireEvent.touchStart(svg, { touches: [touch, second] });
    fireEvent.touchCancel(svg, { touches: [] });
    expect(commands.selectionChanged).toHaveBeenLastCalledWith(["a", "b"]);
    fireEvent.keyDown(svg, { code: "ArrowRight", shiftKey: true });
    expect(commands.updateMultipleSlots).toHaveBeenCalledExactlyOnceWith([
      { id: "a", x: 46, y: 50 }, { id: "b", x: 91, y: 50 },
    ]);
  });

  it("精确定位先画虚线，应用后一次更新整个选区并把键盘焦点还给画布", () => {
    const a = circle("a", 30.125, 50.123456);
    const b = { ...circle("b", 90.125, 50.123456), slotWidth: 30 };
    const { commands, svg } = setup([a, b]);
    fireEvent.click(screen.getByRole("button", { name: "变换" }));
    expect(screen.getByText("先选择要变换的槽位")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "全选凹槽" }));
    const x = screen.getByRole("spinbutton", { name: "中心 X" });
    const apply = screen.getByRole("button", { name: "应用变换" });
    expect(x).toHaveValue(62.625);
    expect(apply).toBeDisabled();
    fireEvent.change(x, { target: { value: "75.125" } });
    expect(svg.querySelectorAll("[data-transform-preview] path")).toHaveLength(2);
    expect(commands.updateMultipleSlots).not.toHaveBeenCalled();
    expect(commands.saveSnapshot).not.toHaveBeenCalled();
    fireEvent.click(apply);
    expect(commands.updateMultipleSlots).toHaveBeenCalledExactlyOnceWith([
      { id: "a", x: 42.625, y: a.y }, { id: "b", x: 102.625, y: b.y },
    ]);
    expect(svg.querySelector("[data-transform-preview]")).toBeNull();
    expect(svg).toHaveFocus();
  });

  it("相对偏移把旋转和平移一次应用，保留角度差和正负方向", () => {
    const { commands, svg } = setup([circle("left", 40, 80), { ...circle("right", 80, 80), rotation: 30 }]);
    fireEvent.keyDown(svg, { key: "a", ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "变换" }));
    fireEvent.click(screen.getByRole("button", { name: "相对偏移" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "偏移 Y" }), { target: { value: "-2.25" } });
    fireEvent.click(screen.getByRole("button", { name: "顺时针旋转 90 度" }));
    expect(svg.querySelector("[data-transform-preview] g")).toHaveAttribute("transform", "translate(60, 82.25) rotate(-270)");
    fireEvent.submit(screen.getByRole("form", { name: "选区变换" }));
    expect(commands.updateMultipleSlots).toHaveBeenCalledExactlyOnceWith([
      { id: "left", x: 60, y: 97.75, rotation: 270 },
      { id: "right", x: 60, y: 57.75, rotation: 300 },
    ]);
  });

  it("单槽角度是目标值，居中可预览，空值、退出和选区变化都不会误提交", () => {
    const slot = { ...circle("a", 20, 40), rotation: 20 };
    const { commands, svg, replace } = setup([slot]);
    fireEvent.keyDown(svg, { key: "a", ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "变换" }));
    const angle = screen.getByRole("spinbutton", { name: "角度" });
    const apply = screen.getByRole("button", { name: "应用变换" });
    fireEvent.change(angle, { target: { value: "" } });
    expect(apply).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("请填写完整");
    fireEvent.change(angle, { target: { value: "45" } });
    fireEvent.keyDown(angle, { code: "Escape", key: "Escape" });
    expect(angle).toHaveValue(20);
    expect(apply).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "托盘居中" }));
    fireEvent.change(angle, { target: { value: "-22.5" } });
    expect(svg.querySelector("[data-transform-preview] g")).toHaveAttribute("transform", "translate(120, 90) rotate(-337.5)");
    fireEvent.click(apply);
    expect(commands.updateMultipleSlots).toHaveBeenCalledExactlyOnceWith([{ id: "a", x: 120, y: 90, rotation: 337.5 }]);
    fireEvent.change(angle, { target: { value: "90" } });
    replace([{ ...slot, x: 32 }]);
    expect(svg.querySelector("[data-transform-preview]")).toBeNull();
    expect(screen.getByRole("spinbutton", { name: "角度" })).toBe(angle);
    expect(angle).toHaveValue(20);
    expect(screen.getByRole("spinbutton", { name: "中心 X" })).toHaveValue(32);
    replace([slot]);
    expect(angle).toHaveValue(20);
    expect(apply).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "托盘居中" }));
    fireEvent.click(screen.getByRole("button", { name: "对齐" }));
    expect(svg.querySelector("[data-transform-preview]")).toBeNull();
    expect(commands.updateMultipleSlots).toHaveBeenCalledTimes(1);
  });

  it("阶梯材料问题与相同槽的净距冲突分别定位，删槽后清除标记", () => {
    const high = circle("high", 100, 50), other = circle("other", 120, 50);
    const { commands, replace } = setup([high, other], undefined, new Map([["high", "上层悬空"]]));
    const next = screen.getByRole("button", { name: "定位下一个布局问题" });
    fireEvent.click(next);
    expect(next).toHaveTextContent("上层悬空 · 1/2");
    expect(commands.selectionChanged).toHaveBeenLastCalledWith(["high"]);
    fireEvent.click(next);
    expect(next).toHaveTextContent("间距不足 · 2/2");
    expect(commands.selectionChanged).toHaveBeenLastCalledWith(["high", "other"]);
    replace([other]);
    expect(screen.queryByRole("group", { name: "布局问题定位" })).toBeNull();
  });

  it("零间距相切不记为碰撞，可逐对定位，优先处理越界", () => {
    const chain = [circle("a", 30, 50), circle("b", 50, 50), circle("c", 70, 50)];
    const { commands, replace } = setup([...chain, circle("out", 5, 80)], undefined, undefined, 0);
    expect(screen.getByRole("button", { name: "定位布局问题" })).toHaveTextContent("越界槽");
    replace(chain);
    expect(screen.getByLabelText("布局碰撞错误：0")).toBeInTheDocument();
    const next = screen.getByRole("button", { name: "定位下一对相切槽口" });
    expect(next).toHaveTextContent("定位槽口相切 · 2");
    fireEvent.click(next);
    expect(commands.selectionChanged).toHaveBeenLastCalledWith(["a", "b"]);
    expect(screen.getByText(/圆槽净距 0 mm/)).toBeInTheDocument();
    fireEvent.click(next);
    expect(commands.selectionChanged).toHaveBeenLastCalledWith(["b", "c"]);
    expect(next).toHaveTextContent("槽口相切 · 2/2");
    replace([chain[0], chain[2]]);
    expect(screen.queryByRole("group", { name: "布局问题定位" })).toBeNull();
    expect(commands.updateMultipleSlots).not.toHaveBeenCalled();
    expect(commands.saveSnapshot).not.toHaveBeenCalled();
  });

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

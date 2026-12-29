import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useCanvasZoom } from "@/hooks/useCanvasZoom";

function setup(width = 800, height = 400) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const svgRef = { current: svg };
  vi.spyOn(svg, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, width, height));
  const { result, unmount } = renderHook(() =>
    useCanvasZoom({ svgRef, baseW: 300, baseH: 200, trayWidth: 260, trayDepth: 180 }),
  );
  function wheel(deltaY: number, options: WheelEventInit = {}) {
    const event = new WheelEvent("wheel", { cancelable: true, deltaY, clientX: 700, clientY: 150, ...options });
    svg.dispatchEvent(event);
    return event;
  }
  function touch(...points: [number, number][]) {
    return {
      currentTarget: svg, touches: points.map(([clientX, clientY]) => ({ clientX, clientY })),
    } as unknown as React.TouchEvent<SVGSVGElement>;
  }
  return { result, svg, wheel, touch, unmount };
}

describe("useCanvasZoom", () => {
  it("按钮缩放保留中心，限制比例并可复原", () => {
    const { result } = setup();
    expect(result.current.zoom).toBe(1);
    expect(result.current.pan).toEqual({ x: 0, y: 0 });
    expect(result.current.viewBox).toBe("-20 -10 300 200");

    act(() => {
      result.current.adjustZoom(0.5);
      result.current.setPan({ x: 10, y: -5 });
    });

    expect(result.current.zoom).toBe(1.5);
    expect(result.current.viewW).toBeCloseTo(200);
    expect(result.current.viewH).toBeCloseTo(133.3333333333);
    expect(result.current.minX).toBeCloseTo(20);
    expect(result.current.minY).toBeCloseTo(28.3333333333);
    expect(result.current.viewBox).toBe(
      `${result.current.minX} ${result.current.minY} ${result.current.viewW} ${result.current.viewH}`,
    );

    act(() => {
      result.current.adjustZoom(10);
    });
    expect(result.current.zoom).toBe(5);

    act(() => {
      result.current.adjustZoom(-10);
    });
    expect(result.current.zoom).toBe(0.5);

    act(() => {
      result.current.resetZoom();
    });

    expect(result.current.zoom).toBe(1);
    expect(result.current.pan).toEqual({ x: 0, y: 0 });
    expect(result.current.viewBox).toBe("-20 -10 300 200");
  });

  it("滚轮以指针为中心连续缩放，不带动外层滚动，纯横向滚动仍交给浏览器", () => {
    const { result, wheel, unmount } = setup();
    act(() => result.current.setPan({ x: 10, y: -5 }));
    act(() => {
      expect(wheel(-120, { ctrlKey: true }).defaultPrevented).toBe(true);
      expect(wheel(-120, { metaKey: true }).defaultPrevented).toBe(true);
      expect(wheel(-120).defaultPrevented).toBe(true);
      expect(wheel(0, { deltaX: 120 }).defaultPrevented).toBe(false);
    });
    const { zoom, pan } = result.current;
    expect(zoom).toBeCloseTo(1.3);
    // 横向有留白，比例由高度决定。指针在中心右方 200 px、上方 100 px。
    expect(130 - pan.x + 100 / zoom).toBeCloseTo(220, 10);
    expect(90 - pan.y - 50 / zoom).toBeCloseTo(45, 10);
    act(() => { for (let i = 0; i < 3; i++) wheel(120); });
    expect(result.current.pan.x).toBeCloseTo(10, 10);
    expect(result.current.pan.y).toBeCloseTo(-5, 10);
    unmount();
    expect(wheel(120, { ctrlKey: true }).defaultPrevented).toBe(false);
  });

  it("仅阻止画布滑动的默认行为，保留点按和面板滚动，卸载后移除监听", () => {
    const { svg, unmount } = setup();
    const dispatch = (target: EventTarget, type: string) =>
      target.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
    expect(dispatch(svg, "touchstart")).toBe(true);
    expect(dispatch(svg, "touchmove")).toBe(false);
    expect(dispatch(svg, "touchend")).toBe(true);
    expect(dispatch(document.body, "touchmove")).toBe(true);
    unmount();
    expect(dispatch(svg, "touchmove")).toBe(true);
  });

  it("竖向留白时以双指中点缩放和平移，最后一指抬起才解除编辑保护", () => {
    const { result, touch } = setup(900, 900);
    // 初始中点 (700, 440)，相对视口中心为 (50, -20) mm。
    act(() => result.current.handleTouchStart(touch([650, 440], [750, 440])));
    act(() => result.current.handleTouchMove(touch([630, 500], [830, 500])));
    expect(result.current.zoom).toBe(2);
    expect(result.current.pan).toEqual({ x: -20, y: 20 });
    act(() => result.current.handleTouchMove(touch([660, 470], [860, 470])));
    expect(result.current.pan).toEqual({ x: -15, y: 15 });
    act(() => result.current.handleTouchEnd(touch([660, 470])));
    expect(result.current.isPinching()).toBe(true);
    act(() => result.current.handleTouchEnd(touch()));
    expect(result.current.isPinching()).toBe(false);
    act(() => result.current.handleTouchMove(touch([0, 0], [100, 100])));
    expect(result.current.zoom).toBe(2);
    expect(result.current.pan).toEqual({ x: -15, y: 15 });
  });

  it("重合触点不会写入无效比例，到达缩放上限后仍允许平移", () => {
    const { result, touch, wheel } = setup();
    act(() => result.current.handleTouchStart(touch([500, 250], [500, 250])));
    act(() => result.current.handleTouchMove(touch([490, 250], [510, 250])));
    expect(result.current.zoom).toBe(1);
    act(() => result.current.handleTouchMove(touch([400, 250], [600, 250])));
    expect(result.current.zoom).toBe(5);
    act(() => result.current.handleTouchMove(touch([450, 250], [650, 250])));
    expect(result.current.pan).toEqual({ x: 5, y: 0 });
    act(() => result.current.handleTouchEnd(touch()));
    act(() => { wheel(-120); });
    expect(result.current.pan).toEqual({ x: 5, y: 0 });
    act(() => { for (let i = 0; i < 60; i++) wheel(120); });
    expect(result.current.zoom).toBe(0.5);
    expect(result.current.pan.x).toBeCloseTo(185, 10);
    expect(result.current.pan.y).toBeCloseTo(-90, 10);
  });
});

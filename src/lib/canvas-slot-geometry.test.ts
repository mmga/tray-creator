import { describe, expect, it } from "vitest";
import {
  calculateEffectiveBaseplate,
  getEllipseBoundingBox,
  getSlotHalfSpan,
  getSlotLabelRotation,
  normalizeDisplayAngle,
} from "@/lib/canvas-slot-geometry";

describe("canvas slot geometry", () => {
  it("按旋转后的椭圆连续轮廓算两轴投影，接近菱形时不会溢出", () => {
    const slot = { x: 0, y: 0, width: 40, height: 20, rotation: 30, shape: "ellipse" as const, outerOffset: 0.3, profileExponent: 2 };
    expect(getSlotHalfSpan(slot, "x")).toBeCloseTo(Math.sqrt(325) + 0.3, 10);
    expect(getSlotHalfSpan(slot, "y")).toBeCloseTo(Math.sqrt(175) + 0.3, 10);
    expect(getSlotHalfSpan({ ...slot, profileExponent: 1.000001 }, "x")).toBeCloseTo(10 * Math.sqrt(3) + 0.3, 10);
  });

  it("圆槽旋转后半径不变，等轴超椭圆仍按自身轮廓计算", () => {
    expect(getEllipseBoundingBox(25.4, 25.4, 17, "circle", undefined, 0))
      .toEqual({ halfW: 12.7, halfH: 12.7 });
    expect(getEllipseBoundingBox(25.4, 25.4, 45, "ellipse", 4, 0).halfW)
      .toBeGreaterThan(12.7);
  });

  it("normalizes display angles and keeps label rotations readable", () => {
    expect(normalizeDisplayAngle(270)).toBe(-90);
    expect(normalizeDisplayAngle(180)).toBe(180);
    expect(getSlotLabelRotation(150)).toBe(30);
    expect(getSlotLabelRotation(-120)).toBe(-60);
  });

  it("calculates tolerance-aware bounding boxes", () => {
    expect(getEllipseBoundingBox(20, 10, 0)).toEqual({
      halfW: 10.2,
      halfH: 5.2,
    });

    expect(getEllipseBoundingBox(20, 10, 0, "ellipse")).toEqual({
      halfW: 10.2,
      halfH: 5.2,
    });

    const diagonalEllipse = getEllipseBoundingBox(20, 10, 45, "ellipse");
    expect(diagonalEllipse.halfW).toBeCloseTo(8.602, 4);
    expect(diagonalEllipse.halfH).toBeCloseTo(8.602, 4);

    const fullerEllipse = getEllipseBoundingBox(20, 10, 45, "ellipse", 4);
    expect(fullerEllipse.halfW).toBeGreaterThan(diagonalEllipse.halfW);
    expect(fullerEllipse.halfH).toBeGreaterThan(diagonalEllipse.halfH);

    const expandedEllipse = getEllipseBoundingBox(20, 10, 45, "ellipse", 4, 0.9);
    expect(expandedEllipse.halfW).toBeGreaterThan(fullerEllipse.halfW);
    expect(expandedEllipse.halfH).toBeGreaterThan(fullerEllipse.halfH);

    const rotated = getEllipseBoundingBox(20, 10, 90);
    expect(rotated.halfW).toBeCloseTo(5.2, 5);
    expect(rotated.halfH).toBeCloseTo(10.2, 5);
  });

  it("自动矩形上沿按成品精度取整后再加斜面，保持布局中心", () => {
    const slots = [30, 268.01].map(x => ({
      x, y: 20, shape: "circle" as const, width: 10, height: 10, slotWidth: 10, slotHeight: 10, rotation: 0,
    }));
    const bounds = calculateEffectiveBaseplate(slots, 100, 3, undefined, 3);
    expect(bounds.width).toBe(260);
    expect(bounds.height).toBe(22);
    expect(bounds.x + bounds.width / 2).toBeCloseTo(149.005, 8);
    expect(bounds.y + bounds.height / 2).toBe(80);
  });

  it("builds effective baseplate bounds in canvas coordinates", () => {
    expect(calculateEffectiveBaseplate([], 200, 5)).toEqual({
      hasSlots: false,
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    });

    const baselineBounds = calculateEffectiveBaseplate(
      [
        { x: 30, y: 40, width: 20, height: 20, rotation: 0, shape: "circle" },
        {
          x: 80,
          y: 100,
          width: 20,
          height: 10,
          rotation: 45,
          shape: "ellipse",
        },
      ],
      200,
      7,
    );
    const expandedBounds = calculateEffectiveBaseplate(
      [
        { x: 30, y: 40, width: 20, height: 20, rotation: 0, shape: "circle" },
        {
          x: 80,
          y: 100,
          width: 20,
          height: 10,
          rotation: 45,
          shape: "ellipse",
          profileExponent: 3.7,
          outerOffset: 0.8,
        },
      ],
      200,
      7,
    );

    expect(expandedBounds.hasSlots).toBe(true);
    const right = 80 + getEllipseBoundingBox(20, 10, 45, "ellipse", 3.7, 0.8).halfW;
    expect(expandedBounds.width).toBe(Math.round((right - 19.8 + 14) * 10) / 10);
    expect(expandedBounds.x + expandedBounds.width / 2).toBeCloseTo((19.8 + right) / 2, 8);
    expect(expandedBounds.y).toBeLessThan(baselineBounds.y);
    expect(expandedBounds.width).toBeGreaterThan(baselineBounds.width);
    expect(expandedBounds.height).toBeGreaterThan(baselineBounds.height);
  });

  it("expands the lower edge while keeping boundary spacing based on the upper edge", () => {
    const bounds = calculateEffectiveBaseplate(
      [{ x: 30, y: 40, width: 20, height: 20, rotation: 0, shape: "circle" }],
      100,
      5,
      undefined,
      3,
    );

    expect(bounds.x).toBeCloseTo(11.8, 5);
    expect(bounds.y).toBeCloseTo(41.8, 5);
    expect(bounds.width).toBeCloseTo(36.4, 5);
    expect(bounds.height).toBeCloseTo(36.4, 5);
  });
});

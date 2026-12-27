import { describe, expect, it } from "vitest";
import { createSlotSpacingCheck, getEllipsePolygon, getSlotClearance, polygonsIntersect } from "@/lib/collision";
import type { FreeSlot } from "@/types/custom-tray";

describe("collision helpers", () => {
  const a: FreeSlot = {
    id: "a", shape: "ellipse", width: 60, height: 24, rotation: 33, x: 20, y: -25,
    profileExponent: 2.6, outerOffset: 0.25,
  };

  it("圆和旋转椭圆按成品直径与法向外扩判距，接触不算重叠", () => {
    const angle = a.rotation * Math.PI / 180;
    const at = (gap: number): FreeSlot => ({
      id: "b", shape: "circle", width: 20, height: 20, slotWidth: 21, rotation: 19,
      x: a.x + Math.cos(angle) * (30 + 0.25 + 10.5 + gap),
      y: a.y + Math.sin(angle) * (30 + 0.25 + 10.5 + gap),
    });
    const conflicts = createSlotSpacingCheck();
    expect(getSlotClearance(a, at(3.75))).toBeCloseTo(3.75, 7);
    expect(conflicts(a, at(0), 0)).toBe(false);
    expect(conflicts(a, at(-0.001), 0)).toBe(true);
    expect(getSlotClearance(a, at(-0.001))).toBe("overlap");
    expect(getSlotClearance(a, { ...a })).toBe("overlap");
    expect(getSlotClearance(a, { ...a, profileExponent: 0.8 })).toBeNull();
  });

  it.each([2, 2.1, 2.6, 4])("与独立的高密度轮廓切点对照，指数 %s", profileExponent => {
    const b = { ...a, id: "b", width: 32, height: 14, rotation: -71, profileExponent, outerOffset: 0.4 };
    const angle = 1.35, nx = Math.cos(angle), ny = Math.sin(angle);
    function extreme(slot: FreeSlot) {
      const points = getEllipsePolygon(0, 0, slot.width, slot.height, slot.rotation,
        slot.outerOffset, 16384, slot.profileExponent, "ellipse");
      return points.reduce((p, q) => p.x * nx + p.y * ny > q.x * nx + q.y * ny ? p : q);
    }
    const p = extreme(a), q = extreme(b);
    const moved = { ...b, x: a.x + p.x + q.x + 5 * nx, y: a.y + p.y + q.y + 5 * ny };
    expect(getSlotClearance(a, moved)).toBeCloseTo(5, 4);
    expect(getSlotClearance(moved, a)).toBeCloseTo(5, 4);
    const check = createSlotSpacingCheck();
    expect(check(a, moved, 4.999)).toBe(false);
    expect(check(moved, a, 5.001)).toBe(true);
  });

  it("批量检测保留的多边形不会被后续四次采样覆盖", () => {
    const first = getEllipsePolygon(0, 0, 20, 20, 0);
    for (let i = 1; i <= 4; i++) getEllipsePolygon(i * 50, 0, 20, 20, 0);
    expect(first[0]).toEqual({ x: 10, y: 0 });
  });

  it("builds ellipse polygons with the requested step count", () => {
    const polygon = getEllipsePolygon(10, 20, 30, 10, 0, 2, 8);

    expect(polygon).toHaveLength(8);
    expect(polygon[0].x).toBeCloseTo(27, 5);
    expect(polygon[0].y).toBeCloseTo(20, 5);
  });

  it("detects overlap and treats only touching edges as non-intersecting", () => {
    const overlappingA = getEllipsePolygon(0, 0, 20, 20, 0);
    const overlappingB = getEllipsePolygon(15, 0, 20, 20, 0);
    const touching = getEllipsePolygon(20.4, 0, 20, 20, 0);
    const distant = getEllipsePolygon(40, 0, 20, 20, 0);

    expect(polygonsIntersect(overlappingA, overlappingB)).toBe(true);
    expect(polygonsIntersect(overlappingA, touching)).toBe(false);
    expect(polygonsIntersect(overlappingA, distant)).toBe(false);
  });

  it("accounts for rotation and optional margin expansion", () => {
    const rotated = getEllipsePolygon(0, 0, 20, 10, 45, 0, 16);
    const expanded = getEllipsePolygon(0, 0, 20, 10, 45, 5, 16);

    const rotatedMaxRadius = Math.max(
      ...rotated.map((point) => Math.hypot(point.x, point.y)),
    );
    const expandedMaxRadius = Math.max(
      ...expanded.map((point) => Math.hypot(point.x, point.y)),
    );

    expect(expandedMaxRadius).toBeGreaterThan(rotatedMaxRadius);
  });
});

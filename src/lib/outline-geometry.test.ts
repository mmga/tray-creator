import { describe, expect, it, vi } from "vitest";
import { geometries, primitives, transforms } from "@jscad/modeling";
import { generateOutlineGeom2, unionOutlineCircles, type OutlineCircle } from "@/lib/outline-geometry";
import { unionGeom2Parts } from "@/lib/footprint-boolean";

const { geom2 } = geometries;

  it("平滑保留同组中独立的圆底板和另一侧原有的双槽外缘", () => {
    const pair = [{ cx: 40, cy: 0, rOuter: 15.8 }, { cx: 70, cy: 0, rOuter: 15.8 }];
    const solo = { cx: 0, cy: 0, rOuter: 15.8 };
    const shape = generateOutlineGeom2([solo, ...pair], 1)!;
    const rings = geom2.toOutlines(shape);
    expect(rings).toHaveLength(2);
    const connected = rings.find(ring => ring[0][0] > 20)!;
    const expected = geom2.toOutlines(generateOutlineGeom2(pair, 1)!)[0];
    expect(connected).toHaveLength(expected.length);
    expect(Math.max(...connected.map(([x, y]) =>
      Math.min(...expected.map(([a, b]) => Math.hypot(x - a, y - b))),
    ))).toBeLessThan(0.0001);
  });

describe("outline geometry", () => {
  it.each([[0, 8192], [60, 1e6]])("复用采样圆后仍先平移再量化，外扩 %s，精度 %s", (offset, scale) => {
    const circles = [
      { cx: -17.0000005, cy: 0.25, rOuter: 12.8 },
      { cx: 6.3, cy: 2.9, rOuter: 12.8 },
      { cx: 47.1, cy: 0, rOuter: 16.3 },
    ];
    const parts = circles.map(({ cx, cy, rOuter }) =>
      transforms.translate([cx, cy], primitives.circle({ radius: rOuter + offset, segments: 128 })));
    const expected = unionGeom2Parts(parts, scale);
    const actual = unionOutlineCircles(circles, 128, offset, scale);
    expect(geom2.toSides(actual)).toEqual(geom2.toSides(expected));
  });

  it.each([0, 30])("纯圆槽在 %i mm 平滑半径下细分外侧圆弧", smoothingRadius => {
    const radius = 40;
    const geometry = generateOutlineGeom2([
      { cx: 0, cy: 0, rOuter: radius },
      { cx: 70, cy: 0, rOuter: radius },
    ], smoothingRadius);
    expect(geometry).not.toBeNull();
    const outline = geom2.toOutlines(geometry!)[0];
    const errors = outline.flatMap(([x, y], i) => {
      const [nextX, nextY] = outline[(i + 1) % outline.length];
      if (x >= -20 || nextX >= -20) return [];
      return [Math.abs(radius - Math.hypot((x + nextX) / 2, (y + nextY) / 2))];
    });
    expect(errors.length).toBeGreaterThan(20);
    expect(Math.max(...errors)).toBeLessThan(0.026);
  });

  it.each([
    { radius: 56, circles: [[135.1, 21.1, 18.55], [159.3, 18.9, 16.8], [183.4, 20, 20.3]] },
    { radius: 90, circles: [[45, 50, 17.8], [85, 53.7, 17.8], [125, 50, 17.8]] },
  ])("平滑半径 $radius 时被第三个圆覆盖的交点不会拉出尖峰", ({ radius, circles }) => {
    const inputs = circles.map(([cx, cy, rOuter]) => ({ cx, cy, rOuter }));
    const outline = geom2.toOutlines(generateOutlineGeom2(inputs, radius)!)[0];
    const lower = Math.min(...inputs.map(c => c.cy - c.rOuter));
    const upper = Math.max(...inputs.map(c => c.cy + c.rOuter));
    expect(Math.min(...outline.map(([, y]) => y))).toBeCloseTo(lower, 1);
    expect(Math.max(...outline.map(([, y]) => y))).toBeCloseTo(upper, 1);
  });

  it("falls back to the unsmoothed union when inset collapses", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const geom = generateOutlineGeom2([{ cx: 0, cy: 0, rOuter: 0.2 }], 4, 32);

    expect(geom).not.toBeNull();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(String(warnSpy.mock.calls[0]?.[0])).toContain("Inset collapsed");

    const outlines = geom2.toOutlines(geom!);
    const distances = outlines[0].map(([x, y]) => Math.hypot(x, y));
    expect(Math.max(...distances)).toBeLessThan(0.25);

    warnSpy.mockRestore();
  });

  it("repairs sub-tolerance cracks left by circle union before extracting outlines", () => {
    const circles: OutlineCircle[] = [
      { cx: 15, cy: 21.7, rOuter: 40.2 },
      { cx: 150.5, cy: 87.1, rOuter: 40.2 },
      { cx: 49.6, cy: -19.7, rOuter: 12.7 },
      { cx: 104.2, cy: -10.9, rOuter: 20.2 },
      { cx: 117.8, cy: 39.5, rOuter: 30.2 },
    ];

    const outline = generateOutlineGeom2(circles, 25.6, 64);

    expect(outline).not.toBeNull();
    expect(() => geom2.toOutlines(outline!)).not.toThrow();
  });

});

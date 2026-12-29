import { expect, it } from "vitest";
import { getEllipseBoundingBox } from "@/lib/canvas-slot-geometry";
import { RENDER_CONFIG } from "@/lib/config";
import { circleFitsMaterialEdges, sampleSlotProfilePoints } from "@/lib/slot-profile-geometry";
import { getStorageSteppedSlotBounds } from "@/lib/storage-stepped-plan";

it("远边仍参与内外环判断，临界孔壁保留原容差", () => {
  const edges = [20, 5].flatMap(size => {
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => ({ x: x * size, y: y * size }));
    return corners.map((a, i) => [a, corners[(i + 1) % 4]] as const);
  });
  expect(circleFitsMaterialEdges(edges, 0, 0, 1)).toBe(false);
  expect(circleFitsMaterialEdges(edges, -10, 0, 1)).toBe(true);
  expect(circleFitsMaterialEdges(edges, -30, 0, 1)).toBe(false);
  expect(circleFitsMaterialEdges(edges, 7, 0, 2.0000005)).toBe(true);
  expect(circleFitsMaterialEdges(edges, 7, 0, 2.000002)).toBe(false);
  expect(circleFitsMaterialEdges(edges, 6, 6, Math.SQRT2 + 0.001)).toBe(false);
});

it.each([0.8, 1, 1.0001, 1.2, 2, 2.05, 2.6, 4, 8])(
  "指数 %s 的画布和收纳边界与完整采样逐项相等",
  (p) => {
    const width = 73.4, height = 21.6;
    for (const rotation of [-90, -38.2, 0, 45, 90.000001, 233, 719]) {
      const angle = rotation * Math.PI / 180;
      const cos = Math.cos(angle), sin = Math.sin(angle);
      for (const offset of [-0.1, 0, 0.35]) {
        function bounds(steps: number, cx = 0, cy = 0) {
          const points = sampleSlotProfilePoints(width, height, "ellipse", offset, steps, p);
          const xs = points.map(({ x, y }) => cx + x * cos - y * sin);
          const ys = points.map(({ x, y }) => cy + x * sin + y * cos);
          return {
            minX: Math.min(...xs), maxX: Math.max(...xs),
            minY: Math.min(...ys), maxY: Math.max(...ys),
          };
        }
        const b = bounds(RENDER_CONFIG.cylinderSegments);
        expect(getEllipseBoundingBox(width, height, rotation, "ellipse", p, offset)).toEqual({
          halfW: Math.max(-b.minX, b.maxX), halfH: Math.max(-b.minY, b.maxY),
        });
        expect(getStorageSteppedSlotBounds({
          id: "a", shape: "ellipse", x: 32.8, y: 68.3, rotation, width, height,
          profileExponent: p, outerOffset: offset,
        })).toEqual(bounds(720, 32.8, 68.3));
      }
    }
  },
);

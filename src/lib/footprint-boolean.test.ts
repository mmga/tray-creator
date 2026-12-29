import { geometries, primitives, transforms } from "@jscad/modeling";
import { describe, expect, it, vi } from "vitest";
import { footprintOutlines } from "./footprint-boolean";

const { geom2 } = geometries;
const concave = geom2.fromPoints([[0, 0], [4, 0], [2, 1], [4, 4], [0, 4]]);
const edges = geom2.toSides(concave);

describe("底板轮廓提取", () => {
  it("有序单环直接保留变换、绕序和起点", () => {
    const toOutlines = geom2.toOutlines;
    const classic = vi.spyOn(geom2, "toOutlines");
    try {
      for (const shape of [
        geom2.create(),
        transforms.translate([0.25, -12], transforms.rotateZ(0.3, primitives.circle())),
        concave,
        geom2.reverse(concave),
      ]) {
        expect(footprintOutlines(shape)).toEqual(toOutlines(shape));
      }
      expect(classic).not.toHaveBeenCalled();
    } finally {
      classic.mockRestore();
    }
  });

  it("乱序边、带孔多环和在顶点相接的两环保持原拆环结果", () => {
    for (const shape of [
      geom2.create([edges[1], edges[0], ...edges.slice(2)]),
      geom2.create([
        ...geom2.toSides(primitives.square({ size: 3 })),
        ...geom2.toSides(geom2.reverse(primitives.square({ size: 1 }))),
      ]),
      geom2.fromPoints([[0, 0], [1, 0], [0, 1], [0, 0], [-1, 0], [0, -1]]),
    ]) {
      expect(footprintOutlines(shape)).toEqual(geom2.toOutlines(shape));
    }
  });

  it("断边继续抛出原错误供上层修复微缝", () => {
    expect(() => footprintOutlines(geom2.create(edges.slice(1)))).toThrow("geometry is not closed at vertex");
  });
});

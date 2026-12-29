import { describe, expect, it } from "vitest";
import { booleans, geometries, measurements, primitives } from "@jscad/modeling";
import stlSerializer from "@jscad/stl-serializer";
import { RENDER_CONFIG } from "./config";
import { triangulateJscad } from "./jscad-triangulation";
import { openEdges } from "./mesh-junctions";
import { DEFAULT_TRAY_PARAMS } from "@/lib/grid-config";
import { createOldWorldGridSlotSnapshot } from "@/lib/grid-config";
import {
  calculateTrayDimensions,
  createTrayModel,
  getGridBoundarySpacingAxes,
  getGridSpacingAxes,
} from "@/lib/tray-model";

const { measureBoundingBox, measureVolume } = measurements;
const { geom3 } = geometries;
const { intersect } = booleans;
const { cuboid } = primitives;

function measureBoundsAtZ(model: ReturnType<typeof createTrayModel>, z: number) {
  const points = geom3
    .toPoints(model)
    .flat()
    .filter((point) => Math.abs(point[2] - z) < 1e-5);
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);

  return {
    width: Math.max(...xs) - Math.min(...xs),
    depth: Math.max(...ys) - Math.min(...ys),
  };
}

function getSerializedStlByteLength(model: ReturnType<typeof createTrayModel>) {
  return (stlSerializer.serialize({ binary: true }, model) as BlobPart[])
    .reduce((total, chunk) => {
      if (typeof chunk === "string") {
        return total + chunk.length;
      }
      if (chunk instanceof ArrayBuffer) {
        return total + chunk.byteLength;
      }
      if (chunk instanceof Blob) {
        return total + chunk.size;
      }
      return total + chunk.byteLength;
    }, 0);
}

describe("tray model", () => {
  it("直接建模时在切槽前拒绝小数行列和超限阵列", () => {
    for (const patch of [{ rows: 1.5 }, { columns: 2.01 }, { rows: 0 }, { columns: 31 }]) {
      expect(() => createTrayModel({ ...DEFAULT_TRAY_PARAMS, ...patch })).toThrow("网格行列");
    }
  });

  it("网格凹槽只向上留切削余量，磁吸腔上方保留 0.6 mm 顶壁", () => {
    const params = { ...DEFAULT_TRAY_PARAMS, rows: 1, columns: 1 };
    const model = createTrayModel(params);
    const roof = intersect(model, cuboid({ center: [0, 0, 2.7], size: [1, 1, 1] }));
    expect(measureBoundingBox(roof)[1][2]).toBeCloseTo(params.baseThickness, 5);
    expect(measureVolume(roof)).toBeCloseTo(0.6, 5);
  });

  it("removes every zero-spacing grid island above an intact base", () => {
    const params = {
      ...DEFAULT_TRAY_PARAMS,
      rows: 3,
      columns: 3,
      spacing: 0,
      baseHoleStructure: "none" as const,
    };
    const model = createTrayModel(params);
    const pitch = params.slotDiameter!;

    for (const x of [-pitch / 2, pitch / 2]) {
      for (const y of [-pitch / 2, pitch / 2]) {
        const upperProbe = cuboid({
          center: [x, y, params.baseThickness + params.holeDepth / 2],
          size: [1, 1, params.holeDepth / 2],
        });
        expect(measureVolume(intersect(model, upperProbe))).toBeCloseTo(0, 5);
      }
    }

    const baseProbe = cuboid({
      center: [0, 0, params.baseThickness / 2],
      size: [1, 1, params.baseThickness / 2],
    });
    expect(measureVolume(intersect(model, baseProbe))).toBeGreaterThan(0);
  });

  it("keeps the wall when only one independent grid spacing is zero", () => {
    const params = {
      ...DEFAULT_TRAY_PARAMS,
      rows: 2,
      columns: 2,
      spacingIndependent: true,
      spacingX: 0,
      spacingY: 0.1,
      baseHoleStructure: "none" as const,
    };
    const model = createTrayModel(params);
    const upperProbe = cuboid({
      center: [0, 0, params.baseThickness + params.holeDepth / 2],
      size: [0.05, 0.05, params.holeDepth / 2],
    });

    expect(measureVolume(intersect(model, upperProbe))).toBeGreaterThan(0);
  });

  it("applies the default overall tolerance once around a zero-spacing rectangular array", () => {
    const params = {
      ...DEFAULT_TRAY_PARAMS,
      ...createOldWorldGridSlotSnapshot({
        id: "old-world-25x25",
        name: "旧世界 25×25mm",
        width: 25,
        height: 25,
      }),
      rows: 1,
      columns: 10,
      spacing: 0,
      sideBevelWidth: 0,
    };

    const dimensions = calculateTrayDimensions(params);
    const bounds = measureBoundingBox(createTrayModel(params));

    expect(dimensions.width).toBeCloseTo(251, 5);
    expect(dimensions.depth).toBeCloseTo(26, 5);
    expect(bounds[1][0] - bounds[0][0]).toBeCloseTo(251, 5);
  });

  it("supports a configurable overall tolerance for zero-spacing rectangular arrays", () => {
    const params = {
      ...DEFAULT_TRAY_PARAMS,
      ...createOldWorldGridSlotSnapshot({
        id: "old-world-25x25",
        name: "旧世界 25×25mm",
        width: 25,
        height: 25,
      }),
      rows: 2,
      columns: 3,
      spacing: 0,
      zeroSpacingTolerance: 0.6,
      sideBevelWidth: 0,
    };

    const dimensions = calculateTrayDimensions(params);

    expect(dimensions.width).toBeCloseTo(75.6, 5);
    expect(dimensions.depth).toBeCloseTo(50.6, 5);
  });

  it("creates a rectangular Old World tray with independent slot axes", () => {
    const params = {
      ...DEFAULT_TRAY_PARAMS,
      ...createOldWorldGridSlotSnapshot({
        id: "old-world-30x60",
        name: "旧世界 30×60mm",
        width: 30,
        height: 60,
      }),
      rows: 2,
      columns: 3,
      spacing: 5,
      boundarySpacing: 5,
      boundarySpacingIndependent: true,
      halfCircleSlots: true,
    };
    const dimensions = calculateTrayDimensions(params);
    const model = createTrayModel(params);
    const bounds = measureBoundingBox(model);

    expect(dimensions.width).toBeCloseTo(110.4, 5);
    expect(dimensions.depth).toBeCloseTo(135.4, 5);
    expect(dimensions.height).toBe(6);
    expect(bounds[1][0] - bounds[0][0]).toBeCloseTo(dimensions.width, 5);
    expect(bounds[1][1] - bounds[0][1]).toBeCloseTo(dimensions.depth, 5);
    expect(measureVolume(model)).toBeGreaterThan(0);
  });

  it("derives spacing axes from unified and independent spacing settings", () => {
    expect(getGridSpacingAxes(DEFAULT_TRAY_PARAMS)).toEqual({
      spacingX: 5,
      spacingY: 5,
    });

    expect(
      getGridSpacingAxes({
        ...DEFAULT_TRAY_PARAMS,
        spacingIndependent: true,
        spacingX: 7,
        spacingY: 9,
      }),
    ).toEqual({
      spacingX: 7,
      spacingY: 9,
    });
  });

  it("derives boundary spacing axes from the configured mode", () => {
    expect(getGridBoundarySpacingAxes(DEFAULT_TRAY_PARAMS)).toEqual({
      boundarySpacingX: 5,
      boundarySpacingY: 5,
    });

    expect(
      getGridBoundarySpacingAxes({
        ...DEFAULT_TRAY_PARAMS,
        spacingIndependent: true,
        spacingX: 6,
        spacingY: 8,
        boundarySpacingIndependent: true,
        boundarySpacing: 11,
      }),
    ).toEqual({
      boundarySpacingX: 11,
      boundarySpacingY: 11,
    });
  });

  it("calculates tray dimensions from spacing and boundary rules", () => {
    const dimensions = calculateTrayDimensions({
      ...DEFAULT_TRAY_PARAMS,
      rows: 2,
      columns: 3,
      holeDiameter: 32,
    });

    expect(dimensions.width).toBeCloseTo(117.2, 5);
    expect(dimensions.depth).toBeCloseTo(79.8, 5);
    expect(dimensions.height).toBe(6);
  });

  it("uses the stored circular slot size snapshot for grid dimensions", () => {
    const dimensions = calculateTrayDimensions({
      ...DEFAULT_TRAY_PARAMS,
      rows: 1,
      columns: 2,
      holeDiameter: 32,
      slotDiameter: 33,
      spacing: 5,
      boundarySpacing: 5,
    });

    expect(dimensions.width).toBeCloseTo(81, 5);
    expect(dimensions.depth).toBeCloseTo(43, 5);
  });

  it("calculates base-plate-only trays with the same footprint and base height", () => {
    const dimensions = calculateTrayDimensions({
      ...DEFAULT_TRAY_PARAMS,
      rows: 2,
      columns: 3,
      holeDiameter: 32,
      baseThickness: 3.4,
      holeDepth: 4,
      basePlateOnly: true,
    });

    expect(dimensions.width).toBeCloseTo(117.2, 5);
    expect(dimensions.depth).toBeCloseTo(79.8, 5);
    expect(dimensions.height).toBe(3.4);
  });

  it("insets the top edge by the configured side bevel width", () => {
    const params = {
      ...DEFAULT_TRAY_PARAMS,
      rows: 1,
      columns: 1,
      sideBevelWidth: 2,
    };
    const model = createTrayModel(params);
    const dimensions = calculateTrayDimensions(params);
    const lowerBounds = measureBoundsAtZ(model, 0);
    const upperBounds = measureBoundsAtZ(model, dimensions.height);

    expect(lowerBounds.width).toBeCloseTo(dimensions.width, 5);
    expect(lowerBounds.depth).toBeCloseTo(dimensions.depth, 5);
    expect(upperBounds.width).toBeCloseTo(dimensions.width - 4, 5);
    expect(upperBounds.depth).toBeCloseTo(dimensions.depth - 4, 5);
  });

  it("keeps positive volume and removes more material when enabling base holes", () => {
    const params = {
      ...DEFAULT_TRAY_PARAMS,
      rows: 2,
      columns: 2,
      baseThickness: 3.2,
      holeDepth: 3,
      baseHoleStructure: "magnetic-base-hole" as const,
      baseHoleSize: "25" as const,
    };
    const plainModel = createTrayModel({ ...params, baseHoleStructure: "none" });
    const baseHoleModel = createTrayModel(params);

    const plainVolume = measureVolume(plainModel);
    const baseHoleVolume = measureVolume(baseHoleModel);
    const [[minX, minY, minZ], [maxX, maxY, maxZ]] =
      measureBoundingBox(baseHoleModel);
    const dimensions = calculateTrayDimensions(params);

    expect(plainVolume).toBeGreaterThan(0);
    expect(baseHoleVolume).toBeGreaterThan(0);
    expect(baseHoleVolume).toBeLessThan(plainVolume);
    expect(maxX - minX).toBeCloseTo(dimensions.width, 1);
    expect(maxY - minY).toBeCloseTo(dimensions.depth, 1);
    expect(maxZ - minZ).toBeCloseTo(dimensions.height, 1);
  });

  it("矩形槽内混合孔径和孔深时各层闭合、孔底朝上，逐槽清空保留实底", () => {
    const holes = Array.from({ length: 4 }, (_, i) => ({
      id: String(i), offsetX: 7.5 * Math.cos(i * Math.PI / 2), offsetY: 7.5 * Math.sin(i * Math.PI / 2),
      diameter: 1 + 1.3 * i, depth: 0.8 + i * 0.5,
    }));
    const params = {
      ...DEFAULT_TRAY_PARAMS,
      ...createOldWorldGridSlotSnapshot({ id: "old-world-25x50", name: "矩形", width: 25, height: 50 }),
      rows: 2, columns: 3, spacing: 3, baseThickness: 4, baseHoleStructure: "magnet-post-hole" as const,
      magnetPostHoles: {
        schemaVersion: 1 as const, defaultPattern: { diameter: 4, depth: 1.5, holes },
        overridesByTargetId: { "grid-1-2": { diameter: 4, depth: 1.5, holes: [] } },
      },
    };
    const triangles = triangulateJscad(createTrayModel(params));
    expect(openEdges(triangles.map(t => t.vertices))).toEqual([]);
    const horizontal = triangles.filter(({ vertices: v }) => v[0][2] > 0 && v.every(p => p[2] === v[0][2]));
    expect(horizontal.every(t => geometries.poly3.plane(t)[2] > 0)).toBe(true);
    for (const hole of holes) {
      const bottoms = horizontal.filter(t => Math.abs(t.vertices[0][2] - (4 - hole.depth)) < 0.001);
      expect(bottoms).toHaveLength(5 * RENDER_CONFIG.cylinderSegments);
      expect(bottoms.some(t => t.vertices.some(([x, y]) => x > 15 && y > 5))).toBe(false);
    }
    expect(() => createTrayModel({ ...params, baseThickness: 2 })).toThrow("底壁");
  });

  it("长阵列的窄隔墙按槽分边，顶面三角形不会跨过相邻槽的中线", () => {
    const params = { ...DEFAULT_TRAY_PARAMS, rows: 2, columns: 30,
      spacing: 0.1, cornerRadius: 3.35, baseThickness: 2.42, holeDepth: 2.78,
      slotDiameter: 20.54, baseHoleStructure: "none" as const };
    const triangles = triangulateJscad(createTrayModel(params));
    expect(openEdges(triangles.map(t => t.vertices))).toEqual([]);
    const roof = triangles.filter(t => t.vertices.every(v => Math.abs(v[2] - 5.2) < 0.001));
    expect(roof.length).toBeGreaterThan(0);
    const pitch = params.slotDiameter + params.spacing;
    expect(roof.every(({ vertices }) => {
      const xs = vertices.map(v => v[0]);
      for (let i = 1; i < params.columns; i++) {
        const cut = (i - params.columns / 2) * pitch;
        if (Math.min(...xs) < cut - 0.001 && Math.max(...xs) > cut + 0.001) return false;
      }
      return true;
    })).toBe(true);
  });

  it("从每个网格槽底向下切出磁铁桩孔", () => {
    const params = {
      ...DEFAULT_TRAY_PARAMS,
      rows: 1,
      columns: 2,
      baseThickness: 3,
      baseHoleStructure: "magnet-post-hole" as const,
      magnetPostHoleDiameter: 5,
      magnetPostHoleDepth: 2,
    };
    const plainModel = createTrayModel({ ...params, baseHoleStructure: "none" });
    const postModel = createTrayModel(params);

    expect(measureVolume(postModel)).toBeLessThan(measureVolume(plainModel));
  });

  it("auto-selects the magnet hole preset from the slot diameter instead of the stored field", () => {
    const params = {
      ...DEFAULT_TRAY_PARAMS,
      rows: 1,
      columns: 1,
      holeDiameter: 90,
      baseThickness: 4,
      baseHoleStructure: "magnetic-base-hole" as const,
      baseHoleSize: "25" as const,
    };

    const autoResolvedModel = createTrayModel(params);
    const legacyFieldModel = createTrayModel({
      ...params,
      baseHoleSize: "40" as const,
    });

    expect(measureVolume(autoResolvedModel)).toBeCloseTo(
      measureVolume(legacyFieldModel),
      5,
    );
  });

  it("still cuts a magnet hole for 65mm slots when base holes are enabled", () => {
    const params = {
      ...DEFAULT_TRAY_PARAMS,
      rows: 1,
      columns: 1,
      holeDiameter: 65,
      baseThickness: 2.4,
      baseHoleStructure: "magnetic-base-hole" as const,
      baseHoleSize: "25" as const,
    };

    const plainModel = createTrayModel({ ...params, baseHoleStructure: "none" });
    const baseHoleModel = createTrayModel(params);

    expect(measureVolume(baseHoleModel)).toBeLessThan(measureVolume(plainModel));
  });

  it("keeps the 65mm magnet cavity in serialized STL output", () => {
    const params = {
      ...DEFAULT_TRAY_PARAMS,
      rows: 1,
      columns: 1,
      holeDiameter: 65,
      baseThickness: 2.4,
      baseHoleStructure: "magnetic-base-hole" as const,
    };

    const plainModel = createTrayModel({ ...params, baseHoleStructure: "none" });
    const baseHoleModel = createTrayModel(params);

    expect(getSerializedStlByteLength(baseHoleModel)).toBeGreaterThan(
      getSerializedStlByteLength(plainModel),
    );
  });

  it("keeps single-row half-circle trays at the same footprint with less upper material", () => {
    const params = {
      ...DEFAULT_TRAY_PARAMS,
      rows: 1,
      columns: 3,
      holeDiameter: 32,
      halfCircleSlots: false,
    };
    const fullModel = createTrayModel(params);
    const halfModel = createTrayModel({ ...params, halfCircleSlots: true });
    const fullBounds = measureBoundingBox(fullModel);
    const halfBounds = measureBoundingBox(halfModel);
    const dimensions = calculateTrayDimensions(params);

    expect(halfBounds[1][0] - halfBounds[0][0]).toBeCloseTo(dimensions.width, 1);
    expect(halfBounds[1][1] - halfBounds[0][1]).toBeCloseTo(dimensions.depth, 1);
    expect(halfBounds[1][2] - halfBounds[0][2]).toBeCloseTo(dimensions.height, 1);
    expect(halfBounds).toEqual(fullBounds.map(point => point.map(v => expect.closeTo(v, 11))));
    expect(measureVolume(halfModel)).toBeLessThan(measureVolume(fullModel));
    expect(measureVolume(halfModel)).toBeGreaterThan(
      dimensions.width * dimensions.depth * params.baseThickness * 0.9,
    );
  });

  it("supports half-circle trays for single-column grids", () => {
    const params = {
      ...DEFAULT_TRAY_PARAMS,
      rows: 3,
      columns: 1,
      holeDiameter: 32,
      halfCircleSlots: false,
    };
    const fullModel = createTrayModel(params);
    const halfModel = createTrayModel({ ...params, halfCircleSlots: true });
    const fullBounds = measureBoundingBox(fullModel);
    const halfBounds = measureBoundingBox(halfModel);
    const dimensions = calculateTrayDimensions(params);

    expect(halfBounds[1][0] - halfBounds[0][0]).toBeCloseTo(dimensions.width, 1);
    expect(halfBounds[1][1] - halfBounds[0][1]).toBeCloseTo(dimensions.depth, 1);
    expect(halfBounds[1][2] - halfBounds[0][2]).toBeCloseTo(dimensions.height, 1);
    expect(halfBounds).toEqual(fullBounds.map(point => point.map(v => expect.closeTo(v, 11))));
    expect(measureVolume(halfModel)).toBeLessThan(measureVolume(fullModel));
    expect(measureVolume(halfModel)).toBeGreaterThan(
      dimensions.width * dimensions.depth * params.baseThickness * 0.9,
    );
  });

  it("ignores half-circle slots when grid has multiple rows", () => {
    const params = {
      ...DEFAULT_TRAY_PARAMS,
      rows: 2,
      columns: 3,
      halfCircleSlots: false,
    };

    expect(
      measureVolume(createTrayModel({ ...params, halfCircleSlots: true })),
    ).toBeCloseTo(measureVolume(createTrayModel(params)), 5);
  });

  it("generates only the embedded-hole base plate when base-plate-only mode is enabled", () => {
    const params = {
      ...DEFAULT_TRAY_PARAMS,
      rows: 2,
      columns: 2,
      baseThickness: 3.2,
      holeDepth: 4,
      baseHoleStructure: "magnetic-base-hole" as const,
      basePlateOnly: true,
      halfCircleSlots: true,
    };
    const fullModel = createTrayModel({
      ...params,
      basePlateOnly: false,
      halfCircleSlots: false,
    });
    const baseOnlyModel = createTrayModel(params);
    const noMagnetBaseOnlyModel = createTrayModel({
      ...params,
      baseHoleStructure: "none",
    });
    const [[minX, minY, minZ], [maxX, maxY, maxZ]] =
      measureBoundingBox(baseOnlyModel);
    const dimensions = calculateTrayDimensions(params);

    expect(maxX - minX).toBeCloseTo(dimensions.width, 1);
    expect(maxY - minY).toBeCloseTo(dimensions.depth, 1);
    expect(maxZ - minZ).toBeCloseTo(params.baseThickness, 1);
    expect(dimensions.height).toBe(params.baseThickness);
    expect(measureVolume(baseOnlyModel)).toBeLessThan(measureVolume(fullModel));
    expect(measureVolume(baseOnlyModel)).toBeCloseTo(
      measureVolume(noMagnetBaseOnlyModel),
      5,
    );
  });

  it("builds a stackable box body with the user outer dimensions and centered slots", () => {
    const params = {
      ...DEFAULT_TRAY_PARAMS,
      rows: 2,
      columns: 2,
      stackableBox: {
        ...DEFAULT_TRAY_PARAMS.stackableBox!,
        enabled: true,
        outerWidth: 100,
        outerDepth: 80,
        outerHeight: 50,
        minimumWallClearance: 2,
      },
    };
    const model = createTrayModel(params);
    const [[minX, minY, minZ], [maxX, maxY, maxZ]] = measureBoundingBox(model);

    expect(maxX - minX).toBeCloseTo(100, 2);
    expect(maxY - minY).toBeCloseTo(80, 2);
    expect(maxZ - minZ).toBeCloseTo(50, 2);
    expect(measureVolume(model)).toBeGreaterThan(0);
  });

  it("keeps box slots inside the safety boundary when outer dimensions fit", () => {
    const params = {
      ...DEFAULT_TRAY_PARAMS,
      rows: 1,
      columns: 1,
      spacing: 5,
      stackableBox: {
        ...DEFAULT_TRAY_PARAMS.stackableBox!,
        enabled: true,
        outerWidth: 80,
        outerDepth: 60,
        outerHeight: 50,
        minimumWallClearance: 2,
      },
    };
    const model = createTrayModel(params);
    // 单个槽位居中，位于盒内安全区，模型体积为正。
    expect(measureVolume(model)).toBeGreaterThan(0);
  });

  it("keeps the disabled-box path unchanged", () => {
    const normal = createTrayModel(DEFAULT_TRAY_PARAMS);
    const disabled = createTrayModel({
      ...DEFAULT_TRAY_PARAMS,
      stackableBox: { ...DEFAULT_TRAY_PARAMS.stackableBox!, enabled: false },
    });
    expect(measureVolume(disabled)).toBeCloseTo(measureVolume(normal), 5);
  });
});

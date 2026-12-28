import { describe, expect, it } from "vitest";
import {
  booleans,
  measurements,
  primitives,
  transforms,
} from "@jscad/modeling";
import {
  BASE_CONVERTER_DEFAULTS,
  ROUND_BASE_STANDARDS,
  SOURCE_BASE_STANDARDS,
  SQUARE_BASE_STANDARDS,
  TARGET_BASE_STANDARDS,
  createConversionGeometrySnapshot,
  normalizeBaseConverterParams,
  resolveBaseConverterGeometry,
} from "@/lib/base-converter-config";
import { createBaseConverterModel } from "@/lib/base-converter-model";
import { triangulateJscad } from "@/lib/jscad-triangulation";
import { openEdges } from "@/lib/mesh-junctions";
import { RENDER_CONFIG } from "@/lib/config";
import { prepareBaseConverterMagnetHoleApplication } from "@/lib/base-converter-magnet-hole-application";
import { getBaseConverterSTLFilename } from "@/lib/base-converter-model-service";

describe("base converter model", () => {
  it("先确认启用，再应用底盘孔位，并隔离其他底盘结构", () => {
    const params = { ...BASE_CONVERTER_DEFAULTS, floorThickness: 3 };
    const request = {
      targetIds: ["conversion"],
      operation: "replace" as const,
      updateDefault: true,
      pattern: { diameter: 4, depth: 2, holes: [{ id: "left", offsetX: -4.00001, offsetY: 0 }] },
    };
    expect(prepareBaseConverterMagnetHoleApplication(params, request)).toMatchObject({ status: "confirm" });
    const result = prepareBaseConverterMagnetHoleApplication(params, { ...request, confirmActivation: true });
    expect(result).toMatchObject({
      status: "ready", candidate: {
        magnetPostHolesEnabled: true,
        magnetPostHoles: { defaultPattern: { holes: [] }, overridesByTargetId: { conversion: request.pattern } },
      },
    });
    if (result.status !== "ready") throw new Error("底盘孔位应用失败");
    const plain = { ...result.candidate, generationKind: "plain" as const };
    expect(measurements.measureVolume(createBaseConverterModel(plain))).toBe(
      measurements.measureVolume(createBaseConverterModel({ ...plain, magnetPostHolesEnabled: false })),
    );
    expect(prepareBaseConverterMagnetHoleApplication(plain, request)).toMatchObject({ status: "invalid" });
  });

  it.each([0, 1.5].flatMap((bevel) =>
    [0.58, 0.596, 0.599, 0.6, 0.601].map((wall) => ({ bevel, wall })),
  ))("转换底盘按斜面 $bevel mm 的槽底外轮廓检查 $wall mm 桩孔侧壁", ({ bevel, wall }) => {
    const params = { ...BASE_CONVERTER_DEFAULTS, floorThickness: 3, sideBevelWidth: bevel };
    const floorRadius = 12.5 - bevel * params.floorThickness / (params.floorThickness + params.recessDepth);
    const offset = (floorRadius - (2.5 + wall) / Math.cos(Math.PI / RENDER_CONFIG.cylinderSegments)) / Math.SQRT2;
    const pattern = { diameter: 5, depth: 1.5, holes: [{ id: "p", offsetX: offset, offsetY: offset }] };
    const result = prepareBaseConverterMagnetHoleApplication(params, {
      targetIds: ["conversion"], operation: "replace", pattern, confirmActivation: true,
    });
    const create = () => createBaseConverterModel({
      ...params, magnetPostHolesEnabled: true,
      magnetPostHoles: { schemaVersion: 1, defaultPattern: pattern, overridesByTargetId: {} },
    });
    if (wall < 0.6) {
      expect(result).toMatchObject({ status: "invalid", message: expect.stringContaining("侧壁") });
      expect(create).toThrow("侧壁");
    } else {
      expect(result.status).toBe("ready");
      expect(create).not.toThrow();
    }
  });

  it("底盘预览按实际切孔顺序报告越界孔及六边贯穿孔冲突", () => {
    const params = { ...BASE_CONVERTER_DEFAULTS, floorThickness: 3 };
    const pattern = { diameter: 4, depth: 1, holes: [
      { id: "a", offsetX: 0, offsetY: 0 }, { id: "b", offsetX: 20, offsetY: 0 },
    ] };
    const request = { targetIds: ["conversion"], operation: "replace" as const, pattern };
    expect(prepareBaseConverterMagnetHoleApplication(params, request)).toMatchObject({
      status: "invalid", locations: [{ slotId: "conversion", holeNumber: 2 }],
    });
    const pushFit = {
      ...params, generationKind: "push-fit" as const,
      pushFitHexHole: { ...params.pushFitHexHole, offsetX: 0, offsetY: 0 },
    };
    expect(prepareBaseConverterMagnetHoleApplication(pushFit, { ...request, targetIds: ["push-fit"] })).toMatchObject({
      status: "invalid", locations: [{ slotId: "push-fit", holeNumber: 1 }],
      message: expect.stringContaining("六边贯穿孔"),
    });
  });

  it("转换凹槽支持偏心磁铁孔，空心顶板与六边贯穿孔按实际材料拒绝", () => {
    const layout = {
      schemaVersion: 1 as const,
      defaultPattern: { diameter: 4, depth: 0.5, holes: [{ id: "center", offsetX: 0, offsetY: 0 }] },
      overridesByTargetId: { conversion: { diameter: 4, depth: 2, holes: [
        { id: "left", offsetX: -4, offsetY: 0 },
        { id: "right", offsetX: 4, offsetY: 0, depth: 1 },
      ] } },
    };
    const params = { ...BASE_CONVERTER_DEFAULTS, floorThickness: 3,
      magnetPostHoles: layout, magnetPostHolesEnabled: true };
    const solid = createBaseConverterModel({ ...params, magnetPostHolesEnabled: false });
    const converted = createBaseConverterModel(params);
    expect(measurements.measureBoundingBox(converted)).toEqual(measurements.measureBoundingBox(solid));
    expect(measurements.measureVolume(solid) - measurements.measureVolume(converted)).toBeGreaterThan(36);
    const probe = (x: number, z: number) => measurements.measureVolume(booleans.intersect(
      converted, primitives.cuboid({ center: [x, 0, z], size: [0.2, 0.2, 0.02] }),
    ));
    expect(probe(-4, 1.5)).toBeLessThan(1e-6);
    expect(probe(4, 1.5)).toBeGreaterThan(0.0007);
    expect(() => createBaseConverterModel({ ...params, generationKind: "plain" })).toThrow("底壁");
    expect(() => createBaseConverterModel({
      ...params, generationKind: "push-fit",
      pushFitHexHole: { ...params.pushFitHexHole, offsetX: 0, offsetY: 0 },
    })).toThrow("六边贯穿孔");
  });
  it.each(ROUND_BASE_STANDARDS)(
    "leaves the center of the $name underside open",
    (standard) => {
    const geometry = createBaseConverterModel({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain",
      roundBaseStandardId: standard.standardId,
      roundBaseSnapshot: standard,
    });
    const undersideProbe = transforms.translate(
      [0, 0, 0.85],
      primitives.cylinder({ radius: 5, height: 1.3, segments: 32 }),
    );

    expect(measurements.measureVolume(
      booleans.intersect(geometry, undersideProbe),
    )).toBeCloseTo(0, 6);
    },
  );

  it.each(ROUND_BASE_STANDARDS)(
    "builds plain $name with its snapshotted diameter and height",
    (standard) => {
      const geometry = createBaseConverterModel({
        ...BASE_CONVERTER_DEFAULTS,
        generationKind: "plain",
        roundBaseStandardId: standard.standardId,
        roundBaseSnapshot: standard,
      });
      const [min, max] = measurements.measureBoundingBox(geometry);

      expect(max[0] - min[0]).toBeCloseTo(standard.nominalDiameter, 5);
      expect(max[1] - min[1]).toBeCloseTo(standard.nominalDiameter, 5);
      expect(max[2] - min[2]).toBeCloseTo(standard.height, 5);
    },
  );

  it("builds a through hex hole with a 2mm wall ending 1mm above the base", () => {
    const plain = createBaseConverterModel({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain",
    });
    const pushFit = createBaseConverterModel({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "push-fit",
      pushFitHexHole: { acrossFlats: 3.6, offsetX: 0, offsetY: 0 },
    });
    const [plainMin, plainMax] = measurements.measureBoundingBox(plain);
    const [pushFitMin, pushFitMax] = measurements.measureBoundingBox(pushFit);

    pushFitMin.forEach((value, index) => {
      expect(value).toBeCloseTo(plainMin[index], 8);
    });
    pushFitMax.forEach((value, index) => {
      expect(value).toBeCloseTo(plainMax[index], 8);
    });
    const throughHoleProbe = transforms.translate(
      [0, 0, 2],
      primitives.cylinder({ radius: 1, height: 4, segments: 32 }),
    );
    const extendedWallProbe = transforms.translate(
      [2.5, 0, 1.5],
      primitives.cylinder({ radius: 0.15, height: 0.5, segments: 16 }),
    );
    const belowWallProbe = transforms.translate(
      [2.5, 0, 0.5],
      primitives.cylinder({ radius: 0.15, height: 0.5, segments: 16 }),
    );

    expect(measurements.measureVolume(
      booleans.intersect(pushFit, throughHoleProbe),
    )).toBeCloseTo(0, 6);
    expect(measurements.measureVolume(
      booleans.intersect(pushFit, extendedWallProbe),
    )).toBeGreaterThan(0);
    expect(measurements.measureVolume(
      booleans.intersect(pushFit, belowWallProbe),
    )).toBeCloseTo(0, 6);
    expect(measurements.measureVolume(pushFit)).toBeGreaterThan(
      measurements.measureVolume(plain),
    );
  });

  it("clips an offset push-fit wall to the unchanged round-base footprint", () => {
    const plain = createBaseConverterModel({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain",
    });
    const pushFit = createBaseConverterModel({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "push-fit",
      pushFitHexHole: { acrossFlats: 3, offsetX: 10, offsetY: 0 },
    });

    const plainBounds = measurements.measureBoundingBox(plain).flat();
    const pushFitBounds = measurements.measureBoundingBox(pushFit).flat();
    pushFitBounds.forEach((value, index) => {
      expect(value).toBeCloseTo(plainBounds[index], 8);
    });
  });

  it("uses the editable top inset to taper a plain base", () => {
    const cylinder = createBaseConverterModel({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain",
      roundBaseSnapshot: {
        ...BASE_CONVERTER_DEFAULTS.roundBaseSnapshot,
        topInset: 0,
      },
    });
    const tapered = createBaseConverterModel({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain",
    });

    expect(measurements.measureVolume(tapered)).toBeLessThan(
      measurements.measureVolume(cylinder),
    );
    const taperedBounds = measurements.measureBoundingBox(tapered).flat();
    const cylinderBounds = measurements.measureBoundingBox(cylinder).flat();
    taperedBounds.forEach((value, index) => {
      expect(value).toBeCloseTo(cylinderBounds[index], 8);
    });
  });

  it("builds the selected target footprint and preserves the recess floor", () => {
    const geometry = createBaseConverterModel(BASE_CONVERTER_DEFAULTS);
    const [min, max] = measurements.measureBoundingBox(geometry);

    expect(max[0] - min[0]).toBeCloseTo(25, 1);
    expect(max[1] - min[1]).toBeCloseTo(25, 1);
    expect(max[2] - min[2]).toBeCloseTo(3.2, 2);
    expect(measurements.measureVolume(geometry)).toBeCloseTo(767.696165, 5);
  });

  it("70×105 mm 椭圆斜面与凹槽相切处的细接缝在预览阶段闭合", () => {
    const geometry = createBaseConverterModel(normalizeBaseConverterParams({
      sourceStandardId: "source-50x100", targetStandardId: "target-ellipse-70x105",
      floorThickness: 3, recessDepth: 2, conversionClearance: 0.2, sideBevelWidth: 1.8,
    }));
    const faces = triangulateJscad(geometry);
    expect(openEdges(faces.map((face) => face.vertices))).toEqual([]);
  });

  it("creates the reference 50x100 to 70x105 oval conversion", () => {
    const geometry = createBaseConverterModel({
      ...BASE_CONVERTER_DEFAULTS,
      sourceStandardId: "source-50x100",
      targetStandardId: "target-ellipse-70x105",
      geometrySnapshot: createConversionGeometrySnapshot(
        SOURCE_BASE_STANDARDS.find((item) => item.id === "source-50x100")!,
        TARGET_BASE_STANDARDS.find((item) => item.id === "target-ellipse-70x105")!,
      ),
    });
    const [min, max] = measurements.measureBoundingBox(geometry);

    expect(max[0] - min[0]).toBeCloseTo(70, 1);
    expect(max[1] - min[1]).toBeCloseTo(105, 1);
    expect(max[2] - min[2]).toBeCloseTo(3.2, 2);
    expect(measurements.measureVolume(geometry)).toBeCloseTo(10205.239049, 5);
  });

  it.each([
    [30, "target-circle-50", 50, 50],
    [60, "target-ellipse-70x105", 70, 105],
    [60, "target-rectangle-50x75", 50, 75],
  ])("可将 30×%i mm 原底盘转换为 %s", (sourceDepth, targetStandardId, targetWidth, targetDepth) => {
    const params = normalizeBaseConverterParams({
      sourceStandardId: `source-30x${sourceDepth}`,
      targetStandardId,
    });

    expect(resolveBaseConverterGeometry(params).recess).toMatchObject({
      width: 30.4,
      depth: sourceDepth + 0.4,
    });
    const geometry = createBaseConverterModel(params);
    const [min, max] = measurements.measureBoundingBox(geometry);
    expect(max[0] - min[0]).toBeCloseTo(targetWidth, 1);
    expect(max[1] - min[1]).toBeCloseTo(targetDepth, 1);
  });

  it("生成带侧面斜面的方形转换底盘，保留凹槽四周的直角壁", () => {
    const geometry = createBaseConverterModel(normalizeBaseConverterParams({
      sourceStandardId: "source-30x30",
      targetStandardId: "target-rectangle-40x40",
      sideBevelWidth: 2,
    }));
    const [min, max] = measurements.measureBoundingBox(geometry);
    expect(max[0] - min[0]).toBeCloseTo(40);
    expect(max[1] - min[1]).toBeCloseTo(40);

    const materialAt = (x: number, y: number) => measurements.measureVolume(booleans.intersect(
      geometry, primitives.cuboid({ center: [x, y, 2.8], size: [0.2, 0.2, 0.2] }),
    ));
    expect(materialAt(17, 17)).toBeCloseTo(0.008, 6);
    expect(materialAt(19, 19)).toBeCloseTo(0, 6);
    expect(materialAt(0, 0)).toBeCloseTo(0, 6);
  });

  it("creates a circular recess for round-to-round conversion", () => {
    const target = TARGET_BASE_STANDARDS.find((item) =>
      item.id === "target-circle-25")!;
    const roundSource = SOURCE_BASE_STANDARDS.find((item) =>
      item.id === "source-circle-20")!;
    const squareSource = SOURCE_BASE_STANDARDS.find((item) =>
      item.id === "source-20x20")!;
    const roundGeometry = createBaseConverterModel({
      ...BASE_CONVERTER_DEFAULTS,
      sourceStandardId: roundSource.id,
      geometrySnapshot: createConversionGeometrySnapshot(roundSource, target),
    });
    const squareGeometry = createBaseConverterModel({
      ...BASE_CONVERTER_DEFAULTS,
      sourceStandardId: squareSource.id,
      geometrySnapshot: createConversionGeometrySnapshot(squareSource, target),
    });

    expect(measurements.measureVolume(roundGeometry))
      .toBeGreaterThan(measurements.measureVolume(squareGeometry));
  });

  it("uses the target fullness exponent instead of a fixed ellipse", () => {
    const source = SOURCE_BASE_STANDARDS.find((item) => item.id === "source-20x20")!;
    const target = TARGET_BASE_STANDARDS.find((item) => item.id === "target-ellipse-35x60")!;
    const ellipseParams = {
      ...BASE_CONVERTER_DEFAULTS,
      sourceStandardId: source.id,
      targetStandardId: target.id,
      geometrySnapshot: {
        ...createConversionGeometrySnapshot(source, target),
        target: {
          ...createConversionGeometrySnapshot(source, target).target,
          profileExponent: 2,
        },
      },
    };
    const fullerParams = {
      ...ellipseParams,
      geometrySnapshot: {
        ...ellipseParams.geometrySnapshot,
        target: {
          ...ellipseParams.geometrySnapshot.target,
          profileExponent: 4,
        },
      },
    };

    expect(measurements.measureVolume(createBaseConverterModel(fullerParams)))
      .toBeGreaterThan(
        measurements.measureVolume(createBaseConverterModel(ellipseParams)),
      );
  });

  it("applies source corner radius and side bevel to the actual solid", () => {
    const source = SOURCE_BASE_STANDARDS.find((item) => item.id === "source-25x25")!;
    const target = TARGET_BASE_STANDARDS.find((item) => item.id === "target-circle-40")!;
    const squareParams = {
      ...BASE_CONVERTER_DEFAULTS,
      sourceStandardId: source.id,
      targetStandardId: target.id,
      geometrySnapshot: createConversionGeometrySnapshot(source, target),
    };
    const roundedParams = {
      ...squareParams,
      geometrySnapshot: {
        ...squareParams.geometrySnapshot,
        source: {
          ...squareParams.geometrySnapshot.source,
          cornerRadius: 5,
        },
      },
    };
    const beveledParams = {
      ...roundedParams,
      sideBevelWidth: 2,
    };
    const squareVolume = measurements.measureVolume(
      createBaseConverterModel(squareParams),
    );
    const roundedVolume = measurements.measureVolume(
      createBaseConverterModel(roundedParams),
    );
    const beveledVolume = measurements.measureVolume(
      createBaseConverterModel(beveledParams),
    );

    expect(roundedVolume).toBeGreaterThan(squareVolume);
    expect(beveledVolume).toBeLessThan(roundedVolume);
  });

  it("rejects incompatible axis dimensions before generating a solid", () => {
    const source = SOURCE_BASE_STANDARDS.find((item) => item.id === "source-50x100")!;
    const target = TARGET_BASE_STANDARDS.find((item) => item.id === "target-circle-50")!;

    expect(() =>
      createBaseConverterModel({
        ...BASE_CONVERTER_DEFAULTS,
        sourceStandardId: source.id,
        targetStandardId: target.id,
        geometrySnapshot: createConversionGeometrySnapshot(source, target),
      }),
    ).toThrow("源底座凹槽不小于目标底座");
  });

  it.each(SQUARE_BASE_STANDARDS)(
    "builds square $name with the preset footprint and an open underside",
    (standard) => {
      const geometry = createBaseConverterModel({
        ...BASE_CONVERTER_DEFAULTS,
        generationKind: "plain",
        plainBaseShape: "square",
        squareBaseStandardId: standard.standardId,
        squareBaseSnapshot: standard,
      });
      const [min, max] = measurements.measureBoundingBox(geometry);

      expect(max[0] - min[0]).toBeCloseTo(standard.width, 5);
      expect(max[1] - min[1]).toBeCloseTo(standard.depth, 5);
      expect(max[2] - min[2]).toBeCloseTo(standard.height, 5);

      const undersideProbe = transforms.translate(
        [0, 0, 0.85],
        primitives.cylinder({
          radius: Math.min(standard.width, standard.depth) / 4,
          height: 1.3,
          segments: 32,
        }),
      );
      expect(measurements.measureVolume(
        booleans.intersect(geometry, undersideProbe),
      )).toBeCloseTo(0, 6);
    },
  );

  it("tapers and rounds the square base from its editable profile", () => {
    const sharp = createBaseConverterModel({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain",
      plainBaseShape: "square",
      squareBaseSnapshot: {
        ...BASE_CONVERTER_DEFAULTS.squareBaseSnapshot,
        topInset: 0,
      },
    });
    const tapered = createBaseConverterModel({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain",
      plainBaseShape: "square",
    });
    const rounded = createBaseConverterModel({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain",
      plainBaseShape: "square",
      squareBaseSnapshot: {
        ...BASE_CONVERTER_DEFAULTS.squareBaseSnapshot,
        topInset: 0,
        cornerRadius: 4,
      },
    });

    expect(measurements.measureVolume(tapered)).toBeLessThan(
      measurements.measureVolume(sharp),
    );
    expect(measurements.measureVolume(rounded)).toBeLessThan(
      measurements.measureVolume(sharp),
    );
    const taperedBounds = measurements.measureBoundingBox(tapered).flat();
    const sharpBounds = measurements.measureBoundingBox(sharp).flat();
    taperedBounds.forEach((value, index) => {
      expect(value).toBeCloseTo(sharpBounds[index], 8);
    });
  });

  it("keeps the taper manifold when the top corner radius collapses to zero", () => {
    const geometry = createBaseConverterModel({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain",
      plainBaseShape: "square",
      squareBaseSnapshot: {
        ...BASE_CONVERTER_DEFAULTS.squareBaseSnapshot,
        cornerRadius: 1,
        topInset: 1.5,
      },
    });
    const [min, max] = measurements.measureBoundingBox(geometry);

    expect(max[0] - min[0]).toBeCloseTo(25, 5);
    expect(max[1] - min[1]).toBeCloseTo(25, 5);
    expect(max[2] - min[2]).toBeCloseTo(4, 5);
    // 顶面圆角归零时必须与底面保持同一剖面顶点数，否则实体体积会明显偏小
    expect(measurements.measureVolume(geometry)).toBeCloseTo(910.373832, 4);
  });

  it("uses a width-by-depth filename for square plain bases", () => {
    expect(getBaseConverterSTLFilename({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain",
      plainBaseShape: "square",
    })).toBe("base-square-25x25mm.stl");
    expect(getBaseConverterSTLFilename({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain",
      plainBaseShape: "square",
      squareBaseStandardId: "old-world-50x100",
      squareBaseSnapshot: SQUARE_BASE_STANDARDS.find(
        (standard) => standard.standardId === "old-world-50x100",
      )!,
    })).toBe("base-square-50x100mm.stl");
  });

  it("keeps the historical conversion STL filename", () => {
    expect(getBaseConverterSTLFilename(BASE_CONVERTER_DEFAULTS))
      .toBe("base-converter-20x20-to-circle-25.stl");
  });

  it("uses stable filenames for ordinary and offset push-fit bases", () => {
    expect(getBaseConverterSTLFilename({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain",
    })).toBe("base-plain-32mm.stl");
    expect(getBaseConverterSTLFilename({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "push-fit",
      pushFitHexHole: { acrossFlats: 3, offsetX: 1.2, offsetY: -0.8 },
    })).toBe("base-push-fit-32mm-hex-3mm-x1.2-y-0.8.stl");
  });
});

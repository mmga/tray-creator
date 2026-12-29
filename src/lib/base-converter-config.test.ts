import { describe, expect, it } from "vitest";
import {
  BASE_CONVERTER_DEFAULTS,
  ROUND_BASE_STANDARDS,
  SOURCE_BASE_STANDARDS,
  SQUARE_BASE_STANDARDS,
  TARGET_BASE_STANDARDS,
  createConversionGeometrySnapshot,
  getConversionRecessDimensions,
  getMaxBaseConverterSideBevelWidth,
  isBaseConversionCompatible,
  normalizeBaseConverterParams,
  validateBaseConverterParams,
} from "@/lib/base-converter-config";
import { OLD_WORLD_RECTANGULAR_PRESETS } from "@/lib/grid-config";
import type { SquareBaseProfileSnapshot } from "@/types/custom-tray";

describe("base converter config", () => {
  it("defines the five first-release round base standards", () => {
    expect(ROUND_BASE_STANDARDS).toEqual([
      { standardId: "round-25", name: "Ø25mm", nominalDiameter: 25, height: 4, topInset: 1.5 },
      { standardId: "round-28.5", name: "Ø28.5mm", nominalDiameter: 28.5, height: 4, topInset: 1.5 },
      { standardId: "round-32", name: "Ø32mm", nominalDiameter: 32, height: 4, topInset: 1.5 },
      { standardId: "round-40", name: "Ø40mm", nominalDiameter: 40, height: 4, topInset: 1.5 },
      { standardId: "round-50", name: "Ø50mm", nominalDiameter: 50, height: 4, topInset: 1.5 },
    ]);
  });

  it("uses the measured 32mm push-fit hole as the default preset", () => {
    expect(BASE_CONVERTER_DEFAULTS.pushFitHexHole).toEqual({
      acrossFlats: 3.6,
      offsetX: 7,
      offsetY: 5,
    });
  });

  it("defines independent source and target standard catalogs", () => {
    expect(SOURCE_BASE_STANDARDS.map((item) => item.name)).toEqual([
      "20 × 20mm", "25 × 25mm", "30 × 30mm", "40 × 40mm",
      "25 × 50mm", "30 × 60mm", "50 × 75mm", "50 × 100mm",
      "Ø20mm", "Ø25mm", "Ø28.5mm", "Ø32mm", "Ø40mm",
    ]);
    const roundedTargets = TARGET_BASE_STANDARDS.filter((item) => item.shape !== "rectangle");
    expect(roundedTargets.map((item) => item.name)).toEqual([
      "Ø25mm", "Ø28.5mm", "Ø32mm", "Ø40mm", "Ø50mm",
      "35 × 60mm", "42 × 75mm", "70 × 105mm",
    ]);
    expect(
      TARGET_BASE_STANDARDS
        .filter((item) => item.shape === "ellipse")
        .map((item) => item.profileExponent),
    ).toEqual([2.05, 2.08, 2.6]);
    expect(TARGET_BASE_STANDARDS.filter((item) => item.shape === "rectangle")
      .map(({ width, depth }) => [width, depth]))
      .toEqual(SQUARE_BASE_STANDARDS.map(({ width, depth }) => [width, depth]));
  });

  it("adds uniform clearance to dimensions and corner radius", () => {
    expect(getConversionRecessDimensions(SOURCE_BASE_STANDARDS[0])).toEqual({
      width: 20.4,
      depth: 20.4,
      cornerRadius: 0.2,
    });
  });

  it("snapshots circular source standards for round-to-round conversion", () => {
    const source = SOURCE_BASE_STANDARDS.find((item) =>
      item.id === "source-circle-20")!;
    const target = TARGET_BASE_STANDARDS.find((item) =>
      item.id === "target-circle-25")!;
    const snapshot = createConversionGeometrySnapshot(source, target);

    expect(snapshot.source).toMatchObject({
      standardId: "source-circle-20",
      shape: "circle",
      fitWidth: 20,
      fitDepth: 20,
    });
    expect(isBaseConversionCompatible(source, target)).toBe(true);
  });

  it("provides 28.5mm circular standards on both sides", () => {
    expect(SOURCE_BASE_STANDARDS).toContainEqual({
      id: "source-circle-28.5",
      name: "Ø28.5mm",
      shape: "circle",
      width: 28.5,
      depth: 28.5,
      cornerRadius: 0,
    });
    expect(TARGET_BASE_STANDARDS).toContainEqual({
      id: "target-circle-28.5",
      name: "Ø28.5mm",
      shape: "circle",
      width: 28.5,
      depth: 28.5,
      profileExponent: 2,
    });
  });

  it("limits the side bevel so the top recess keeps a wall", () => {
    const source = SOURCE_BASE_STANDARDS.find((item) =>
      item.id === "source-circle-20")!;
    const target = TARGET_BASE_STANDARDS.find((item) =>
      item.id === "target-circle-25")!;

    expect(getMaxBaseConverterSideBevelWidth(source, target)).toBeCloseTo(2.2);
    expect(validateBaseConverterParams({
      ...BASE_CONVERTER_DEFAULTS,
      sourceStandardId: source.id,
      targetStandardId: target.id,
      geometrySnapshot: createConversionGeometrySnapshot(source, target),
      sideBevelWidth: 2.3,
    })).toContain("顶面凹槽侧壁不足");
  });

  it("filters targets that cannot retain material on both axes", () => {
    const source = SOURCE_BASE_STANDARDS.find((item) => item.id === "source-50x100")!;
    expect(isBaseConversionCompatible(source, TARGET_BASE_STANDARDS[0])).toBe(false);
    const oval = TARGET_BASE_STANDARDS.find((item) => item.id === "target-ellipse-70x105")!;
    expect(isBaseConversionCompatible(source, oval)).toBe(true);
  });

  it("校验方形目标底盘的凹槽尺寸和斜面余量", () => {
    const sourceStandardId = "source-30x30";
    expect(validateBaseConverterParams(normalizeBaseConverterParams({
      sourceStandardId,
      targetStandardId: "target-rectangle-30x30",
    }))).toContain("源底座凹槽不小于目标底座");
    expect(validateBaseConverterParams(normalizeBaseConverterParams({
      sourceStandardId,
      targetStandardId: "target-rectangle-40x40",
      sideBevelWidth: 4.8,
    }))).toContain("顶面凹槽侧壁不足");
  });

  it("normalizes invalid ids but preserves a recognized incompatible pair", () => {
    const source = SOURCE_BASE_STANDARDS.find((item) => item.id === "source-50x100")!;
    const target = TARGET_BASE_STANDARDS.find((item) => item.id === "target-circle-25")!;
    const normalized = normalizeBaseConverterParams({
      sourceStandardId: "source-50x100",
      targetStandardId: "target-circle-25",
      geometrySnapshot: createConversionGeometrySnapshot(source, target),
      conversionClearance: 0.35,
      floorThickness: Number.NEGATIVE_INFINITY,
      recessDepth: Number.NaN,
      sideBevelWidth: 12,
    });

    expect(normalized).toEqual({
      generationKind: "conversion",
      plainBaseShape: "circle",
      roundBaseStandardId: "round-32",
      roundBaseSnapshot: BASE_CONVERTER_DEFAULTS.roundBaseSnapshot,
      squareBaseStandardId: "old-world-25x25",
      squareBaseSnapshot: BASE_CONVERTER_DEFAULTS.squareBaseSnapshot,
      pushFitHexHole: BASE_CONVERTER_DEFAULTS.pushFitHexHole,
      sourceStandardId: "source-50x100",
      targetStandardId: "target-circle-25",
      geometrySnapshot: createConversionGeometrySnapshot(source, target),
      conversionClearance: 0.35,
      floorThickness: BASE_CONVERTER_DEFAULTS.floorThickness,
      recessDepth: BASE_CONVERTER_DEFAULTS.recessDepth,
      sideBevelWidth: 12,
    });
  });

  it("部分参数缺少任一规格和快照时独立补齐默认值", () => {
    expect(normalizeBaseConverterParams({})).toEqual(BASE_CONVERTER_DEFAULTS);
    const params = normalizeBaseConverterParams({ sourceStandardId: "source-25x50" });
    expect(params.geometrySnapshot.source.fitDepth).toBe(50);
    expect(params.geometrySnapshot.target).toEqual(BASE_CONVERTER_DEFAULTS.geometrySnapshot.target);
  });

  it("目录已下架的规格仍按快照尺寸重复读取，主动换规格时才替换对应侧", () => {
    const geometrySnapshot = createConversionGeometrySnapshot(
      SOURCE_BASE_STANDARDS.find(({ id }) => id === "source-25x50")!,
      TARGET_BASE_STANDARDS.find(({ id }) => id === "target-ellipse-42x75")!,
    );
    const sourceStandardId = "source-retired";
    const targetStandardId = "target-retired";
    geometrySnapshot.source.standardId = sourceStandardId;
    geometrySnapshot.source.fitWidth = 25.1;
    geometrySnapshot.target.standardId = targetStandardId;
    const old = { ...BASE_CONVERTER_DEFAULTS, sourceStandardId, targetStandardId, geometrySnapshot };
    expect(normalizeBaseConverterParams(old)).toEqual(old);
    expect(normalizeBaseConverterParams({ geometrySnapshot })).toEqual(old);
    const switched = normalizeBaseConverterParams({ ...old, sourceStandardId: "source-20x20" });
    expect(switched.geometrySnapshot.source).toEqual(BASE_CONVERTER_DEFAULTS.geometrySnapshot.source);
    expect(switched.geometrySnapshot.target).toEqual(geometrySnapshot.target);
    expect(normalizeBaseConverterParams(switched)).toEqual(switched);
  });

  it("migrates legacy id-only parameters into a geometry snapshot", () => {
    const normalized = normalizeBaseConverterParams({
      sourceStandardId: "source-25x50",
      targetStandardId: "target-ellipse-35x60",
      floorThickness: 6,
      recessDepth: 7,
    });

    expect(normalized.floorThickness).toBe(6);
    expect(normalized.recessDepth).toBe(7);
    expect(normalized.geometrySnapshot.source).toMatchObject({
      standardId: "source-25x50",
      fitWidth: 25,
      fitDepth: 50,
      cornerRadius: 0,
    });
    expect(normalized.geometrySnapshot.target).toMatchObject({
      standardId: "target-ellipse-35x60",
      profileExponent: 2.05,
    });
  });

  it("migrates historical conversion params and fills dormant base generator defaults", () => {
    const normalized = normalizeBaseConverterParams({
      sourceStandardId: "source-25x50",
      targetStandardId: "target-ellipse-35x60",
      floorThickness: 2,
      recessDepth: 3,
    });

    expect(normalized).toMatchObject({
      generationKind: "conversion",
      roundBaseStandardId: "round-32",
      roundBaseSnapshot: {
        standardId: "round-32",
        name: "Ø32mm",
        nominalDiameter: 32,
        height: 4,
        topInset: 1.5,
      },
      pushFitHexHole: {
        acrossFlats: 3.6,
        offsetX: 7,
        offsetY: 5,
      },
    });
  });

  it("preserves an embedded round base profile snapshot", () => {
    const normalized = normalizeBaseConverterParams({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain",
      roundBaseStandardId: "round-40",
      roundBaseSnapshot: {
        standardId: "round-40",
        name: "实测 Ø40mm",
        nominalDiameter: 39.8,
        height: 3.7,
        topInset: 1.2,
      },
    });

    expect(normalized.roundBaseSnapshot).toEqual({
      standardId: "round-40",
      name: "实测 Ø40mm",
      nominalDiameter: 39.8,
      height: 3.7,
      topInset: 1.2,
    });
  });

  it("rejects invalid plain base profile dimensions", () => {
    expect(validateBaseConverterParams({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain",
      roundBaseSnapshot: {
        ...BASE_CONVERTER_DEFAULTS.roundBaseSnapshot,
        height: 0,
      },
    })).toContain("圆形底盘高度无效");

    expect(validateBaseConverterParams({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain",
      roundBaseSnapshot: {
        ...BASE_CONVERTER_DEFAULTS.roundBaseSnapshot,
        height: 1.2,
      },
    })).toContain("必须大于 1.2mm 壳厚");

    expect(validateBaseConverterParams({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain",
      roundBaseSnapshot: {
        ...BASE_CONVERTER_DEFAULTS.roundBaseSnapshot,
        topInset: 16,
      },
    })).toContain("顶部轮廓已消失");
  });

  it("validates the active push-fit hole while ignoring it for a plain base", () => {
    const invalidHole = {
      ...BASE_CONVERTER_DEFAULTS,
      pushFitHexHole: {
        ...BASE_CONVERTER_DEFAULTS.pushFitHexHole,
        acrossFlats: -1,
      },
    };

    expect(validateBaseConverterParams({
      ...invalidHole,
      generationKind: "plain",
    })).toBeNull();
    expect(validateBaseConverterParams({
      ...invalidHole,
      generationKind: "push-fit",
    })).toContain("简版六边形孔尺寸无效");
  });

  it("rejects a push-fit hole that cuts through the inset top profile", () => {
    expect(validateBaseConverterParams({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "push-fit",
      pushFitHexHole: {
        ...BASE_CONVERTER_DEFAULTS.pushFitHexHole,
        offsetX: 20,
      },
    })).toContain("至少 0.6mm 顶面壁厚");
  });

  it("allows values beyond common slider ranges when geometry stays valid", () => {
    const params = {
      ...BASE_CONVERTER_DEFAULTS,
      floorThickness: 8,
      recessDepth: 9,
    };

    expect(validateBaseConverterParams(params)).toBeNull();
  });

  it("preserves finite invalid values and embedded custom snapshots for repair", () => {
    const customId = "custom-source-imported";
    const normalized = normalizeBaseConverterParams({
      ...BASE_CONVERTER_DEFAULTS,
      sourceStandardId: customId,
      floorThickness: -1,
      geometrySnapshot: {
        ...BASE_CONVERTER_DEFAULTS.geometrySnapshot,
        source: {
          customId,
          name: "导入的实测规格",
          shape: "rectangle",
          nominalWidth: 20,
          nominalDepth: 40,
          fitWidth: 20,
          fitDepth: 40,
          cornerRadius: 1,
        },
      },
    });

    expect(normalized.floorThickness).toBe(-1);
    expect(normalized.sourceStandardId).toBe(customId);
    expect(normalized.geometrySnapshot.source.name).toBe("导入的实测规格");
    expect(validateBaseConverterParams(normalized)).toContain(
      "厚度、深度、间隙或斜面参数无效",
    );
  });

  it("blocks incompatible pairs and collapsed bevel geometry", () => {
    const source = SOURCE_BASE_STANDARDS.find((item) => item.id === "source-50x100")!;
    const target = TARGET_BASE_STANDARDS.find((item) => item.id === "target-circle-50")!;
    const incompatible = {
      ...BASE_CONVERTER_DEFAULTS,
      sourceStandardId: source.id,
      targetStandardId: target.id,
      geometrySnapshot: createConversionGeometrySnapshot(source, target),
    };

    expect(validateBaseConverterParams(incompatible)).toContain(
      "源底座凹槽不小于目标底座",
    );
    expect(
      validateBaseConverterParams({
        ...BASE_CONVERTER_DEFAULTS,
        sideBevelWidth: 13,
      }),
    ).toContain("侧面斜面过大");
  });

  it("validates source nominal identity as well as fit geometry", () => {
    expect(
      validateBaseConverterParams({
        ...BASE_CONVERTER_DEFAULTS,
        geometrySnapshot: {
          ...BASE_CONVERTER_DEFAULTS.geometrySnapshot,
          source: {
            ...BASE_CONVERTER_DEFAULTS.geometrySnapshot.source,
            nominalWidth: 0,
          },
        },
      }),
    ).toContain("源底座尺寸或圆角无效");
  });

  it("derives the square base standards from the grid square / rectangle presets", () => {
    expect(SQUARE_BASE_STANDARDS).toHaveLength(
      OLD_WORLD_RECTANGULAR_PRESETS.length,
    );
    SQUARE_BASE_STANDARDS.forEach((standard, index) => {
      const preset = OLD_WORLD_RECTANGULAR_PRESETS[index];
      expect(standard.standardId).toBe(preset.id);
      expect(standard.name).toBe(`${preset.width} × ${preset.height}mm`);
      expect(standard.width).toBe(preset.width);
      expect(standard.depth).toBe(preset.height);
      expect(standard.height).toBe(4);
      expect(standard.topInset).toBe(1.5);
      expect(standard.cornerRadius).toBe(0);
    });
    expect(SQUARE_BASE_STANDARDS[0]).toEqual({
      standardId: "old-world-25x25",
      name: "25 × 25mm",
      width: 25,
      depth: 25,
      height: 4,
      topInset: 1.5,
      cornerRadius: 0,
    });
    expect(SQUARE_BASE_STANDARDS.at(-1)).toMatchObject({
      standardId: "old-world-100x150",
      width: 100,
      depth: 150,
    });
  });

  it("defaults a plain base to round and locks square width and depth to the preset", () => {
    const normalized = normalizeBaseConverterParams({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain",
      plainBaseShape: "square",
      squareBaseStandardId: "old-world-25x50",
      squareBaseSnapshot: {
        standardId: "old-world-25x50",
        name: "实测 25 × 50mm",
        width: 40,
        depth: 90,
        height: 3.4,
        topInset: 1.1,
        cornerRadius: 2,
      },
    });

    expect(normalized.plainBaseShape).toBe("square");
    expect(normalized.squareBaseStandardId).toBe("old-world-25x50");
    expect(normalized.squareBaseSnapshot).toEqual({
      standardId: "old-world-25x50",
      name: "实测 25 × 50mm",
      width: 25,
      depth: 50,
      height: 3.4,
      topInset: 1.1,
      cornerRadius: 2,
    });
    expect(normalizeBaseConverterParams({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain",
      plainBaseShape: "octagon" as never,
    }).plainBaseShape).toBe("circle");
  });

  it("validates square base geometry while ignoring it for round bases", () => {
    const squareParams = (overrides: Partial<SquareBaseProfileSnapshot>) => ({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain" as const,
      plainBaseShape: "square" as const,
      squareBaseSnapshot: {
        ...BASE_CONVERTER_DEFAULTS.squareBaseSnapshot,
        ...overrides,
      },
    });

    expect(validateBaseConverterParams(squareParams({}))).toBeNull();
    expect(validateBaseConverterParams(squareParams({ height: 1.2 })))
      .toContain("必须大于 1.2mm 壳厚");
    expect(validateBaseConverterParams(squareParams({ topInset: 13 })))
      .toContain("顶部轮廓已消失");
    expect(validateBaseConverterParams(squareParams({ topInset: -1 })))
      .toContain("方形底盘顶部内缩无效");
    expect(validateBaseConverterParams(squareParams({ cornerRadius: 20 })))
      .toContain("方形底盘圆角无效");
    expect(validateBaseConverterParams({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain",
      plainBaseShape: "circle",
      squareBaseSnapshot: {
        ...BASE_CONVERTER_DEFAULTS.squareBaseSnapshot,
        height: 0,
      },
    })).toBeNull();
  });
});

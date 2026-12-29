import { describe, expect, it, vi } from "vitest";
import {
  createOldWorldGridSlotSnapshot,
  DEFAULT_TRAY_PARAMS,
} from "@/lib/grid-config";
import { CUSTOM_LAYOUT_DEFAULTS } from "@/lib/custom-config";
import {
  planCustomBottomHollowing,
  removeBottomHollowingMagnet,
  setBottomHollowingEnabled,
} from "@/lib/custom-bottom-hollowing";
import { STEPPED_LAYOUT_DEFAULTS } from "@/lib/stepped-config";
import { BASE_CONVERTER_DEFAULTS } from "@/lib/base-converter-config";
import type {
  AppMode,
  BaseConverterParams,
  CustomLayoutParams,
  SteppedLayoutParams,
} from "@/types/custom-tray";
import type { TrayParams } from "@/types/tray";
import { MANUAL_SPLIT_DEFAULTS } from "@/lib/manual-split-plan";
import {
  MAX_PARAM_FILE_BYTES,
  ParamFileSourceError,
  prepareParamImport,
} from "@/lib/param-io";
import { downloadParamFile } from "@/lib/param-download";
import {
  ParamArtifactReadError,
  prepareParamFileObject,
  readDraftParamArtifact as parseParamFileObject,
} from "@/lib/historical-param-artifact-reader";
import {
  buildCurrentParamArtifact,
  createCurrentParamArtifactBlob,
  serializeCurrentParamArtifact,
} from "@/lib/current-param-artifact-encoder";
import {
  captureModeParamSnapshot,
  createModelGeometryFingerprint,
  type ParamsByMode,
} from "@/lib/mode-param-snapshot";

function buildParamFile<M extends AppMode>(mode: M, params: ParamsByMode[M]) {
  return buildCurrentParamArtifact(captureModeParamSnapshot(mode, params));
}

function serializeParamFile<M extends AppMode>(
  mode: M,
  params: ParamsByMode[M],
) {
  return serializeCurrentParamArtifact(captureModeParamSnapshot(mode, params));
}

function createParamBlob<M extends AppMode>(mode: M, params: ParamsByMode[M]) {
  return createCurrentParamArtifactBlob(
    captureModeParamSnapshot(mode, params),
  );
}

function readBlobText(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

describe("param-io", () => {
  it("在两种模式中保留已确认路径及所依赖的布局精度", () => {
    const manualSplit = {
      ...MANUAL_SPLIT_DEFAULTS, enabled: true,
      cuts: [{ target: "1", path: [[0.123456, -130], [2.123456, 130]], via: [1.123456, 0] }],
    } satisfies NonNullable<TrayParams["manualSplit"]>;
    const custom = { ...CUSTOM_LAYOUT_DEFAULTS, sideBevelWidth: 1.234567 };
    const grid = { ...DEFAULT_TRAY_PARAMS, spacing: 6.543217 };
    const customFile = JSON.parse(serializeParamFile("custom", { ...custom, manualSplit }));
    const gridFile = JSON.parse(serializeParamFile("grid", { ...grid, manualSplit }));
    expect(parseParamFileObject(customFile, "custom")).toMatchObject({ manualSplit, sideBevelWidth: custom.sideBevelWidth });
    expect(parseParamFileObject(gridFile, "grid")).toMatchObject({ manualSplit, spacing: grid.spacing });
    expect(createModelGeometryFingerprint(captureModeParamSnapshot("grid", { ...grid, manualSplit })))
      .toBe(createModelGeometryFingerprint(captureModeParamSnapshot("grid", grid)));
    gridFile.params.manualSplit.cuts[0].path = [[1], [2]];
    expect(() => parseParamFileObject(gridFile, "grid")).toThrow(/切线/);
  });
  it("直边参数文件往返保留样式与休眠配置", () => {
    const params = { ...CUSTOM_LAYOUT_DEFAULTS, footprintStyle: "polygonal" as const,
      traySizingMode: "fixed" as const, smoothingRadius: 31, cornerRadius: 8 };
    const file = JSON.parse(serializeParamFile("custom", params));
    expect(parseParamFileObject(file, "custom")).toMatchObject({
      footprintStyle: "polygonal", traySizingMode: "fixed", smoothingRadius: 31, cornerRadius: 8,
    });
  });

  it("生成网格参数文件并保留原始精度", () => {
    const params: TrayParams = {
      ...DEFAULT_TRAY_PARAMS,
      holeDiameter: 28.51234,
      spacing: 5.67891,
    };

    expect(buildParamFile("grid", params)).toEqual({
      version: 2,
      mode: "grid",
      params,
    });

    const serialized = serializeParamFile("grid", params);
    const parsed = JSON.parse(serialized);

    expect(parsed.version).toBe(2);
    expect(parsed.mode).toBe("grid");
    expect(parsed.params.holeDiameter).toBe(28.51234);
    expect(parsed.params.spacing).toBe(5.67891);
  });

  it("新导出的阶梯文件只使用统一 Mode", () => {
    const file = buildParamFile("stepped", STEPPED_LAYOUT_DEFAULTS);
    expect(file).toMatchObject({
      version: 2,
      mode: "stepped",
    });
    expect(parseParamFileObject(file, "stepped")).toMatchObject(
      STEPPED_LAYOUT_DEFAULTS,
    );
  });

  it("round-trips declared base converter parameters", () => {
    const file = buildParamFile("base-converter", BASE_CONVERTER_DEFAULTS);
    expect(parseParamFileObject(file, "base-converter")).toEqual(
      BASE_CONVERTER_DEFAULTS,
    );
    const preparation = prepareParamFileObject(file);
    expect(preparation).toMatchObject({
      status: "ready",
      candidate: { mode: "base-converter" },
    });
    expect(preparation.status === "ready"
      ? preparation.candidate.report.adjustments
      : null).toEqual([]);
    expect(() => parseParamFileObject(file, "grid")).toThrow("模式不匹配");
  });

  it.each(["ellipse", "rectangle"] as const)("往返导入自定义 %s 目标，无需个人规格库", (shape) => {
    const params: BaseConverterParams = {
      ...BASE_CONVERTER_DEFAULTS,
      sourceStandardId: "custom-source-file",
      targetStandardId: "custom-target-file",
      geometrySnapshot: {
        source: {
          customId: "custom-source-file",
          name: "外部实测矩形",
          shape: "rectangle",
          nominalWidth: 25,
          nominalDepth: 50,
          fitWidth: 24.8,
          fitDepth: 49.7,
          cornerRadius: 1.5,
        },
        target: {
          customId: "custom-target-file",
          name: "外部实测目标底盘",
          shape,
          width: 40,
          depth: 80,
          profileExponent: shape === "ellipse" ? 3.1 : 2,
        },
      },
    };
    const libraryKey = "tray-creator:personal-base-specifications:v1";
    const libraryBefore = window.localStorage.getItem(libraryKey);

    const parsed = parseParamFileObject(
      buildParamFile("base-converter", params),
      "base-converter",
    );

    expect(parsed).toEqual(params);
    expect(window.localStorage.getItem(libraryKey)).toBe(libraryBefore);
  });

  it.each([
    ["source", "fitWidth", "24.1"],
    ["source", "shape", {}],
    ["source", "shape", "ellipse"],
    ["target", "shape", "triangle"],
    ["source", "nominalDepth", null],
    ["source", "cornerRadius", undefined],
    ["target", "profileExponent", {}],
    ["target", "width", "42"],
    ["target", "name", { text: "实测" }],
  ] as const)("在替换工作区前拦截底盘快照的无效字段 %s.%s", (side, field, value) => {
    const params = structuredClone(BASE_CONVERTER_DEFAULTS);
    Object.assign(params.geometrySnapshot[side], { [field]: value });
    const file = { version: 2, mode: "base-converter", params };
    const path = `geometrySnapshot.${side}.${field}`;
    expect(() => prepareParamFileObject(file, { fileName: "底盘.json" })).toThrow(path);
    expect(() => parseParamFileObject(file, "base-converter")).toThrow(path);
  });

  it.each([
    ["generationKind", { generationKind: "unknown-plate" }],
    ["plainBaseShape", { generationKind: "plain", plainBaseShape: "triangle" }],
  ] as const)("底盘文件明确指定未知的 %s 时提示重建，不能替换为另一种底盘", (field, patch) => {
    const params = { ...BASE_CONVERTER_DEFAULTS, ...patch };
    for (const file of [params, { version: 1, mode: "base-converter", params }, { version: 2, mode: "base-converter", params }]) {
      const reason = new RegExp(`${field}.*重建`);
      expect(() => prepareParamFileObject(file)).toThrow(reason);
      expect(() => parseParamFileObject(file, "base-converter")).toThrow(reason);
    }
  });

  it.each([
    ["简版孔位", "pushFitHexHole.offsetX", { generationKind: "push-fit", pushFitHexHole: { ...BASE_CONVERTER_DEFAULTS.pushFitHexHole, offsetX: "-2" } }],
    ["简版缺孔", "pushFitHexHole", { generationKind: "push-fit", pushFitHexHole: undefined }],
    ["圆盘直径", "roundBaseSnapshot.nominalDiameter", {
      generationKind: "plain", roundBaseSnapshot: { ...BASE_CONVERTER_DEFAULTS.roundBaseSnapshot, nominalDiameter: "37" },
    }],
    ["方盘锁定宽度", "squareBaseSnapshot.width", {
      generationKind: "plain", plainBaseShape: "square", squareBaseSnapshot: { ...BASE_CONVERTER_DEFAULTS.squareBaseSnapshot, width: 29 },
    }],
    ["实测规格缺失", "roundBaseStandardId", { generationKind: "plain", roundBaseSnapshot: undefined, roundBaseStandardId: undefined }],
    ["装配间隙", "conversionClearance", { conversionClearance: "0.8" }],
    ["斜面", "sideBevelWidth", { sideBevelWidth: null }],
  ] as const)("%s 无法恢复时报告具体字段，不能用默认尺寸出件", (_, field, patch) => {
    const file = { version: 1, mode: "base-converter", params: { ...BASE_CONVERTER_DEFAULTS, ...patch } };
    expect(() => prepareParamFileObject(file)).toThrow(field);
    expect(() => parseParamFileObject(file, "base-converter")).toThrow("重建");
  });

  it("普通底盘保留可恢复的标准 ID 和已记录的实测尺寸，简版保留零偏移", () => {
    const params = { ...BASE_CONVERTER_DEFAULTS, generationKind: "plain", roundBaseSnapshot: undefined };
    expect(parseParamFileObject(params, "base-converter").roundBaseSnapshot).toEqual(BASE_CONVERTER_DEFAULTS.roundBaseSnapshot);
    const roundBaseSnapshot = { ...BASE_CONVERTER_DEFAULTS.roundBaseSnapshot, nominalDiameter: 31.9, height: 4.3 };
    const pushFitHexHole = { acrossFlats: 3.2, offsetX: 0, offsetY: -1.5 };
    expect(parseParamFileObject({ ...params, generationKind: "push-fit", roundBaseSnapshot, pushFitHexHole },
      "base-converter")).toMatchObject({ roundBaseSnapshot, pushFitHexHole });
  });

  it("底盘的有限数值仍允许读回后修正", () => {
    const params = structuredClone(BASE_CONVERTER_DEFAULTS);
    params.geometrySnapshot.source.fitWidth = -1;
    expect(parseParamFileObject({ version: 2, mode: "base-converter", params }, "base-converter")).toEqual(params);
  });

  it.each([
    ["sourceStandardId", "source-unlisted"],
    ["targetStandardId", "target-unlisted"],
  ])("转换规格 %s 无法从目录或快照复原时不套用默认尺寸", (key, id) => {
    const params = { ...BASE_CONVERTER_DEFAULTS, [key]: id };
    const file = { version: 2, mode: "base-converter", params };
    expect(() => prepareParamFileObject(file, { fileName: "缺少规格.json" })).toThrow(key);
    expect(() => parseParamFileObject(file, "base-converter")).toThrow(key);
    const old = { version: 1, mode: "base-converter", params: { ...params, geometrySnapshot: undefined } };
    expect(() => parseParamFileObject(old, "base-converter")).toThrow(key);
    expect(parseParamFileObject({ ...file, params: { ...params, generationKind: "plain" } },
      "base-converter").roundBaseSnapshot).toEqual(BASE_CONVERTER_DEFAULTS.roundBaseSnapshot);
  });

  it.each([
    ["plain", "circle"], ["plain", "square"], ["push-fit", "square"],
  ] as const)("目录缺失时 %s/%s 保留完整的圆、方规格，缺少当前尺寸则拒绝", (generationKind, plainBaseShape) => {
    const roundBaseStandardId = "retired-round";
    const squareBaseStandardId = "retired-square";
    const params = {
      ...BASE_CONVERTER_DEFAULTS, generationKind, plainBaseShape,
      roundBaseStandardId, squareBaseStandardId,
      roundBaseSnapshot: {
        standardId: roundBaseStandardId, name: "旧圆盘", nominalDiameter: 37, height: 4.6, topInset: 1.4,
      },
      squareBaseSnapshot: {
        standardId: squareBaseStandardId, name: "旧矩形", width: 27, depth: 45, height: 4.2, topInset: 1.2, cornerRadius: 1.4,
      },
    };
    const file = { version: 2, mode: "base-converter", params };
    expect(parseParamFileObject(file, "base-converter")).toEqual(params);
    const square = generationKind === "plain" && plainBaseShape === "square";
    const incomplete = square
      ? { ...params, squareBaseSnapshot: { ...params.squareBaseSnapshot, width: undefined } }
      : { ...params, roundBaseSnapshot: { ...params.roundBaseSnapshot, nominalDiameter: null } };
    expect(() => parseParamFileObject({ ...file, params: incomplete }, "base-converter"))
      .toThrow(square ? "squareBaseStandardId" : "roundBaseStandardId");
  });

  it("migrates legacy base converter ids into a reported geometry snapshot", () => {
    const preparation = prepareParamFileObject({
      version: 1,
      mode: "base-converter",
      params: {
        sourceStandardId: "source-25x50",
        targetStandardId: "target-ellipse-35x60",
        floorThickness: 1.2,
        recessDepth: 2,
      },
    }, { fileName: "legacy-base-converter.json" });

    expect(preparation.status).toBe("ready");
    if (preparation.status !== "ready") return;
    expect(preparation.candidate.snapshot.params).toMatchObject({
      generationKind: "conversion",
      roundBaseStandardId: "round-32",
      roundBaseSnapshot: {
        standardId: "round-32",
        nominalDiameter: 32,
        height: 4,
        topInset: 1.5,
      },
      pushFitHexHole: { acrossFlats: 3.6, offsetX: 7, offsetY: 5 },
      conversionClearance: 0.2,
      sideBevelWidth: 0,
      geometrySnapshot: {
        source: { standardId: "source-25x50", fitWidth: 25, fitDepth: 50 },
        target: { standardId: "target-ellipse-35x60", profileExponent: 2.05 },
      },
    });
    expect(preparation.candidate.report.adjustments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          category: "migration",
          path: "geometrySnapshot",
          label: "转换几何快照",
        }),
        expect.objectContaining({
          category: "default",
          path: "generationKind",
          normalizedValue: "conversion",
        }),
        expect.objectContaining({
          category: "default",
          path: "roundBaseSnapshot",
        }),
      ]),
    );
  });

  it("prepares a normalized candidate with defaults and value adjustments", () => {
    const preparation = prepareParamFileObject({
      version: 1,
      mode: "grid",
      params: {
        ...DEFAULT_TRAY_PARAMS,
        rows: 99,
        spacing: 99,
        boundarySpacing: undefined,
        boundarySpacingIndependent: undefined,
      },
    }, { fileName: "legacy-grid.json" });

    expect(preparation.status).toBe("ready");
    if (preparation.status !== "ready") return;

    expect(preparation.candidate).toMatchObject({
      fileName: "legacy-grid.json",
      mode: "grid",
      snapshot: {
        params: {
          rows: 30,
          spacing: 10,
        },
      },
      report: {
        modeResolution: {
          kind: "declared",
          targetMode: "grid",
        },
      },
    });
    expect(preparation.candidate.report.adjustments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          category: "default",
          path: "boundarySpacing",
        }),
        expect.objectContaining({
          category: "value-adjustment",
          path: "rows",
          previousValue: 99,
          normalizedValue: 30,
        }),
      ]),
    );
  });

  it("旧小数行列按原循环实际槽数修正，报告外形变化并保留末槽独立孔位", () => {
    const pattern = { diameter: 5, depth: 2, holes: [{ id: "a", offsetX: 0, offsetY: 0 }] };
    const params = {
      ...DEFAULT_TRAY_PARAMS, rows: 1.5, columns: 2.01,
      magnetPostHoles: {
        schemaVersion: 1 as const, defaultPattern: pattern,
        overridesByTargetId: { "grid-1-2": { ...pattern, holes: [] } },
      },
    };
    const file = buildParamFile("grid", params);
    const original = JSON.stringify(file);
    const preparation = prepareParamFileObject(file);
    expect(preparation.status).toBe("ready");
    if (preparation.status !== "ready") return;
    const expected = { rows: 2, columns: 3, magnetPostHoles: params.magnetPostHoles };
    expect(preparation.candidate.snapshot.params).toMatchObject(expected);
    expect(preparation.candidate.report.adjustments).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "rows", previousValue: 1.5, normalizedValue: 2 }),
      expect.objectContaining({ path: "columns", previousValue: 2.01, normalizedValue: 3 }),
    ]));
    expect(parseParamFileObject(file, "grid")).toMatchObject(expected);
    expect(JSON.stringify(file)).toBe(original);
  });

  it("在导入报告中列出底板孔位触发的自动增厚", () => {
    const preparation = prepareParamFileObject({
      version: 1,
      mode: "grid",
      params: {
        ...DEFAULT_TRAY_PARAMS,
        baseHoleStructure: undefined,
        enableBaseHole: true,
        baseThickness: 1,
      },
    });

    expect(preparation.status).toBe("ready");
    if (preparation.status !== "ready") return;

    expect(preparation.candidate.snapshot.params).toMatchObject({
      baseHoleStructure: "magnetic-base-hole",
      baseThickness: 2.4,
    });
    expect(preparation.candidate.report.adjustments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          category: "behavior",
          path: "baseThickness",
          previousValue: 1,
          normalizedValue: 2.4,
        }),
      ]),
    );
  });

  it("推断无包装 Mode，并将历史阶梯文件直接归一为统一 Mode", () => {
    const inferred = prepareParamFileObject({
      ...CUSTOM_LAYOUT_DEFAULTS,
      slots: [],
    });
    expect(inferred).toMatchObject({
      status: "ready",
      candidate: {
        mode: "custom",
        report: { modeResolution: { kind: "inferred" } },
      },
    });

    const historicalStepped = prepareParamFileObject({
      version: 1,
      mode: "stepped",
      params: STEPPED_LAYOUT_DEFAULTS,
    });
    expect(historicalStepped).toMatchObject({
      status: "ready",
      candidate: {
        mode: "stepped",
        snapshot: { params: { enableSplitAssembly: false } },
      },
    });

    const historicalCadParams: Partial<SteppedLayoutParams> = {
      ...STEPPED_LAYOUT_DEFAULTS,
    };
    delete historicalCadParams.enableSplitAssembly;
    const historicalCad = prepareParamFileObject({
      version: 1,
      mode: "stepped-cad",
      params: historicalCadParams,
    });
    expect(historicalCad).toMatchObject({
      status: "ready",
      candidate: {
        mode: "stepped",
        snapshot: { params: { enableSplitAssembly: true } },
      },
    });
  });

  it("rejects declared Mode and parameter shape conflicts", () => {
    expect(() => prepareParamFileObject({
      version: 1,
      mode: "grid",
      params: {
        ...STEPPED_LAYOUT_DEFAULTS,
        groups: STEPPED_LAYOUT_DEFAULTS.groups,
        slots: [],
      },
    })).toThrow("声明 Mode「网格」与参数结构不一致");
  });

  it("reports retired fields without retaining them in the candidate", () => {
    const preparation = prepareParamFileObject(
      {
        version: 1,
        mode: "stepped",
        params: {
          ...STEPPED_LAYOUT_DEFAULTS,
          activeGroupId: STEPPED_LAYOUT_DEFAULTS.groups[0].id,
          groups: STEPPED_LAYOUT_DEFAULTS.groups.map((group, index) => ({
            ...group,
            splitPartGroupId: index === 0 ? "legacy-target" : null,
          })),
        },
      },
      { selectedMode: "stepped" },
    );

    expect(preparation.status).toBe("ready");
    if (preparation.status !== "ready") return;

    expect(preparation.candidate.report.retiredFields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "groups[0].splitPartGroupId",
          previousValue: "legacy-target",
        }),
        expect.objectContaining({
          path: "activeGroupId",
          previousValue: STEPPED_LAYOUT_DEFAULTS.groups[0].id,
        }),
      ]),
    );
    expect(preparation.candidate.snapshot.params).not.toHaveProperty(
      "activeGroupId",
    );
    expect(
      "splitPartGroupId" in
        (preparation.candidate.snapshot.params as SteppedLayoutParams).groups[0],
    ).toBe(false);
  });

  it("prepares imported files without committing editor state", async () => {
    const file = new File(
      [serializeParamFile("custom", CUSTOM_LAYOUT_DEFAULTS)],
      "custom.json",
      { type: "application/json" },
    );

    await expect(prepareParamImport(file)).resolves.toMatchObject({
      status: "ready",
      candidate: {
        fileName: "custom.json",
        mode: "custom",
      },
    });
  });

  it("creates blobs and browser downloads for export", async () => {
    const params = DEFAULT_TRAY_PARAMS;
    const blob = createParamBlob("grid", params);
    const text = await readBlobText(blob);
    const anchor = document.createElement("a");
    const clickSpy = vi.spyOn(anchor, "click").mockImplementation(() => {});
    const createElementSpy = vi
      .spyOn(document, "createElement")
      .mockReturnValue(anchor);
    const appendSpy = vi.spyOn(document.body, "appendChild");
    const removeSpy = vi.spyOn(document.body, "removeChild");

    expect(blob.type).toBe("application/json");
    expect(JSON.parse(text)).toMatchObject({
      version: 2,
      mode: "grid",
      params,
    });

    downloadParamFile(
      captureModeParamSnapshot("grid", params),
      "grid.json",
    );

    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(anchor.download).toBe("grid.json");
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(appendSpy).toHaveBeenCalledWith(anchor);
    expect(removeSpy).toHaveBeenCalledWith(anchor);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock");

    createElementSpy.mockRestore();
  });

  it("网格参数可预览限幅和缺省值，直接读取草稿时拒绝改尺寸", () => {
    const gridFile = {
      version: 1,
      mode: "grid" as AppMode,
      params: {
        ...DEFAULT_TRAY_PARAMS,
        columns: 99,
        rows: 99,
        spacing: 99,
        baseThickness: 99,
        holeDepth: 99,
        cornerRadius: 99,
        boundarySpacing: undefined,
        boundarySpacingIndependent: undefined,
        baseHoleStructure: undefined,
        enableBaseHole: undefined,
        basePlateOnly: undefined,
      },
    };

    const preparation = prepareParamFileObject(gridFile);
    expect(preparation.status).toBe("ready");
    if (preparation.status !== "ready") return;
    const parsed = preparation.candidate.snapshot.params as TrayParams;
    expect(() => parseParamFileObject(gridFile, "grid")).toThrow(/重建/);

    expect(parsed.columns).toBe(30);
    expect(parsed.rows).toBe(30);
    expect(parsed.spacing).toBe(10);
    expect(parsed.baseThickness).toBe(4);
    expect(parsed.holeDepth).toBe(4);
    expect(parsed.cornerRadius).toBe(10);
    expect(parsed.boundarySpacing).toBe(parsed.spacing);
    expect(parsed.boundarySpacingIndependent).toBe(false);
    expect(parsed.halfCircleSlots).toBe(false);
    expect(parsed.basePlateOnly).toBe(false);
    expect(parsed.baseHoleStructure).toBe("none");
    expect(parsed.enableBaseHole).toBeUndefined();
    expect(parsed.slotDefinitionId).toBe("circle-32");
    expect(parsed.slotDiameter).toBeCloseTo(32.4, 5);
  });

  it("无包装的旧网格参数可预览调整到当前行列范围", () => {
    const raw = { ...DEFAULT_TRAY_PARAMS, rows: 99, columns: 99 };
    const preparation = prepareParamFileObject(raw);
    expect(preparation.status).toBe("ready");
    if (preparation.status !== "ready") return;
    const parsed = preparation.candidate.snapshot.params as TrayParams;
    expect(() => parseParamFileObject(raw, "grid")).toThrow(/重建/);

    expect(parsed.rows).toBe(30);
    expect(parsed.columns).toBe(30);
    expect(parsed.slotDefinitionId).toBe("circle-32");
  });

  it("preserves Old World rectangular slot snapshots in grid files", () => {
    const parsed = parseParamFileObject(
      {
        version: 1,
        mode: "grid" as AppMode,
        params: {
          ...DEFAULT_TRAY_PARAMS,
          ...createOldWorldGridSlotSnapshot({
            id: "old-world-30x60",
            name: "旧世界 30×60mm",
            width: 30,
            height: 60,
          }),
          dualMagneticBaseHoles: true,
          halfCircleSlots: true,
        },
      },
      "grid",
    ) as TrayParams;

    expect(parsed).toMatchObject({
      slotShape: "rectangle",
      slotDefinitionId: "old-world-30x60",
      dualMagneticBaseHoles: true,
      slotBaseWidth: 30,
      slotBaseHeight: 60,
      slotWidth: 30.4,
      slotHeight: 60.4,
      halfCircleSlots: false,
      baseHoleSize: "25",
    });
  });

  it("preserves imported half-circle slots only for single-axis grids", () => {
    const singleRow = parseParamFileObject(
      {
        version: 1,
        mode: "grid" as AppMode,
        params: {
          ...DEFAULT_TRAY_PARAMS,
          rows: 1,
          halfCircleSlots: true,
        },
      },
      "grid",
    ) as TrayParams;
    const singleColumn = parseParamFileObject(
      {
        version: 1,
        mode: "grid" as AppMode,
        params: {
          ...DEFAULT_TRAY_PARAMS,
          rows: 3,
          columns: 1,
          halfCircleSlots: true,
        },
      },
      "grid",
    ) as TrayParams;
    const multiRow = parseParamFileObject(
      {
        version: 1,
        mode: "grid" as AppMode,
        params: {
          ...DEFAULT_TRAY_PARAMS,
          rows: 2,
          columns: 2,
          halfCircleSlots: true,
        },
      },
      "grid",
    ) as TrayParams;

    expect(singleRow.halfCircleSlots).toBe(true);
    expect(singleColumn.halfCircleSlots).toBe(true);
    expect(multiRow.halfCircleSlots).toBe(false);
  });

  it("imports base-plate-only grid mode as a mutually exclusive magnetic base", () => {
    const parsed = parseParamFileObject(
      {
        version: 1,
        mode: "grid" as AppMode,
        params: {
          ...DEFAULT_TRAY_PARAMS,
          rows: 1,
          halfCircleSlots: true,
          basePlateOnly: true,
          enableBaseHole: false,
        },
      },
      "grid",
    ) as TrayParams;

    expect(parsed.basePlateOnly).toBe(true);
    expect(parsed.halfCircleSlots).toBe(false);
    expect(parsed.baseHoleStructure).toBe("magnetic-base-hole");
    expect(parsed.enableBaseHole).toBeUndefined();
  });

  it("rejects implicit custom to stepped conversion", () => {
    const customParams: CustomLayoutParams = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      trayWidth: 220,
      trayDepth: 210,
      spacing: 7,
      holeDepth: 4,
      slots: [
        {
          id: "slot-1",
          x: 30,
          y: 40,
          shape: "ellipse",
          width: 28,
          height: 20,
          rotation: 15,
        },
      ],
    };

    expect(() =>
      parseParamFileObject(
        { version: 1, mode: "custom", params: customParams },
        "stepped",
      ),
    ).toThrow(expect.objectContaining({ code: "mode-mismatch" }));
  });

  it("imports legacy raw custom exports without a wrapper", () => {
    const parsed = parseParamFileObject(
      {
        ...CUSTOM_LAYOUT_DEFAULTS,
        trayWidth: 260,
        trayDepth: 260,
        slots: [
          {
            id: "slot-1",
            x: 130,
            y: 130,
            shape: "circle",
            width: 25,
            height: 25,
            slotDefinitionId: "circle-25",
            slotWidth: 25.2,
            slotHeight: 25.2,
            rotation: 0,
          },
        ],
      },
      "custom",
    ) as CustomLayoutParams;

    expect(parsed.trayWidth).toBe(260);
    expect(parsed.trayDepth).toBe(260);
    expect(parsed.slots[0]).toMatchObject({
      id: "slot-1",
      slotDefinitionId: "circle-25",
      slotWidth: 25.2,
      slotHeight: 25.2,
    });
  });

  it("normalizes slot definitions and geometry snapshots on custom import", () => {
    const parsed = parseParamFileObject(
      {
        version: 1,
        mode: "custom" as AppMode,
        params: {
          ...CUSTOM_LAYOUT_DEFAULTS,
          slots: [
            {
              id: "circle-1",
              x: 20,
              y: 30,
              width: 40,
              height: 40,
              rotation: 0,
              shape: "circle",
            },
            {
              id: "ellipse-1",
              x: 40,
              y: 50,
              width: 75,
              height: 43.2,
              rotation: 405,
              shape: "ellipse",
              outerOffset: 0.6,
              profileExponent: 2.08,
            },
          ],
        },
      },
      "custom",
    ) as CustomLayoutParams;

    expect(parsed.slots[0]).toMatchObject({
      id: "circle-1",
      slotDefinitionId: "circle-40",
      slotWidth: 40.4,
      slotHeight: 40.4,
    });
    expect(parsed.slots[1]).toMatchObject({
      id: "ellipse-1",
      rotation: 45,
      slotDefinitionId: "ellipse-75x42",
      outerOffset: 0.6,
      profileExponent: 2.08,
    });
  });

  it("旧阶梯导入可预览分组迁移和尺寸调整，草稿不能静默调整", () => {
    const legacyStepped = {
      version: 1,
      mode: "stepped" as AppMode,
      params: {
        trayWidth: 500,
        trayDepth: 30,
        slots: [
          {
            x: 10,
            y: 20,
            width: 25,
            height: 25,
            rotation: -90,
            shape: "ellipse",
            bottomHeight: 14,
          },
          {
            id: "slot-2",
            x: 40,
            y: 50,
            width: 32,
            height: 32,
            rotation: 370,
            shape: "circle",
            bottomHeight: 18,
          },
        ],
        activeGroupId: "missing-group",
        spacing: 50,
        holeDepth: 50,
        bridgeRadius: 999,
      },
    };

    const preparation = prepareParamFileObject(legacyStepped);
    expect(preparation.status).toBe("ready");
    if (preparation.status !== "ready") return;
    const parsed = preparation.candidate.snapshot.params as SteppedLayoutParams;
    expect(() => parseParamFileObject(legacyStepped, "stepped")).toThrow(/重建/);

    expect(parsed.trayWidth).toBe(500);
    expect(parsed.trayDepth).toBe(50);
    expect(parsed.spacing).toBe(20);
    expect(parsed.holeDepth).toBe(20);
    expect(parsed.splitGrooveDepth).toBe(
      STEPPED_LAYOUT_DEFAULTS.splitGrooveDepth,
    );
    expect(parsed.smoothingRadius).toBe(150);
    expect(parsed.disconnectDistance).toBe(
      STEPPED_LAYOUT_DEFAULTS.disconnectDistance,
    );
    expect(parsed.groups).toHaveLength(2);
    expect(parsed).not.toHaveProperty("activeGroupId");
    expect(parsed.groups[0].bottomHeight).toBe(14);
    expect(parsed.groups[1].bottomHeight).toBe(18);
    expect(parsed.groups[0].groupSmoothingRadius).toBe(150);
    expect(parsed.groups[0].groupDisconnectDistance).toBe(0);
    expect(parsed.slots[0]).toMatchObject({
      id: "legacy-slot-1",
      shape: "ellipse",
      height: 25,
      rotation: 270,
      groupId: parsed.groups[0].id,
    });
    expect(parsed.slots[1]).toMatchObject({
      id: "slot-2",
      rotation: 10,
      groupId: parsed.groups[1].id,
    });
    expect("bottomHeight" in parsed.slots[0]).toBe(false);
  });

  it("迁移历史 CAD 装配字段并默认开启分件能力", () => {
    const legacySteppedParams: Partial<SteppedLayoutParams> = {
      ...STEPPED_LAYOUT_DEFAULTS,
    };
    delete legacySteppedParams.enableSplitAssembly;
    delete legacySteppedParams.enableSplitRecess;
    delete legacySteppedParams.enableSplitLocators;
    const preparation = prepareParamFileObject(
      {
        version: 1,
        mode: "stepped-cad",
        params: {
          ...legacySteppedParams,
          splitAssemblyMode: "locator-recess",
        },
      },
    );
    expect(preparation.status).toBe("ready");
    if (preparation.status !== "ready") return;
    const parsed = preparation.candidate.snapshot.params as SteppedLayoutParams;

    expect(parsed.enableSplitRecess).toBe(true);
    expect(parsed.enableSplitAssembly).toBe(true);
    expect(parsed.splitGrooveType).toBe("profile");
    expect(parsed.enableSplitLocators).toBe(true);
    expect(parsed.splitAssemblyMode).toBeUndefined();
  });

  it("历史 simple-stepped 文件读取时归一转换为 stepped（CONTEXT:580-583）", () => {
    // 历史 simple-stepped 文件不再作为独立 Mode 读取，统一归一到 stepped
    const parsed = parseParamFileObject(
      {
        version: 1,
        mode: "simple-stepped" as AppMode,
        params: {
          trayWidth: 120,
          trayDepth: 80,
          rows: [
            { id: "row-1", name: "行 1", slotIds: ["s1"] },
          ],
          slots: [
            { id: "s1", rowId: "row-1", shape: "circle", diameter: 25, x: 0, y: 0 },
          ],
          firstRowHeight: 10,
          stepHeight: 5,
          rowGap: 2,
          spacing: 5,
          outerMargin: 5,
          holeDepth: 3,
        },
      },
      "stepped",
    ) as SteppedLayoutParams;

    // 转换结果应为 stepped 参数，使用 rectangular footprint（CONTEXT:593）
    expect(parsed.footprintStyle).toBe("rectangular");
    expect(parsed.traySizingMode).toBe("fixed");
    expect(parsed.groups.length).toBe(1);
    expect(parsed.groups[0].bottomHeight).toBe(10);
    expect(parsed.slots.length).toBe(1);
    expect(parsed.slots[0].groupId).toBe("row-1");
  });

  it("拒绝以 simple-stepped 作为 expectedMode（已不再是独立 Mode）", () => {
    expect(() =>
      parseParamFileObject(
        {
          version: 1,
          mode: "simple-stepped" as AppMode,
          params: {
            trayWidth: 40,
            trayDepth: 50,
            rows: [],
            slots: [],
            firstRowHeight: 10,
            stepHeight: 5,
            rowGap: 2,
            spacing: 5,
            outerMargin: 5,
            holeDepth: 3,
          },
        },
        "simple-stepped" as AppMode,
      ),
    ).toThrow("模式不匹配");
  });

  it("rejects invalid versions and mismatched modes", () => {
    expect(() =>
      parseParamFileObject(
        { version: 99, mode: "grid", params: DEFAULT_TRAY_PARAMS },
        "grid",
      ),
    ).toThrow("不支持的版本号");

    expect(() =>
      parseParamFileObject(
        { version: 1, mode: "custom", params: CUSTOM_LAYOUT_DEFAULTS },
        "grid",
      ),
    ).toThrow("模式不匹配");
  });

  it("reports stable semantic read error codes", () => {
    const readError = (action: () => unknown) => {
      try {
        action();
        throw new Error("expected read failure");
      } catch (error) {
        expect(error).toBeInstanceOf(ParamArtifactReadError);
        return error as ParamArtifactReadError;
      }
    };

    expect(readError(() => prepareParamFileObject(null)).code).toBe(
      "invalid-content",
    );
    expect(readError(() => prepareParamFileObject({
      version: 99,
      mode: "grid",
      params: DEFAULT_TRAY_PARAMS,
    })).code).toBe("unsupported-version");
    expect(readError(() => prepareParamFileObject({
      version: 1,
      mode: "unknown",
      params: DEFAULT_TRAY_PARAMS,
    })).code).toBe("invalid-mode");
    expect(readError(() => prepareParamFileObject({
      version: 1,
      mode: "grid",
      params: null,
    })).code).toBe("invalid-params");
    expect(readError(() => prepareParamFileObject({ value: true })).code).toBe(
      "unrecognized-structure",
    );
    expect(readError(() => prepareParamFileObject({
      version: 1,
      mode: "grid",
      params: STEPPED_LAYOUT_DEFAULTS,
    })).code).toBe("mode-structure-conflict");
    expect(readError(() => parseParamFileObject(
      { version: 1, mode: "custom", params: CUSTOM_LAYOUT_DEFAULTS },
      "grid",
    )).code).toBe("mode-mismatch");

    const normalizationError = readError(() => prepareParamFileObject({
      version: 1,
      mode: "grid",
      params: { rows: 2, columns: 2 },
    }));
    expect(normalizationError.code).toBe("normalization-failed");
    expect(normalizationError.cause).toBeInstanceOf(Error);
  });

  it("imports files through FileReader and surfaces reader failures", async () => {
    const file = new File(
      [serializeParamFile("grid", DEFAULT_TRAY_PARAMS)],
      "grid.json",
      { type: "application/json" },
    );

    await expect(prepareParamImport(file)).resolves.toMatchObject({
      status: "ready",
      candidate: {
        mode: "grid",
        snapshot: { params: DEFAULT_TRAY_PARAMS },
      },
    });

    class FailingFileReader {
      result: string | ArrayBuffer | null = null;
      error: DOMException | null = new DOMException("read failed");
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;

      readAsText() {
        this.onerror?.();
      }
    }

    const previousFileReader = globalThis.FileReader;
    Object.defineProperty(globalThis, "FileReader", {
      configurable: true,
      writable: true,
      value: FailingFileReader,
    });

    await expect(prepareParamImport(file)).rejects.toMatchObject({
      code: "invalid-content",
      message: "文件读取失败",
    });

    Object.defineProperty(globalThis, "FileReader", {
      configurable: true,
      writable: true,
      value: previousFileReader,
    });
  });

  it("round-trips push-fit parameters without changing the model fingerprint", () => {
    const params = {
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "push-fit" as const,
      pushFitHexHole: { acrossFlats: 3.15, offsetX: 1.2, offsetY: -0.8 },
    };
    const parsed = parseParamFileObject(
      buildParamFile("base-converter", params),
      "base-converter",
    );

    expect(parsed).toEqual(params);
    expect(createModelGeometryFingerprint(captureModeParamSnapshot("base-converter", parsed)))
      .toBe(createModelGeometryFingerprint(captureModeParamSnapshot("base-converter", params)));
  });

  it("round-trips box parameters without changing the model fingerprint", () => {
    const params = {
      ...DEFAULT_TRAY_PARAMS,
      stackableBox: {
        ...DEFAULT_TRAY_PARAMS.stackableBox!,
        enabled: true,
        outerWidth: 200,
        outerDepth: 150,
        outerHeight: 50,
        minimumWallClearance: 2,
        xyFitClearance: 0.25,
        lidThickness: 2.4,
      },
    };
    const parsed = parseParamFileObject(
      buildParamFile("grid", params),
      "grid",
    ) as TrayParams;

    expect(parsed.stackableBox).toMatchObject({
      enabled: true,
      outerWidth: 200,
      outerDepth: 150,
      outerHeight: 50,
    });
    expect(
      createModelGeometryFingerprint(captureModeParamSnapshot("grid", parsed)),
    ).toBe(
      createModelGeometryFingerprint(captureModeParamSnapshot("grid", params)),
    );
  });

  it("rejects oversized parameter files before starting FileReader", async () => {
    const serialized = serializeParamFile("grid", DEFAULT_TRAY_PARAMS);
    let constructorCalls = 0;
    let readCalls = 0;

    class TrackingFileReader {
      result: string | ArrayBuffer | null = serialized;
      error: DOMException | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;

      constructor() {
        constructorCalls += 1;
      }

      readAsText() {
        readCalls += 1;
        this.onload?.();
      }
    }

    const createSizedFile = (size: number) => ({
      name: "grid.json",
      size,
    }) as File;
    const previousFileReader = globalThis.FileReader;
    Object.defineProperty(globalThis, "FileReader", {
      configurable: true,
      writable: true,
      value: TrackingFileReader,
    });

    try {
      await expect(prepareParamImport(
        createSizedFile(MAX_PARAM_FILE_BYTES - 1),
      )).resolves.toMatchObject({ status: "ready" });
      await expect(prepareParamImport(
        createSizedFile(MAX_PARAM_FILE_BYTES),
      )).resolves.toMatchObject({ status: "ready" });

      const oversizedRead = prepareParamImport(
        createSizedFile(MAX_PARAM_FILE_BYTES + 1),
      );
      await expect(oversizedRead).rejects.toBeInstanceOf(ParamFileSourceError);
      await expect(oversizedRead).rejects.toMatchObject({
        code: "file-too-large",
        message: "参数文件不能超过 5 MiB",
      });
      expect(constructorCalls).toBe(2);
      expect(readCalls).toBe(2);
    } finally {
      Object.defineProperty(globalThis, "FileReader", {
        configurable: true,
        writable: true,
        value: previousFileReader,
      });
    }
  });
});

describe("底部镂空参数与缓存", () => {
  function params() {
    return {
      ...CUSTOM_LAYOUT_DEFAULTS,
      slots: [{ id: "a", x: 60, y: 60, width: 60, height: 60, rotation: 0, shape: "circle" as const }],
      bottomHollowing: {
        enabled: true,
        rimWidth: 2,
        ribWidth: 2,
        magnetWallThickness: 1,
        magnetDiameter: 5,
        magnetDepth: 2,
        magnetsBySlotId: { a: [{ id: "m1", offsetX: 0, offsetY: 0 }] },
      },
    };
  }
  const fingerprint = (value: ReturnType<typeof params>) =>
    createModelGeometryFingerprint(captureModeParamSnapshot("custom", value));

  it("孔位、孔深与筋宽变化都会使模型缓存失效", () => {
    const base = params();
    const baseFingerprint = fingerprint(base);
    const moved = params();
    moved.bottomHollowing.magnetsBySlotId.a[0].offsetX = 3;
    expect(fingerprint(moved)).not.toBe(baseFingerprint);
    const deeper = params();
    deeper.bottomHollowing.magnetDepth = 2.5;
    expect(fingerprint(deeper)).not.toBe(baseFingerprint);
    const widerRib = params();
    widerRib.bottomHollowing.ribWidth = 3;
    expect(fingerprint(widerRib)).not.toBe(baseFingerprint);
    const disabled = params();
    disabled.bottomHollowing.enabled = false;
    expect(fingerprint(disabled)).not.toBe(baseFingerprint);
  });

  it("参数文件与伴随 JSON 往返保留零孔和休眠布局", () => {
    const zero = params();
    zero.bottomHollowing.magnetsBySlotId = { a: [] };
    const file = JSON.parse(serializeParamFile("custom", zero));
    expect(parseParamFileObject(file, "custom").bottomHollowing).toEqual(zero.bottomHollowing);

    const dormant = params();
    dormant.bottomHollowing.enabled = false;
    const artifact = JSON.parse(serializeCurrentParamArtifact(
      captureModeParamSnapshot("custom", dormant),
    ));
    expect(artifact.params.bottomHollowing).toEqual(dormant.bottomHollowing);
  });

  it.each(["constructor", "__proto__", "toString"])("旧槽位 ID %s 可启用镂空并往返保存孔位", (slotId) => {
    const legacy: CustomLayoutParams = {
      ...params(),
      slots: [{ ...params().slots[0], id: slotId }],
      bottomHollowing: undefined,
    };
    const importRoundTrip = (value: CustomLayoutParams) =>
      parseParamFileObject(JSON.parse(serializeParamFile("custom", value)), "custom");
    const old = importRoundTrip(legacy);
    const enabled = setBottomHollowingEnabled(old, true, { createId: () => "m1" });
    const plan = planCustomBottomHollowing({ params: enabled, centerX: 60, centerY: 60 });

    expect(plan.holes).toMatchObject([{ slotId, magnetId: "m1" }]);
    const imported = importRoundTrip(enabled);
    expect(Object.entries(imported.bottomHollowing!.magnetsBySlotId)).toEqual([
      [slotId, [{ id: "m1", offsetX: 0, offsetY: 0 }]],
    ]);

    const withoutMagnet = removeBottomHollowingMagnet(imported, slotId, "m1");
    expect(Object.entries(importRoundTrip(withoutMagnet).bottomHollowing!.magnetsBySlotId))
      .toEqual([[slotId, []]]);
  });
});

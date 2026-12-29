import { describe, expect, expectTypeOf, it } from "vitest";
import { CUSTOM_LAYOUT_DEFAULTS } from "@/lib/custom-config";
import { BASE_CONVERTER_DEFAULTS } from "@/lib/base-converter-config";
import { getBaseHoleMinBaseThickness } from "@/lib/config";
import { DEFAULT_TRAY_PARAMS } from "@/lib/grid-config";
import { updateGridParam } from "@/lib/grid-model-state";
import { planGridTrayConstruction } from "@/lib/flat-tray-construction";
import { STEPPED_LAYOUT_DEFAULTS } from "@/lib/stepped-config";
import { createDefaultStorageSteppedParams } from "@/lib/storage-stepped-config";
import historicalStepped from "@/lib/fixtures/historical-simple-stepped-base-holes.json";
import { prepareParamFileObject, readDraftParamArtifact } from "@/lib/historical-param-artifact-reader";
import {
  normalizeMagnetHoleCandidate,
  normalizeParamsForMode,
} from "@/lib/param-normalization";
import { createImportNormalizationRecorder } from "@/lib/param-import-report";
import type {
  BaseConverterParams,
  CustomLayoutParams,
  SteppedLayoutParams,
} from "@/types/custom-tray";
import type { TrayParams } from "@/types/tray";

describe("Param Normalization Catalog types", () => {
  it("keeps Mode and normalized params paired", () => {
    expectTypeOf(normalizeParamsForMode("grid", { ...DEFAULT_TRAY_PARAMS }))
      .toEqualTypeOf<TrayParams>();
    expectTypeOf(normalizeParamsForMode("custom", { ...CUSTOM_LAYOUT_DEFAULTS }))
      .toEqualTypeOf<CustomLayoutParams>();
    expectTypeOf(normalizeParamsForMode("stepped", { ...STEPPED_LAYOUT_DEFAULTS }))
      .toEqualTypeOf<SteppedLayoutParams>();
    expectTypeOf(normalizeParamsForMode("base-converter", {
      ...BASE_CONVERTER_DEFAULTS,
    })).toEqualTypeOf<BaseConverterParams>();

    if (false) {
      // @ts-expect-error grid Mode 不能消费 custom 参数。
      normalizeParamsForMode("grid", CUSTOM_LAYOUT_DEFAULTS);
    }
  });
});

describe("param normalization", () => {
  it("相切方式经参数还原保留，旧配置未记录转角方式时使用手调", () => {
    const params = { ...CUSTOM_LAYOUT_DEFAULTS, footprintStyle: "polygonal" as const, polygonCornerStyle: "tangent" as const };
    expect(normalizeParamsForMode("custom", structuredClone(params)).polygonCornerStyle).toBe("tangent");
    expect(normalizeParamsForMode("custom", { ...params, polygonCornerStyle: undefined }).polygonCornerStyle).toBe("manual");
  });

  it.each([
    ["custom", "footprintStyle", "unknown"],
    ["stepped", "footprintStyle", "polygonal"],
    ["custom", "traySizingMode", "fixed-size"],
    ["stepped", "traySizingMode", null],
    ["custom", "smoothingRadius", "20"],
    ["stepped", "smoothingRadius", "20"],
    ["custom", "disconnectDistance", "1"],
    ["stepped", "disconnectDistance", "1"],
    ["stepped", "cornerRadius", null],
    ["custom", "polygonCornerStyle", "unknown"],
  ] as const)("拒绝把 %s 无效的 %s 替换为其他外形", (mode, key, value) => {
    const defaults = mode === "custom" ? CUSTOM_LAYOUT_DEFAULTS : STEPPED_LAYOUT_DEFAULTS;
    const file = { mode, version: 2, params: { ...defaults, [key]: value } };
    expect(() => prepareParamFileObject(file)).toThrow(key);
    expect(() => readDraftParamArtifact(file, mode)).toThrow(/重建/);
    expect(file.params).toMatchObject({ [key]: value });
  });

  it("阶梯轮廓保留可靠的旧全局尺寸，拒绝丢失分组的连接条件", () => {
    const file = (group: object, bridgeRadius: unknown = 20) => ({
      mode: "stepped", version: 1, params: { ...STEPPED_LAYOUT_DEFAULTS,
        smoothingRadius: undefined, bridgeRadius, groups: [{ id: "a", bottomHeight: 10, ...group }],
      },
    });
    const legacy = readDraftParamArtifact(file({ groupSmoothingRadius: 20 }), "stepped");
    expect(legacy.groups[0]).toMatchObject({
      useGroupSmoothingRadius: false, groupSmoothingRadius: 20,
      useGroupDisconnectDistance: false, groupDisconnectDistance: 0,
    });
    expect(() => prepareParamFileObject(file({}, "20"))).toThrow("bridgeRadius");
    for (const [flag, key] of [
      ["useGroupSmoothingRadius", "groupSmoothingRadius"],
      ["useGroupDisconnectDistance", "groupDisconnectDistance"],
    ]) {
      for (const invalid of [
        { [flag]: "true", [key]: 1 }, { [flag]: true }, { [flag]: true, [key]: "1" }, { [key]: 1 },
      ]) {
        expect(() => prepareParamFileObject(file(invalid))).toThrow("groups[0].");
        expect(() => readDraftParamArtifact(file(invalid), "stepped")).toThrow(/重建/);
      }
    }
  });

  it("直边圆角支持 30mm 且经快照还原保留，其他样式维持原有上限", () => {
    const polygonal = normalizeParamsForMode("custom", {
      ...CUSTOM_LAYOUT_DEFAULTS, footprintStyle: "polygonal", cornerRadius: 30,
    });
    expect(polygonal.cornerRadius).toBe(30);
    expect(normalizeParamsForMode("custom", structuredClone(polygonal)).cornerRadius).toBe(30);
    expect(normalizeParamsForMode("custom", { ...polygonal, cornerRadius: 100 }).cornerRadius).toBe(30);
    for (const footprintStyle of ["rectangular", "contoured"] as const) {
      expect(normalizeParamsForMode("custom", { ...polygonal, footprintStyle }).cornerRadius).toBe(10);
    }
  });

  it("自定义导入保留直边样式并关闭盒体", () => {
    const custom = normalizeParamsForMode("custom", {
      ...CUSTOM_LAYOUT_DEFAULTS, footprintStyle: "polygonal",
      traySizingMode: "fixed", smoothingRadius: 23,
      stackableBox: { ...CUSTOM_LAYOUT_DEFAULTS.stackableBox!, enabled: true },
    });
    expect(custom).toMatchObject({ footprintStyle: "polygonal", traySizingMode: "fixed",
      smoothingRadius: 23, stackableBox: { enabled: false } });
  });

  it("自定义模式默认启用磁吸孔并使用 25mm 磁片", () => {
    expect(CUSTOM_LAYOUT_DEFAULTS).toMatchObject({
      baseHoleStructure: "magnetic-base-hole",
      smallBaseHoleSize: "25",
    });

    const normalized = normalizeParamsForMode("custom", {
      ...CUSTOM_LAYOUT_DEFAULTS,
      slots: [{
        id: "custom-25",
        x: 130,
        y: 130,
        shape: "circle",
        width: 25,
        height: 25,
        rotation: 0,
      }],
    }) as CustomLayoutParams;

    expect(normalized.baseHoleStructure).toBe("magnetic-base-hole");
    expect(normalized.smallBaseHoleSize).toBe("25");
    expect(normalized.baseHoleSize).toBe("25");
  });

  it("recognizes legacy 100mm slots across all modes", () => {
    const grid = normalizeParamsForMode("grid", {
      ...DEFAULT_TRAY_PARAMS,
      holeDiameter: 100,
      slotDefinitionId: undefined,
      slotDiameter: undefined,
    } as unknown as TrayParams) as TrayParams;
    const custom = normalizeParamsForMode("custom", {
      ...CUSTOM_LAYOUT_DEFAULTS,
      slots: [
        {
          id: "custom-100",
          x: 100,
          y: 100,
          shape: "circle",
          width: 100,
          height: 100,
          rotation: 0,
        },
      ],
    } as unknown as CustomLayoutParams) as CustomLayoutParams;
    const stepped = normalizeParamsForMode("stepped", {
      ...STEPPED_LAYOUT_DEFAULTS,
      slots: [
        {
          id: "stepped-100",
          x: 100,
          y: 100,
          shape: "circle",
          width: 100,
          height: 100,
          rotation: 0,
          groupId: STEPPED_LAYOUT_DEFAULTS.groups[0].id,
        },
      ],
    } as unknown as SteppedLayoutParams) as SteppedLayoutParams;

    expect(grid).toMatchObject({
      slotDefinitionId: "circle-100",
      slotDiameter: 100.4,
    });
    expect(custom.slots[0]).toMatchObject({
      slotDefinitionId: "circle-100",
      slotWidth: 100.4,
      slotHeight: 100.4,
    });
    expect(stepped.slots[0]).toMatchObject({
      slotDefinitionId: "circle-100",
      slotWidth: 100.4,
      slotHeight: 100.4,
    });
  });

  it("defaults legacy custom params to auto sizing and clamps fixed dimensions", () => {
    const legacy = normalizeParamsForMode("custom", {
      ...CUSTOM_LAYOUT_DEFAULTS,
      traySizingMode: undefined,
      trayWidth: 5,
      trayDepth: 6000,
    } as unknown as CustomLayoutParams) as CustomLayoutParams;
    const fixed = normalizeParamsForMode("custom", {
      ...CUSTOM_LAYOUT_DEFAULTS,
      traySizingMode: "fixed",
      trayWidth: 10.1,
      trayDepth: 249.7,
    } as CustomLayoutParams) as CustomLayoutParams;

    expect(legacy.traySizingMode).toBe("auto");
    expect(legacy.trayWidth).toBe(10);
    expect(legacy.trayDepth).toBe(5000);
    expect(fixed).toMatchObject({
      traySizingMode: "fixed",
      trayWidth: 10.1,
      trayDepth: 249.7,
    });
  });

  it("normalizes grid params without requiring a param file wrapper", () => {
    const normalized = normalizeParamsForMode("grid", {
      ...DEFAULT_TRAY_PARAMS,
      rows: 2,
      columns: 2,
      holeDiameter: 32,
      slotDiameter: undefined,
      halfCircleSlots: true,
      basePlateOnly: undefined,
      baseHoleStructure: undefined,
      enableBaseHole: undefined,
    } as unknown as TrayParams) as TrayParams;

    expect(normalized.halfCircleSlots).toBe(false);
    expect(normalized.basePlateOnly).toBe(false);
    expect(normalized.baseHoleStructure).toBe("none");
    expect(normalized.enableBaseHole).toBeUndefined();
    expect(normalized.slotDefinitionId).toBe("circle-32");
    expect(normalized.slotDiameter).toBeCloseTo(32.4, 5);
  });

  it("磁吸孔启用时自动提高网格底板厚度", () => {
    const normalized = normalizeParamsForMode("grid", {
      ...DEFAULT_TRAY_PARAMS,
      enableBaseHole: true,
      baseThickness: 1,
    } as TrayParams) as TrayParams;

    expect(normalized.baseHoleStructure).toBe("magnetic-base-hole");
    expect(normalized.enableBaseHole).toBeUndefined();
    expect(normalized.baseThickness).toBe(2.4);
  });

  it("磁吸孔启用时自动提高自定义底板厚度", () => {
    const normalized = normalizeParamsForMode("custom", {
      ...CUSTOM_LAYOUT_DEFAULTS,
      baseHoleStructure: undefined,
      enableBaseHole: true,
      baseThickness: 1,
      slots: [
        {
          id: "custom-60",
          x: 80,
          y: 80,
          shape: "circle",
          width: 60,
          height: 60,
          rotation: 0,
        },
      ],
    } as unknown as CustomLayoutParams) as CustomLayoutParams;

    expect(normalized.baseHoleStructure).toBe("magnetic-base-hole");
    expect(normalized.enableBaseHole).toBeUndefined();
    expect(normalized.baseHoleSize).toBe("40");
    expect(normalized.baseThickness).toBe(2.4);
  });

  it("migrates stepped legacy groups before slot snapshots and derived clamps", () => {
    const normalized = normalizeParamsForMode("stepped", {
      trayWidth: 40,
      trayDepth: 300,
      spacing: 1,
      holeDepth: 3,
      bridgeRadius: 25,
      slots: [
        {
          id: "",
          x: 20,
          y: 30,
          shape: "ellipse",
          width: 40,
          height: 25,
          rotation: -45,
          bottomHeight: 8,
        },
      ],
    } as unknown as SteppedLayoutParams) as SteppedLayoutParams;

    expect(normalized.groups).toHaveLength(1);
    expect(normalized).not.toHaveProperty("activeGroupId");
    expect(normalized.groups[0]).toMatchObject({
      bottomHeight: 8,
      groupSmoothingRadius: 25,
    });
    expect(normalized.groups[0].splitPartGroupId).toBeUndefined();
    expect(normalized.slots[0]).toMatchObject({
      shape: "ellipse",
      width: 40,
      height: 25,
      rotation: 315,
      groupId: normalized.groups[0].id,
    });
    expect(normalized.slots[0].slotDefinitionId).toBeUndefined();
    expect("bottomHeight" in normalized.slots[0]).toBe(false);
    expect("bridgeRadius" in (normalized as unknown as Record<string, unknown>)).toBe(
      false,
    );
    expect(normalized.trayWidth).toBe(50);
    expect(normalized.trayDepth).toBe(300);
    expect(normalized.spacing).toBe(1);
    expect(normalized.smoothingRadius).toBe(25);
    expect(normalized.splitGrooveDepth).toBe(
      STEPPED_LAYOUT_DEFAULTS.splitGrooveDepth,
    );
    expect(normalized.splitGrooveType).toBe("profile");
  });

  it("保留自定义与阶梯模式的零间距和零边界间距", () => {
    const custom = normalizeParamsForMode("custom", {
      ...CUSTOM_LAYOUT_DEFAULTS,
      spacing: 0,
      boundarySpacing: 0,
      boundarySpacingIndependent: true,
    } as CustomLayoutParams) as CustomLayoutParams;
    const stepped = normalizeParamsForMode("stepped", {
      ...STEPPED_LAYOUT_DEFAULTS,
      spacing: 0,
    } as unknown as SteppedLayoutParams) as SteppedLayoutParams;

    expect(custom.spacing).toBe(0);
    expect(custom.boundarySpacing).toBe(0);
    expect(stepped.spacing).toBe(0);
  });

  it("保留阶梯拆件归并目标并清理单独导出的空值和自身引用", () => {
    const normalized = normalizeParamsForMode("stepped", {
      trayWidth: 260,
      trayDepth: 260,
      groups: [
        {
          id: "low",
          name: "低组",
          color: "#22c55e",
          bottomHeight: 10,
          useGroupSmoothingRadius: false,
          groupSmoothingRadius: 60,
          useGroupDisconnectDistance: false,
          groupDisconnectDistance: 0,
          splitPartGroupId: "high",
        },
        {
          id: "high",
          name: "高组",
          color: "#3b82f6",
          bottomHeight: 20,
          useGroupSmoothingRadius: false,
          groupSmoothingRadius: 60,
          useGroupDisconnectDistance: false,
          groupDisconnectDistance: 0,
          splitPartGroupId: "high",
        },
        {
          id: "mid",
          name: "中组",
          color: "#f97316",
          bottomHeight: 15,
          useGroupSmoothingRadius: false,
          groupSmoothingRadius: 60,
          useGroupDisconnectDistance: false,
          groupDisconnectDistance: 0,
          splitPartGroupId: null,
        },
      ],
      activeGroupId: "low",
      slots: [
        {
          id: "slot-1",
          x: 80,
          y: 90,
          shape: "circle",
          width: 40,
          height: 40,
          rotation: 0,
          groupId: "low",
        },
      ],
      spacing: 5,
      holeDepth: 3,
      splitGrooveDepth: STEPPED_LAYOUT_DEFAULTS.splitGrooveDepth,
      enableSplitRecess: STEPPED_LAYOUT_DEFAULTS.enableSplitRecess,
      splitGrooveType: STEPPED_LAYOUT_DEFAULTS.splitGrooveType,
      enableSplitLocators: STEPPED_LAYOUT_DEFAULTS.enableSplitLocators,
      smoothingRadius: 60,
      disconnectDistance: 0,
      enableBaseHole: false,
      baseHoleSize: "25",
    } as unknown as SteppedLayoutParams) as SteppedLayoutParams;

    expect(normalized.groups.map((group) => group.id)).toEqual([
      "low",
      "high",
      "mid",
    ]);
    expect(normalized.groups[0].splitPartGroupId).toBe("high");
    expect(normalized.groups[1].splitPartGroupId).toBeUndefined();
    expect(normalized.groups[2].splitPartGroupId).toBeUndefined();
    expect(normalized.slots[0]).toMatchObject({
      groupId: "low",
      slotDefinitionId: "circle-40",
      slotWidth: 40.4,
      slotHeight: 40.4,
    });
  });

  it.each(["missing", 3, "legacy-group-1"])("拆件归并目标 %s 不能被删除或绑定到自动编号", splitPartGroupId => {
    const group = STEPPED_LAYOUT_DEFAULTS.groups[0];
    const params = {
      ...STEPPED_LAYOUT_DEFAULTS, enableSplitAssembly: true,
      groups: [{ ...group, splitPartGroupId }, { ...group, id: undefined }],
    };
    expect(() => readDraftParamArtifact({ version: 2, mode: "stepped", params }, "stepped"))
      .toThrow(/groups\[0\]\.splitPartGroupId.*重建/);
  });

  it("fills stepped base hole defaults and raises group height for magnetic holes", () => {
    const normalized = normalizeParamsForMode("stepped", {
      ...STEPPED_LAYOUT_DEFAULTS,
      holeDepth: 4,
      baseHoleStructure: undefined,
      enableBaseHole: true,
      baseHoleSize: "25",
      groups: [
        {
          ...STEPPED_LAYOUT_DEFAULTS.groups[0],
          id: "group-1",
          bottomHeight: 5,
        },
      ],
      activeGroupId: "group-1",
      slots: [
        {
          id: "slot-1",
          x: 100,
          y: 120,
          shape: "circle",
          width: 60,
          height: 60,
          rotation: 0,
          groupId: "group-1",
        },
      ],
    } as unknown as SteppedLayoutParams) as SteppedLayoutParams;

    expect(normalized.baseHoleSize).toBe("40");
    expect(normalized.baseHoleStructure).toBe("magnetic-base-hole");
    expect(normalized.enableBaseHole).toBeUndefined();
    expect(normalized.groups[0].bottomHeight).toBeCloseTo(
      4 + getBaseHoleMinBaseThickness("40"),
      5,
    );
  });

  it("fills and clamps stepped magnet post hole params while preserving a 1mm bottom wall", () => {
    const normalized = normalizeParamsForMode("stepped", {
      ...STEPPED_LAYOUT_DEFAULTS,
      holeDepth: 3,
      baseHoleStructure: "magnet-post-hole",
      magnetPostHoleDiameter: 99,
      magnetPostHoleDepth: 4,
      groups: [{ ...STEPPED_LAYOUT_DEFAULTS.groups[0], bottomHeight: 5 }],
      slots: [{
        id: "ellipse-slot",
        x: 100,
        y: 100,
        shape: "ellipse",
        width: 40,
        height: 25,
        rotation: 0,
        groupId: STEPPED_LAYOUT_DEFAULTS.groups[0].id,
      }],
    } as SteppedLayoutParams) as SteppedLayoutParams;

    expect(normalized.magnetPostHoleDiameter).toBe(15);
    expect(normalized.magnetPostHoleDepth).toBe(3);
    expect(normalized.groups[0].bottomHeight).toBe(7);
  });

  it.each([0, 1.2, 2, 3.4, 10, undefined])("阶梯参数和草稿保留装配槽深度 %s", (splitGrooveDepth) => {
    const params = { ...STEPPED_LAYOUT_DEFAULTS, enableSplitAssembly: true, splitGrooveDepth };
    const expected = splitGrooveDepth ?? STEPPED_LAYOUT_DEFAULTS.splitGrooveDepth;
    for (const mode of ["stepped", "stepped-cad"]) {
      const file = { version: 1, mode, params };
      const prepared = prepareParamFileObject(file);
      expect(prepared.status).toBe("ready");
      if (prepared.status === "ready") expect(prepared.candidate.snapshot.params).toMatchObject({ splitGrooveDepth: expected });
      expect(readDraftParamArtifact(file, "stepped").splitGrooveDepth).toBe(expected);
    }
  });

  it.each([[-1, 0], [99, 10]])("越界装配槽深度 %s 导入时报告调整，草稿阻止自动修改", (value, expected) => {
    const params = { ...STEPPED_LAYOUT_DEFAULTS, splitGrooveDepth: value };
    const { recorder, adjustments } = createImportNormalizationRecorder();
    expect(normalizeMagnetHoleCandidate("stepped", params, recorder).splitGrooveDepth).toBe(expected);
    expect(adjustments).toContainEqual(expect.objectContaining({
      path: "splitGrooveDepth", previousValue: value, normalizedValue: expected,
    }));
    expect(() => readDraftParamArtifact({ version: 1, mode: "stepped", params }, "stepped")).toThrow(/重建/);
  });

  it.each([
    ["enableSplitAssembly", "true"], ["enableSplitLocators", "true"], ["enableSplitRecess", null],
    ["splitGrooveType", "invalid"], ["splitAssemblyMode", "unknown"], ["splitGrooveDepth", "2"],
  ] as const)("阶梯分件无法辨认 %s 时不能替换装配结构", (key, value) => {
    for (const mode of ["stepped", "stepped-cad"]) {
      const file = { version: 1, mode, params: {
        ...STEPPED_LAYOUT_DEFAULTS, enableSplitAssembly: true, enableSplitRecess: true, [key]: value,
      } };
      expect(() => prepareParamFileObject(file)).toThrow(key);
      expect(() => readDraftParamArtifact(file, "stepped")).toThrow(/重建/);
    }
  });

  it("旧阶梯装配方式只补未记录的选项，保留明确关闭与内缩槽", () => {
    const file = { version: 1, mode: "stepped-cad", params: {
      ...STEPPED_LAYOUT_DEFAULTS, enableSplitAssembly: false, enableSplitRecess: undefined,
      enableSplitLocators: false, splitAssemblyMode: "locator-recess", splitGrooveType: "inset",
    } };
    const restored = readDraftParamArtifact(file, "stepped");
    expect(restored).toMatchObject({
      enableSplitAssembly: false, enableSplitRecess: true, enableSplitLocators: false, splitGrooveType: "inset",
    });
    expect(restored).not.toHaveProperty("splitAssemblyMode");
  });

  it("旧自定义文件缺失 footprintStyle 时默认 rectangular 并保留显式 contoured", () => {
    const legacy = normalizeParamsForMode("custom", {
      trayWidth: 100,
      trayDepth: 100,
      slots: [],
      spacing: 5,
      boundarySpacing: 5,
      boundarySpacingIndependent: false,
      baseThickness: 3,
      holeDepth: 3,
      cornerRadius: 4,
      sideBevelWidth: 0,
    } as unknown as CustomLayoutParams) as CustomLayoutParams;
    expect(legacy.footprintStyle).toBe("rectangular");
    expect(legacy.smoothingRadius).toBe(60);
    expect(legacy.disconnectDistance).toBe(0);

    const explicitContoured = normalizeParamsForMode("custom", {
      ...CUSTOM_LAYOUT_DEFAULTS,
      footprintStyle: "contoured",
    } as CustomLayoutParams) as CustomLayoutParams;
    expect(explicitContoured.footprintStyle).toBe("contoured");
  });

  it("旧阶梯文件缺失 footprintStyle 时默认 contoured 并补全 rectangular 专属字段", () => {
    const legacy = normalizeParamsForMode("stepped", {
      trayWidth: 100,
      trayDepth: 100,
      groups: [
        {
          id: "g1",
          name: "组 1",
          color: "#22c55e",
          bottomHeight: 10,
          useGroupSmoothingRadius: false,
          groupSmoothingRadius: 60,
          useGroupDisconnectDistance: false,
          groupDisconnectDistance: 0,
        },
      ],
      slots: [],
      activeGroupId: "g1",
      spacing: 5,
      holeDepth: 3,
      smoothingRadius: 60,
      disconnectDistance: 0,
    } as unknown as SteppedLayoutParams) as SteppedLayoutParams;
    expect(legacy.footprintStyle).toBe("contoured");
    expect(legacy.boundarySpacing).toBe(5);
    expect(legacy.boundarySpacingIndependent).toBe(false);
    expect(legacy.traySizingMode).toBe("auto");
    expect(typeof legacy.cornerRadius).toBe("number");

    const explicitRect = normalizeParamsForMode("stepped", {
      ...STEPPED_LAYOUT_DEFAULTS,
      footprintStyle: "rectangular",
      boundarySpacing: 8,
      boundarySpacingIndependent: true,
    } as SteppedLayoutParams) as SteppedLayoutParams;
    expect(explicitRect.footprintStyle).toBe("rectangular");
    expect(explicitRect.boundarySpacing).toBe(8);
  });

  it("阶梯未启用独立边界间距时 boundarySpacing 跟随 spacing", () => {
    const normalized = normalizeParamsForMode("stepped", {
      ...STEPPED_LAYOUT_DEFAULTS,
      spacing: 7,
      boundarySpacing: 3,
      boundarySpacingIndependent: false,
    } as SteppedLayoutParams) as SteppedLayoutParams;
    expect(normalized.boundarySpacing).toBe(7);

    const independent = normalizeParamsForMode("stepped", {
      ...STEPPED_LAYOUT_DEFAULTS,
      spacing: 7,
      boundarySpacing: 3,
      boundarySpacingIndependent: true,
    } as SteppedLayoutParams) as SteppedLayoutParams;
    expect(independent.boundarySpacing).toBe(3);
  });

  it("旧网格文件缺失堆叠盒体参数时补为关闭状态并记录导入说明", () => {
    const { recorder, adjustments } = createImportNormalizationRecorder();
    const legacy = normalizeParamsForMode("grid", {
      ...DEFAULT_TRAY_PARAMS,
      stackableBox: undefined,
    } as unknown as TrayParams, recorder) as TrayParams;

    expect(legacy.stackableBox).toBeDefined();
    expect(legacy.stackableBox!.enabled).toBe(false);

    const boxDefault = adjustments.find(
      (item) => item.path === "stackableBox",
    );
    expect(boxDefault).toMatchObject({
      category: "default",
      reason: "旧文件未记录堆叠盒体参数，按普通托盘处理",
    });
  });

  it("旧自定义文件缺失堆叠盒体参数时同样补为关闭状态", () => {
    const legacy = normalizeParamsForMode("custom", {
      ...CUSTOM_LAYOUT_DEFAULTS,
      stackableBox: undefined,
    } as unknown as CustomLayoutParams) as CustomLayoutParams;
    expect(legacy.stackableBox?.enabled).toBe(false);
  });

  it("启用的盒体不能丢掉盖子或被默认配合尺寸替换，关闭时保留旧版休眠规则", () => {
    const box = { ...DEFAULT_TRAY_PARAMS.stackableBox!, enabled: true, outerWidth: 63.2, xyFitClearance: 0.35 };
    for (const [mode, params] of [["grid", DEFAULT_TRAY_PARAMS], ["custom", CUSTOM_LAYOUT_DEFAULTS]] as const) {
      const file = (stackableBox: unknown) => ({ version: 2, mode, params: { ...params, stackableBox } });
      for (const [field, invalid] of [
        ["stackableBox", null], ["stackableBox", []], ["stackableBox.enabled", {}],
        ["stackableBox.enabled", { ...box, enabled: "true" }],
        ["stackableBox.outerWidth", { ...box, outerWidth: "63.2" }],
        ["stackableBox.outerDepth", { ...box, outerDepth: 0 }],
        ["stackableBox.outerHeight", { ...box, outerHeight: undefined }],
        ["stackableBox.minimumWallClearance", { ...box, minimumWallClearance: -1 }],
        ["stackableBox.xyFitClearance", { ...box, xyFitClearance: undefined }],
        ["stackableBox.lidThickness", { ...box, lidThickness: null }],
      ] as const) {
        expect(() => prepareParamFileObject(file(invalid))).toThrow(field);
        expect(() => readDraftParamArtifact(file(invalid), mode)).toThrow(/重建/);
      }
      expect(readDraftParamArtifact(file(box), mode).stackableBox).toEqual(box);
      expect(readDraftParamArtifact(file({ enabled: false }), mode).stackableBox).toEqual(DEFAULT_TRAY_PARAMS.stackableBox);
    }
  });

  it("堆叠盒体禁用时仍按允许范围规范化休眠值", () => {
    const normalized = normalizeParamsForMode("grid", {
      ...DEFAULT_TRAY_PARAMS,
      stackableBox: {
        enabled: false,
        outerWidth: 5,
        outerDepth: 99999,
        outerHeight: -3,
        minimumWallClearance: 999,
        xyFitClearance: 0,
        lidThickness: 500,
      },
    } as unknown as TrayParams) as TrayParams;

    expect(normalized.stackableBox).toMatchObject({
      enabled: false,
      outerWidth: 30,
      outerDepth: 5000,
      outerHeight: 1,
      minimumWallClearance: 20,
      xyFitClearance: 0.25,
      lidThickness: 4.0,
    });
  });

  it("网格半圆槽与盒体同时出现时关闭半圆槽", () => {
    const { recorder, adjustments } = createImportNormalizationRecorder();
    const normalized = normalizeParamsForMode("grid", {
      ...DEFAULT_TRAY_PARAMS,
      rows: 1,
      columns: 3,
      halfCircleSlots: true,
      slotShape: "circle",
      stackableBox: {
        ...DEFAULT_TRAY_PARAMS.stackableBox!,
        enabled: true,
      },
    } as unknown as TrayParams, recorder) as TrayParams;

    expect(normalized.halfCircleSlots).toBe(false);
    expect(normalized.stackableBox?.enabled).toBe(true);
    expect(adjustments).toContainEqual(
      expect.objectContaining({
        path: "halfCircleSlots",
        category: "behavior",
        reason: "堆叠盒体结构不支持半圆槽，已切换为完整槽",
      }),
    );
  });

  it("贴合轮廓自定义托盘启用盒体时关闭盒体并保留参数", () => {
    const { recorder, adjustments } = createImportNormalizationRecorder();
    const normalized = normalizeParamsForMode("custom", {
      ...CUSTOM_LAYOUT_DEFAULTS,
      footprintStyle: "contoured",
      stackableBox: {
        ...CUSTOM_LAYOUT_DEFAULTS.stackableBox,
        enabled: true,
      },
    } as unknown as CustomLayoutParams, recorder) as CustomLayoutParams;

    expect(normalized.footprintStyle).toBe("contoured");
    expect(normalized.stackableBox?.enabled).toBe(false);
    expect(adjustments).toContainEqual(
      expect.objectContaining({
        path: "stackableBox.enabled",
        category: "behavior",
        reason: "贴合轮廓自定义托盘不支持堆叠盒体，已关闭",
      }),
    );
  });
});

describe("底部镂空参数归一化", () => {
  const slot = (id: string) => ({
    id,
    x: 100,
    y: 100,
    width: 25,
    height: 25,
    rotation: 0,
    shape: "circle" as const,
    slotWidth: 25.4,
    slotHeight: 25.4,
  });

  it("旧自定义文件没有配置时默认关闭且不改变原几何", () => {
    const { recorder, adjustments } = createImportNormalizationRecorder();
    const legacy = { ...CUSTOM_LAYOUT_DEFAULTS, slots: [slot("a")] } as unknown as Record<string, unknown>;
    delete legacy.bottomHollowing;
    const normalized = normalizeParamsForMode(
      "custom",
      legacy as unknown as CustomLayoutParams,
      recorder,
    );
    expect(normalized.bottomHollowing).toEqual({
      enabled: false,
      rimWidth: 2,
      ribWidth: 2,
      magnetWallThickness: 1,
      magnetDiameter: 5,
      magnetDepth: 2,
      magnetsBySlotId: {},
    });
    expect(normalized.slots).toHaveLength(1);
    // 旧磁吸孔底厚补全仍然生效
    expect(normalized.baseThickness).toBe(
      Math.max(CUSTOM_LAYOUT_DEFAULTS.baseThickness, getBaseHoleMinBaseThickness("25"), getBaseHoleMinBaseThickness("40")),
    );
    expect(adjustments).toContainEqual(
      expect.objectContaining({ path: "bottomHollowing", category: "default" }),
    );
  });

  it("开启但缺少映射时补一个中心孔，空数组保持零孔，重复归一化幂等", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      slots: [slot("a"), slot("b")],
      bottomHollowing: {
        ...CUSTOM_LAYOUT_DEFAULTS.bottomHollowing!,
        enabled: true,
        magnetsBySlotId: { b: [] },
      },
    } as CustomLayoutParams;
    const once = normalizeParamsForMode("custom", structuredClone(params));
    expect(once.bottomHollowing?.magnetsBySlotId.a).toHaveLength(1);
    expect(once.bottomHollowing?.magnetsBySlotId.a[0]).toMatchObject({ offsetX: 0, offsetY: 0 });
    expect(once.bottomHollowing?.magnetsBySlotId.b).toEqual([]);
    const twice = normalizeParamsForMode("custom", structuredClone(once));
    expect(twice.bottomHollowing).toEqual(once.bottomHollowing);
  });

  it("清理孤立槽位映射并报告", () => {
    const { recorder, adjustments } = createImportNormalizationRecorder();
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      slots: [slot("a")],
      bottomHollowing: {
        ...CUSTOM_LAYOUT_DEFAULTS.bottomHollowing!,
        magnetsBySlotId: {
          a: [{ id: "m1", offsetX: 1, offsetY: 2 }],
          ghost: [{ id: "m2", offsetX: 0, offsetY: 0 }],
        },
      },
    } as CustomLayoutParams;
    const normalized = normalizeParamsForMode("custom", structuredClone(params), recorder);
    expect(normalized.bottomHollowing?.magnetsBySlotId.ghost).toBeUndefined();
    expect(normalized.bottomHollowing?.magnetsBySlotId.a).toEqual([
      { id: "m1", offsetX: 1, offsetY: 2 },
    ]);
    expect(adjustments).toContainEqual(expect.objectContaining({
      path: "bottomHollowing.magnetsBySlotId",
      category: "migration",
    }));
  });

  it("重复磁铁 ID 做确定性修复且再次归一化不再变化", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      slots: [slot("a")],
      bottomHollowing: {
        ...CUSTOM_LAYOUT_DEFAULTS.bottomHollowing!,
        magnetsBySlotId: {
          a: [
            { id: "dup", offsetX: 0, offsetY: 0 },
            { id: "dup", offsetX: 6, offsetY: 0 },
            { offsetX: 0, offsetY: 6 } as never,
          ],
        },
      },
    } as CustomLayoutParams;
    const once = normalizeParamsForMode("custom", structuredClone(params));
    const ids = once.bottomHollowing!.magnetsBySlotId.a.map((magnet) => magnet.id);
    expect(new Set(ids).size).toBe(3);
    const twice = normalizeParamsForMode("custom", structuredClone(once));
    expect(twice.bottomHollowing?.magnetsBySlotId.a).toEqual(
      once.bottomHollowing?.magnetsBySlotId.a,
    );
  });

  it("非有限坐标、错误数组或对象结构拒绝导入", () => {
    const base = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      slots: [slot("a")],
    } as CustomLayoutParams;
    const invalidConfigs: unknown[] = [
      { ...base.bottomHollowing!, magnetsBySlotId: { a: [{ id: "m", offsetX: Number.NaN, offsetY: 0 }] } },
      { ...base.bottomHollowing!, magnetsBySlotId: { a: "not-an-array" } },
      { ...base.bottomHollowing!, magnetsBySlotId: [] },
      { ...base.bottomHollowing!, rimWidth: -1 },
      { ...base.bottomHollowing!, ribWidth: Number.POSITIVE_INFINITY },
    ];
    for (const bottomHollowing of invalidConfigs) {
      expect(() => normalizeParamsForMode("custom", {
        ...structuredClone(base),
        bottomHollowing,
      } as unknown as CustomLayoutParams)).toThrow();
    }
  });

  it("开启镂空时不沿用旧底孔的自动抬高", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      baseThickness: 3,
      slots: [slot("a")],
      bottomHollowing: {
        ...CUSTOM_LAYOUT_DEFAULTS.bottomHollowing!,
        enabled: true,
        magnetDepth: 2,
        magnetsBySlotId: { a: [{ id: "m", offsetX: 0, offsetY: 0 }] },
      },
    } as CustomLayoutParams;
    const normalized = normalizeParamsForMode("custom", structuredClone(params));
    expect(normalized.baseThickness).toBe(3);
    expect(normalized.bottomHollowing?.magnetDepth).toBe(2);
  });

  it("关闭镂空时恢复旧底孔补全", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      baseThickness: 1,
      baseHoleStructure: "magnet-post-hole" as const,
      slots: [slot("a")],
      bottomHollowing: {
        ...CUSTOM_LAYOUT_DEFAULTS.bottomHollowing!,
        enabled: false,
      },
    } as CustomLayoutParams;
    const normalized = normalizeParamsForMode("custom", structuredClone(params));
    expect(normalized.baseThickness).toBe(3);
  });
});
it("给旧网格中心孔补全承载厚度，保留新布局原有底板尺寸", () => {
  const params = {
    ...DEFAULT_TRAY_PARAMS,
    baseThickness: 3,
    baseHoleStructure: "magnet-post-hole" as const,
    magnetPostHoleDepth: 3,
  };
  expect(normalizeParamsForMode("grid", { ...params }).baseThickness).toBe(4);
  expect(normalizeParamsForMode("grid", {
    ...params,
    magnetPostHoles: {
      schemaVersion: 1,
      defaultPattern: { diameter: 5, depth: 2, holes: [] },
      overridesByTargetId: {},
    },
  }).baseThickness).toBe(3);
});

it("内部候选保持原始镂空来源，并对旧重复孔 ID 做可重复修复", () => {
  const raw = { ...CUSTOM_LAYOUT_DEFAULTS };
  delete raw.bottomHollowing;
  const first = normalizeMagnetHoleCandidate("custom", raw);
  expect(first.bottomHollowing?.magnetPostHoles).toBeUndefined();
  const legacy = {
    ...raw,
    slots: [{ id: "a", x: 50, y: 50, width: 32, height: 32, shape: "circle" as const, rotation: 0 }],
    bottomHollowing: {
      ...CUSTOM_LAYOUT_DEFAULTS.bottomHollowing!,
      enabled: true,
      magnetsBySlotId: { a: [
        { id: "same", offsetX: 0, offsetY: 0 },
        { id: "same", offsetX: 6, offsetY: 0 },
      ] },
    },
  };
  const readLayout = () => normalizeMagnetHoleCandidate("custom", legacy).bottomHollowing?.magnetPostHoles;
  const result = readLayout();
  expect(result?.overridesByTargetId.a.holes.map(({ id }) => id)).toEqual(["same", "a:magnet-1"]);
  expect(readLayout()).toEqual(result);
});

it("JSON 指数溢出在旧格式迁移和范围调整前按原字段拒绝", () => {
  const overflow = JSON.parse("1e400");
  const old = { ...historicalStepped, params: { ...historicalStepped.params, trayWidth: overflow } };
  const grouped = { version: 2, mode: "stepped", params: { ...STEPPED_LAYOUT_DEFAULTS,
    groups: [{ ...STEPPED_LAYOUT_DEFAULTS.groups[0], bottomHeight: -overflow }] } };
  for (const [input, path] of [[old, "params.trayWidth"], [grouped, "params.groups[0].bottomHeight"]] as const) {
    expect(() => prepareParamFileObject(input)).toThrow(path);
    expect(() => readDraftParamArtifact(input, "stepped")).toThrow(path);
  }
});

describe("旧文件的有效间距与槽形", () => {
  it.each([
    ["spacingIndependent", { spacingIndependent: "true", spacingX: 8, spacingY: 2 }],
    ["spacingIndependent", { spacingIndependent: undefined, spacingX: 8, spacingY: 2 }],
    ["spacingX", { spacingIndependent: true, spacingX: "8" }],
    ["spacingY", { spacingIndependent: true, spacingY: undefined }],
    ["halfCircleSlots", { rows: 1, halfCircleSlots: "true" }],
    ["zeroSpacingTolerance", { slotShape: "rectangle", spacing: 0, zeroSpacingTolerance: "2" }],
  ] as const)("网格 %s 损坏时不能用默认值改变托盘几何", (key, patch) => {
    const file = { version: 2, mode: "grid", params: { ...DEFAULT_TRAY_PARAMS, ...patch } };
    expect(() => prepareParamFileObject(file)).toThrow(key);
    expect(() => readDraftParamArtifact(file, "grid")).toThrow(/重建/);
  });

  it("独立边距必须有明确尺寸，斜角和开关不能从损坏的字段恢复为默认值", () => {
    for (const [mode, params] of [
      ["grid", DEFAULT_TRAY_PARAMS], ["custom", CUSTOM_LAYOUT_DEFAULTS], ["stepped", STEPPED_LAYOUT_DEFAULTS],
    ] as const) {
      for (const patch of [
        { boundarySpacingIndependent: 1 },
        { boundarySpacingIndependent: undefined, boundarySpacing: 7.3 },
        { boundarySpacingIndependent: true, boundarySpacing: null },
        { boundarySpacingIndependent: true, boundarySpacing: undefined },
      ]) {
        const file = { version: 1, mode, params: { ...params, ...patch } };
        expect(() => prepareParamFileObject(file)).toThrow(/boundarySpacing.*重建/);
        expect(() => readDraftParamArtifact(file, mode)).toThrow("boundarySpacing");
      }
      if (mode !== "stepped") {
        const file = { version: 2, mode, params: { ...params, sideBevelWidth: "1.5" } };
        expect(() => prepareParamFileObject(file)).toThrow(/sideBevelWidth.*重建/);
      }
    }
  });

  it("可还原的统一间距和独立零间距保持原值", () => {
    const params = { ...DEFAULT_TRAY_PARAMS, spacing: 3, spacingIndependent: undefined, spacingX: undefined,
      spacingY: undefined, boundarySpacingIndependent: undefined, boundarySpacing: undefined, sideBevelWidth: undefined };
    const file = { version: 1, mode: "grid", params };
    expect(readDraftParamArtifact(file, "grid")).toMatchObject({
      spacingX: 3, spacingY: 3, boundarySpacing: 3, sideBevelWidth: 0,
    });
    const axes = { spacingIndependent: true, spacingX: 0, spacingY: 2, boundarySpacingIndependent: true, boundarySpacing: 0 };
    expect(readDraftParamArtifact({ ...file, params: { ...params, ...axes } }, "grid")).toMatchObject(axes);
  });
});

describe("历史底板孔位", () => {
  it.each([
    ["basePlateOnly", { basePlateOnly: "true" }],
    ["dualMagneticBaseHoles", { dualMagneticBaseHoles: "true" }],
    ["baseHoleStructure", { baseHoleStructure: "magnet-post-hole" }],
    ["baseHoleStructure", { baseHoleStructure: "magnet-post-hole", magnetPostHoles: {
      schemaVersion: 1, defaultPattern: { diameter: 4, depth: 1, holes: [] }, overridesByTargetId: {},
    } }],
    ["smallBaseHoleSize", { baseHoleStructure: "none", smallBaseHoleSize: "30" }],
    ["smallBaseHoleSize", { baseHoleStructure: undefined, enableBaseHole: false, smallBaseHoleSize: "30" }],
  ] as const)("仅底板不能用默认磁吸孔替换错误的 %s", (field, patch) => {
    const raw = { version: "magnetPostHoles" in patch ? 2 : 1, mode: "grid",
      params: { ...DEFAULT_TRAY_PARAMS, basePlateOnly: true, ...patch } };
    expect(() => prepareParamFileObject(raw)).toThrow(field);
    expect(() => readDraftParamArtifact(raw, "grid")).toThrow(/重建/);
  });

  it("旧仅底板按实际内嵌孔记录迁移，保留未启用的桩孔布局", () => {
    const layout = { schemaVersion: 1 as const, defaultPattern: { diameter: 4, depth: 1, holes: [] }, overridesByTargetId: {} };
    const raw = { ...DEFAULT_TRAY_PARAMS, basePlateOnly: true, baseHoleStructure: "none" as const, magnetPostHoles: layout };
    const { recorder, adjustments } = createImportNormalizationRecorder();
    const plate = normalizeMagnetHoleCandidate("grid", raw, recorder);
    expect(plate).toMatchObject({ baseHoleStructure: "magnetic-base-hole", magnetPostHoles: layout });
    expect(adjustments).toContainEqual(expect.objectContaining({
      path: "baseHoleStructure", normalizedValue: "magnetic-base-hole",
    }));
    expect(raw.baseHoleStructure).toBe("none");
  });

  it("按实际恢复的铁片孔记录收纳托盘的旧开关迁移", () => {
    const params = createDefaultStorageSteppedParams();
    Object.assign(params.trays[0], { baseHoleStructure: undefined, enableBaseHole: true, smallBaseHoleSize: "25" });
    const { recorder, adjustments } = createImportNormalizationRecorder();
    const tray = normalizeMagnetHoleCandidate("storage-stepped", params, recorder).trays[0];
    expect(tray).toMatchObject({ baseHoleStructure: "magnetic-base-hole", smallBaseHoleSize: "25" });
    expect(adjustments).toContainEqual(expect.objectContaining({
      path: "trays[0].baseHoleStructure", category: "migration", normalizedValue: tray.baseHoleStructure,
    }));
  });

  it("显式零孔布局优先于休眠的旧开关与单孔尺寸", () => {
    const params = { ...DEFAULT_TRAY_PARAMS, baseHoleStructure: "magnet-post-hole", enableBaseHole: "true",
      magnetPostHoleDepth: null, magnetPostHoles: { schemaVersion: 1, overridesByTargetId: {},
        defaultPattern: { diameter: 4, depth: 1.5, holes: [] } } };
    const restored = readDraftParamArtifact({ version: 2, mode: "grid", params }, "grid");
    expect(restored.magnetPostHoles).toEqual(params.magnetPostHoles);
  });

  it.each([
    ["baseHoleStructure", { baseHoleStructure: "unknown" }],
    ["enableBaseHole", { baseHoleStructure: undefined, enableBaseHole: "true" }],
    ["smallBaseHoleSize", { baseHoleStructure: "magnetic-base-hole", smallBaseHoleSize: "30" }],
    ["magnetPostHoleDiameter", { baseHoleStructure: "magnet-post-hole", magnetPostHoleDiameter: "4" }],
    ["magnetPostHoleDepth", { baseHoleStructure: "magnet-post-hole", magnetPostHoleDepth: null }],
  ] as const)("明确写入的 %s 无效时不能变成无孔或另一种孔", (key, patch) => {
    for (const [mode, params] of [
      ["grid", DEFAULT_TRAY_PARAMS], ["custom", CUSTOM_LAYOUT_DEFAULTS],
      ["stepped", STEPPED_LAYOUT_DEFAULTS], ["simple-stepped", historicalStepped.params],
    ] as const) {
      expect(() => prepareParamFileObject({ version: 1, mode, params: { ...params, ...patch } })).toThrow(key);
    }
    const storage = createDefaultStorageSteppedParams();
    Object.assign(storage.trays[0], patch);
    expect(() => readDraftParamArtifact(storage, "storage-stepped")).toThrow(`trays[0].${key}`);
  });
});

describe("损坏的槽位快照", () => {
  it("未标注形状的矩形网格按唯一规格或快照恢复，尺寸冲突时拒绝改为圆槽", () => {
    const base = { ...DEFAULT_TRAY_PARAMS, slotShape: undefined, slotDiameter: undefined, holeDiameter: 25,
      slotDefinitionId: "old-world-25x50" };
    const file = (patch: object) => ({ version: 1, mode: "grid", params: { ...base, ...patch } });
    const { recorder, adjustments } = createImportNormalizationRecorder();
    expect(normalizeMagnetHoleCandidate("grid", base, recorder)).toMatchObject({
      slotShape: "rectangle", slotWidth: 25.4, slotHeight: 50.4,
    });
    expect(adjustments).toContainEqual(expect.objectContaining({ path: "slotShape", normalizedValue: "rectangle" }));
    const saved = { slotDefinitionId: "retired", slotBaseWidth: 29, slotBaseHeight: 53, slotWidth: 29.37, slotHeight: 53.29 };
    expect(readDraftParamArtifact(file(saved), "grid")).toMatchObject({ ...saved, slotShape: "rectangle" });
    for (const patch of [{ slotDiameter: 25.6 }, { ...saved, slotDefinitionId: "circle-25" },
      { ...saved, slotBaseHeight: undefined }, { slotWidth: null }, { slotDefinitionId: "ellipse-60x35.5" }]) {
      expect(() => prepareParamFileObject(file(patch))).toThrow(/slot.*重建/);
      expect(() => readDraftParamArtifact(file(patch), "grid")).toThrow(/slot.*重建/);
    }
    expect(readDraftParamArtifact(file({ slotDefinitionId: undefined }), "grid"))
      .toMatchObject({ slotShape: "circle", slotDiameter: 25.6 });
  });

  it("阶梯未知槽形和形状缺失的长槽不能改成圆槽，保留等径旧圆槽", () => {
    const slot = { id: "a", x: 30, y: 40, width: 25, height: 25, rotation: 0, groupId: STEPPED_LAYOUT_DEFAULTS.groups[0].id };
    const file = (patch: object) => ({
      version: 1, mode: "stepped-cad", params: { ...STEPPED_LAYOUT_DEFAULTS, slots: [{ ...slot, ...patch }] },
    });
    for (const patch of [{ shape: "triangle" }, { shape: null }, { height: 50 }, { profileExponent: 3 }]) {
      expect(() => readDraftParamArtifact(file(patch), "stepped")).toThrow(/slots\[0\]\.shape.*重建/);
      expect(() => prepareParamFileObject(file(patch))).toThrow("slots[0].shape");
    }
    expect(readDraftParamArtifact(file({ slotWidth: 25.2 }), "stepped").slots[0])
      .toMatchObject({ shape: "circle", slotWidth: 25.2, slotHeight: 25.2 });
  });

  it("旧简易阶梯明确写了不支持的槽形时，在转换前报出原序号", () => {
    const input = structuredClone(historicalStepped);
    input.params.slots[1].shape = "ellipse";
    expect(() => prepareParamFileObject(input)).toThrow(/slots\[1\]\.shape.*重建/);
    expect(() => readDraftParamArtifact(input, "stepped")).toThrow("slots[1].shape");
    expect(input.params.slots[1].shape).toBe("ellipse");
  });

  it.each([
    ["circle", "slotWidth", -1], ["circle", "slotHeight", "25.2"],
    ["ellipse", "profileExponent", 0], ["ellipse", "outerOffset", -0.1],
  ])("自定义、阶梯与各阶收纳在读取 %s 的 %s 时指出位置", (shape, key, value) => {
    const slot = { id: "a", shape, x: 30, y: 40, width: 25, height: 25, rotation: 0, [key]: value };
    const params = createDefaultStorageSteppedParams();
    const trays = [{ ...params.trays[0], slots: [slot] }, ...params.trays.slice(1)];
    const path = `slots[0].${key}`;
    const read = (mode: "stepped" | "custom" | "storage-stepped", params: unknown) =>
      readDraftParamArtifact({ version: 2, mode, params }, mode);
    expect(() => read("custom", { ...CUSTOM_LAYOUT_DEFAULTS, slots: [slot] })).toThrow(path);
    expect(() => read("stepped", { ...STEPPED_LAYOUT_DEFAULTS,
      slots: [{ ...slot, groupId: STEPPED_LAYOUT_DEFAULTS.groups[0].id }] })).toThrow(path);
    expect(() => read("storage-stepped", { ...params, trays })).toThrow("trays[0]." + path);
  });

  it("旧简易阶梯和网格拒绝已记录但无效的槽径，未记录时沿用原公差", () => {
    const input = structuredClone(historicalStepped);
    input.params.slots[0].effectiveDiameter = 0;
    expect(() => readDraftParamArtifact(input, "stepped")).toThrow("effectiveDiameter");
    const grid = (patch: object) => readDraftParamArtifact({
      version: 2, mode: "grid", params: { ...DEFAULT_TRAY_PARAMS, holeDiameter: 25, ...patch },
    }, "grid");
    expect(() => grid({ slotDiameter: Infinity })).toThrow("slotDiameter");
    expect(() => grid({ slotShape: "rectangle", slotDefinitionId: "old-world-25x50", slotWidth: null }))
      .toThrow("slotWidth");
    expect(grid({ slotDiameter: undefined }).slotDiameter).toBe(25.6);
    expect(grid({ slotDiameter: 25.2 }).slotDiameter).toBe(25.2);
  });
});

describe("文件和草稿的槽位标识", () => {
  const pair = [30, 80].map(x => ({
    id: "old", x, y: 30, width: 32, height: 32, shape: "circle" as const, rotation: 0,
  }));
  const pattern = { diameter: 5, depth: 2, holes: [] };
  const layout = { schemaVersion: 1 as const, defaultPattern: pattern, overridesByTargetId: { old: pattern } };

  it("旧槽位缺少或重复标识时保留全部几何，避开后续槽位与未匹配的独立编排", () => {
    const { adjustments, recorder } = createImportNormalizationRecorder();
    const raw = { ...CUSTOM_LAYOUT_DEFAULTS, slots: [...pair, { ...pair[0], id: "legacy-slot-2" }] };
    const restored = normalizeMagnetHoleCandidate("custom", raw, recorder);
    expect(new Set(restored.slots.map(slot => slot.id)).size).toBe(3);
    expect(restored.slots[0].id).toBe("old");
    expect(restored.slots[2].id).toBe("legacy-slot-2");
    expect(restored.slots.map(slot => slot.x)).toEqual([30, 80, 30]);
    expect(normalizeMagnetHoleCandidate("custom", raw)).toEqual(restored);
    expect(raw.slots[1].id).toBe("old");
    expect(adjustments).toContainEqual(expect.objectContaining({ path: "slots[].id", count: 1 }));

    const source = { ...raw, slots: [{ ...pair[0], id: "" }],
      magnetPostHoles: { ...layout, overridesByTargetId: { "legacy-slot-1": pattern } } };
    const result = normalizeMagnetHoleCandidate("custom", source);
    expect(result.slots[0].id).not.toBe("legacy-slot-1");
    expect(result.magnetPostHoles?.overridesByTargetId).toEqual({});
  });

  it("同一槽位标识关联独立孔位时不能猜测归属，收纳不同阶允许重名", () => {
    const file = { version: 2, mode: "custom", params: { ...CUSTOM_LAYOUT_DEFAULTS, slots: pair, magnetPostHoles: layout } };
    expect(() => readDraftParamArtifact(file, "custom")).toThrow("slots[1].id");
    const storage = createDefaultStorageSteppedParams();
    storage.trays[0].slots = pair;
    storage.trays[0].magnetPostHoles = layout;
    expect(() => normalizeMagnetHoleCandidate("storage-stepped", storage)).toThrow("trays[0].slots[1].id");
    storage.trays[0].slots = [pair[0]];
    storage.trays[1].slots = [pair[1]];
    expect(normalizeMagnetHoleCandidate("storage-stepped", storage).trays[0].slots[0].id).toBe("old");
  });

  it("混合旧高度时仅恢复唯一匹配的槽，保留已有分组及其设置", () => {
    const groups = [8, 16].map(bottomHeight => ({
      ...STEPPED_LAYOUT_DEFAULTS.groups[0], id: "g" + bottomHeight, bottomHeight,
      useGroupSmoothingRadius: true, groupSmoothingRadius: 45,
    }));
    const slots = [
      { ...pair[0], groupId: "g8", bottomHeight: 25 },
      { ...pair[1], id: "b", bottomHeight: 16 },
    ];
    const old = { version: 1, mode: "stepped", params: { ...STEPPED_LAYOUT_DEFAULTS, groups, slots } };
    const restored = readDraftParamArtifact(old, "stepped");
    expect(restored.groups).toMatchObject(groups);
    expect(restored.slots.map(slot => slot.groupId)).toEqual(["g8", "g16"]);
    expect(restored.slots[0]).not.toHaveProperty("bottomHeight");
    expect(old.params.slots[1]).not.toHaveProperty("groupId");
    expect(normalizeMagnetHoleCandidate("stepped", restored)).toEqual(restored);
  });

  it("分组失联时拒绝错层及同高歧义，单一分组可补回未记录的引用", () => {
    const group = STEPPED_LAYOUT_DEFAULTS.groups[0];
    const groups = [group, { ...group, id: "other" }];
    const read = (slots: unknown[], list = groups) => readDraftParamArtifact({
      version: 2, mode: "stepped", params: { ...STEPPED_LAYOUT_DEFAULTS, groups: list, slots },
    }, "stepped");
    expect(() => read([{ ...pair[0], groupId: "lost" }])).toThrow("slots[0].groupId");
    expect(() => read([{ ...pair[0], bottomHeight: group.bottomHeight }])).toThrow("slots[0].groupId");
    expect(() => read([{ ...pair[0], bottomHeight: group.bottomHeight + 1 }])).toThrow("slots[0].groupId");
    expect(() => read([{ ...pair[0], groupId: "lost" }], [])).toThrow("slots[0].groupId");
    expect(read([pair[0]], [group]).slots[0].groupId).toBe(group.id);
  });

  it("旧高度分组与缺失槽位标识可重复迁移，重复分组不能覆盖高度", () => {
    const slots = pair.map(({ x, y, width, height, shape, rotation }, i) =>
      ({ x, y, width, height, shape, rotation, bottomHeight: 10 + i * 10 }));
    const old = { version: 1, mode: "stepped", params: { ...STEPPED_LAYOUT_DEFAULTS, groups: [], slots } };
    const restored = readDraftParamArtifact(old, "stepped");
    expect(new Set(restored.slots.map(slot => slot.id)).size).toBe(2);
    expect(new Set(restored.slots.map(slot => slot.groupId)).size).toBe(2);
    expect(readDraftParamArtifact(old, "stepped")).toEqual(restored);
    restored.groups[1].id = restored.groups[0].id;
    expect(() => normalizeMagnetHoleCandidate("stepped", restored)).toThrow("groups[1].id");
  });
});

it("导入网格不恢复越界的零孔覆盖，扩回原尺寸时新增槽位继承默认孔", () => {
  const pattern = { diameter: 5, depth: 2, holes: [{ id: "center", offsetX: 0, offsetY: 0 }] };
  const empty = { ...pattern, holes: [] };
  const params: TrayParams = {
    ...DEFAULT_TRAY_PARAMS, rows: 1, columns: 1, baseHoleStructure: "magnet-post-hole",
    magnetPostHoles: { schemaVersion: 1, defaultPattern: pattern,
      overridesByTargetId: { "grid-0-0": empty, "grid-1-0": empty, "grid-01-0": empty } },
  };
  const { recorder, adjustments } = createImportNormalizationRecorder();
  const restored = normalizeMagnetHoleCandidate("grid", params, recorder);
  expect(restored.magnetPostHoles?.overridesByTargetId).toEqual({ "grid-0-0": empty });
  expect(adjustments).toContainEqual(expect.objectContaining({ path: "magnetPostHoles.overridesByTargetId", count: 2 }));
  expect(planGridTrayConstruction(updateGridParam(restored, "rows", 2)).baseHoles.instructions)
    .toMatchObject([{ slotId: "grid-1-0" }]);
  expect(Object.keys(params.magnetPostHoles!.overridesByTargetId)).toHaveLength(3);
});

it("按实际托盘分别清理不存在的目标，保留特殊槽名、零孔与底盘休眠区域", () => {
  const empty = { diameter: 5, depth: 2, holes: [] };
  const layout = {
    schemaVersion: 1 as const, defaultPattern: empty,
    overridesByTargetId: { ["__proto__"]: empty, gone: empty },
  };
  const slot = { id: "__proto__", x: 40, y: 40, width: 32, height: 32, rotation: 0, shape: "circle" as const };
  const { recorder, adjustments } = createImportNormalizationRecorder();
  const custom = normalizeMagnetHoleCandidate("custom", {
    ...CUSTOM_LAYOUT_DEFAULTS, slots: [slot], magnetPostHoles: layout,
    bottomHollowing: { ...CUSTOM_LAYOUT_DEFAULTS.bottomHollowing!, magnetPostHoles: layout },
  }, recorder);
  const stepped = normalizeMagnetHoleCandidate("stepped", {
    ...STEPPED_LAYOUT_DEFAULTS, magnetPostHoles: layout,
    slots: [{ ...slot, groupId: STEPPED_LAYOUT_DEFAULTS.groups[0].id }],
  }, recorder);
  const storage = createDefaultStorageSteppedParams();
  storage.trays[0] = { ...storage.trays[0], slots: [slot], magnetPostHoles: layout };
  const tray = normalizeMagnetHoleCandidate("storage-stepped", storage, recorder).trays[0];
  for (const owner of [custom, custom.bottomHollowing!, stepped, tray]) {
    expect(Object.entries(owner.magnetPostHoles!.overridesByTargetId)).toEqual([["__proto__", empty]]);
  }
  const regions = { "plain-circle": empty, "plain-square": empty, "push-fit": empty, conversion: empty };
  const converter = normalizeMagnetHoleCandidate("base-converter", {
    ...BASE_CONVERTER_DEFAULTS, magnetPostHoles: { ...layout, overridesByTargetId: { ...regions, gone: empty } },
  }, recorder);
  expect(converter.magnetPostHoles?.overridesByTargetId).toEqual(regions);
  expect(adjustments.filter(a => a.path.endsWith(".overridesByTargetId")).map(a => a.count))
    .toEqual([1, 1, 1, 1, 1]);
  expect(Object.keys(layout.overridesByTargetId)).toEqual(["__proto__", "gone"]);
});

it("保留网格、阶梯、底盘生成及各阶收纳托盘的共享布局", () => {
  const layout = {
    schemaVersion: 1 as const,
    defaultPattern: { diameter: 5, depth: 2, holes: [{ id: "h", offsetX: 1, offsetY: 2 }] },
    overridesByTargetId: {},
  };
  expect(normalizeMagnetHoleCandidate("grid", {
    ...DEFAULT_TRAY_PARAMS, magnetPostHoles: layout,
  }).magnetPostHoles).toEqual(layout);
  expect(normalizeMagnetHoleCandidate("stepped", {
    ...STEPPED_LAYOUT_DEFAULTS, magnetPostHoles: layout,
  }).magnetPostHoles).toEqual(layout);
  expect(normalizeMagnetHoleCandidate("base-converter", {
    ...BASE_CONVERTER_DEFAULTS, magnetPostHoles: layout, magnetPostHolesEnabled: true,
  })).toMatchObject({ magnetPostHoles: layout, magnetPostHolesEnabled: true });
  const storage = createDefaultStorageSteppedParams();
  storage.trays[0] = { ...storage.trays[0], magnetPostHoles: layout };
  storage.trays[1] = { ...storage.trays[1], baseHoleStructure: "magnet-post-hole" };
  const candidate = normalizeMagnetHoleCandidate("storage-stepped", storage);
  expect(candidate.trays[0].magnetPostHoles).toEqual(layout);
  expect(candidate.trays[1].magnetPostHoles?.defaultPattern.holes[0].offsetX).toBe(0);
});

it("历史简易阶梯转换后仍可迁移其已保存的孔径和孔深", () => {
  const legacy = structuredClone(historicalStepped);
  legacy.params.baseHoleStructure = "magnet-post-hole";
  legacy.params.magnetPostHoleDiameter = 7;
  legacy.params.magnetPostHoleDepth = 1.5;
  const stepped = readDraftParamArtifact(legacy, "stepped");
  expect(normalizeMagnetHoleCandidate("stepped", stepped).magnetPostHoles?.defaultPattern)
    .toMatchObject({ diameter: 7, depth: 1.5, holes: [{ offsetX: 0, offsetY: 0 }] });
});

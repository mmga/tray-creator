import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { exportSTEP, type Shape3D } from "replicad";
import { expect, it } from "vitest";
import { normalizeBaseConverterParams } from "@/lib/base-converter-config";
import { createBaseConverterModel } from "@/lib/base-converter-model";
import { serializeCurrentParamArtifact } from "@/lib/current-param-artifact-encoder";
import historicalRows from "@/lib/fixtures/historical-simple-stepped-mixed-rows.json";
import { createOldWorldGridSlotSnapshot, DEFAULT_TRAY_PARAMS, findOldWorldRectangularPreset } from "@/lib/grid-config";
import { readDraftParamArtifact } from "@/lib/historical-param-artifact-reader";
import type { ModeParamSnapshot } from "@/lib/mode-param-snapshot";
import { normalizeParamsForMode } from "@/lib/param-normalization";
import { createStackableBoxLid } from "@/lib/stackable-box-model";
import { loadStepKernel } from "@/lib/step/step-kernel";
import { prepareStepConstruction, realizeStepLid, realizeStepTray, validateStepSolid } from "@/lib/step/step-realization";
import { generateSteppedOptimizationProposals } from "@/lib/stepped-global-optimize";
import { buildSteppedPerfFixture, STEPPED_PERF_FIXTURE_SIZES } from "@/lib/stepped-perf-fixtures";
import { exportStl } from "@/lib/stl-export";
import { createFreeSlotInstance } from "@/lib/slot-instance-factory";
import { createDefaultStorageSteppedParams, storageSteppedPartFileStem, storageSteppedTrayPartId, withStorageSteppedDepthPreset } from "@/lib/storage-stepped-config";
import { createStorageSteppedTrayModel } from "@/lib/storage-stepped-model";
import { validateStorageSteppedParams } from "@/lib/storage-stepped-plan";
import { createTrayModel } from "@/lib/tray-model";
import { createSteppedCadTrayModel } from "@/test/contoured-state";
import type { TrayParams } from "@/types/tray";

async function roundTrip<M extends "grid" | "stepped" | "base-converter" | "storage-stepped">(base: string, snapshot: ModeParamSnapshot<M>) {
  const json = serializeCurrentParamArtifact(snapshot);
  await writeFile(base + ".json", json);
  const restored = readDraftParamArtifact(JSON.parse(json), snapshot.mode);
  expect(restored, base).toEqual(snapshot.params);
  return restored;
}

async function writeModel(base: string, model: Parameters<typeof exportStl>[0], shape?: Shape3D) {
  try {
    const { blob } = await exportStl(model, base + ".stl", true);
    await writeFile(base + ".stl", new Uint8Array(await blob.arrayBuffer()));
    if (shape) {
      expect(validateStepSolid(shape, base).solidCount).toBe(1);
      const data = exportSTEP([{ shape, name: "tray" }], { unit: "MM", modelUnit: "MM" });
      await writeFile(base + ".step", new Uint8Array(await data.arrayBuffer()));
    }
  } finally {
    shape?.delete();
  }
}

function verify(folder: string, option: string, stdio: "inherit" | "pipe" = "inherit") {
  execFileSync(process.env.FREECAD_PYTHON || "python",
    ["-X", "utf8", "experiments/step-export/verify-freecad.py", folder, option], { stdio });
}

it("网格盘和堆叠盒从参数回读到 STEP 与严格 STL 配对验收", async () => {
  const box = { ...DEFAULT_TRAY_PARAMS.stackableBox!, enabled: true };
  const dual = { ...createOldWorldGridSlotSnapshot(findOldWorldRectangularPreset("old-world-30x60")!), dualMagneticBaseHoles: true };
  const cases: Record<string, Partial<TrayParams>> = {
    basic: {}, normal: { rows: 5, columns: 2 }, none: { baseHoleStructure: "none" },
    half: { halfCircleSlots: true }, post: { baseHoleStructure: "magnet-post-hole" },
    twin: { ...dual, rows: 2, columns: 2 }, plate: { ...dual, basePlateOnly: true },
    boxed: { stackableBox: box, holeDiameter: 25, slotDiameter: 25.4, smallBaseHoleSize: "25", spacing: 0 },
    thin: { stackableBox: { ...box, minimumWallClearance: 0, outerWidth: 32.8 }, holeDiameter: 20, slotDiameter: 20.4 },
    corner: { sideBevelWidth: 4, cornerRadius: 1, rows: 2, columns: 2 },
    axes: { rows: 3, columns: 3, spacing: 0, boundarySpacingIndependent: true, boundarySpacing: 5 },
  };
  for (const xyFitClearance of [0.29, 0.3, 0.31, 0.4, 0.6]) {
    const outerHeight = Number((Math.max(4.4, 4 + xyFitClearance) + 8 + xyFitClearance).toFixed(2));
    cases[`limit-${Math.round(xyFitClearance * 100)}`] = {
      baseThickness: 2.4, holeDepth: 2, stackableBox: { ...box, xyFitClearance, outerHeight },
    };
  }
  await mkdir("tmp", { recursive: true });
  const folder = await mkdtemp("tmp/paired-");
  const boxes = join(folder, "boxes");
  await mkdir(boxes);
  console.log("网格样本", folder);
  await loadStepKernel();
  for (const [name, patch] of Object.entries(cases)) {
    const base = patch.stackableBox?.enabled ? join(boxes, name + "_body") : join(folder, name);
    const params = await roundTrip(base, {
      mode: "grid", params: normalizeParamsForMode("grid", { ...DEFAULT_TRAY_PARAMS, rows: 1, columns: 1, ...patch }),
    });
    const plan = prepareStepConstruction({ mode: "grid", params });
    expect(plan.box.enabled, name).toBe(Boolean(patch.stackableBox?.enabled));
    await writeModel(base, createTrayModel(params), realizeStepTray(plan));
    if (plan.box.enabled) await writeModel(join(boxes, name + "_lid"), createStackableBoxLid(plan.box), realizeStepLid(plan));
  }
  verify(folder, "--paired-stl");
  verify(boxes, "--paired-stl");
  verify(boxes, "--box-fit");

  // 相同长宽、相同盖子总高，盖板减薄 0.1 mm，导向斜面却多让了 0.1 mm。
  const mismatch = join(boxes, "wrong-lid");
  await mkdir(mismatch);
  for (const ext of ["json", "stl"]) {
    const filename = `limit-30_body.${ext}`;
    await copyFile(join(boxes, filename), join(mismatch, filename));
  }
  await writeModel(join(mismatch, "limit-30_lid"), createStackableBoxLid({ ...box, xyFitClearance: 0.4, lidThickness: 2.3 }));
  expect(() => verify(mismatch, "--box-fit", "pipe")).toThrow(/配合不符/);
});

it("阶梯排布建议写成现行参数后重建并独立测量每个槽底", async () => {
  await mkdir("tmp", { recursive: true });
  const folder = await mkdtemp("tmp/stepped-");
  console.log("阶梯样本", folder);
  const cases = STEPPED_PERF_FIXTURE_SIZES.flatMap(n =>
    (["rectangular", "contoured"] as const).map(footprintStyle => ({
      name: `${footprintStyle}-${n}`, input: { ...buildSteppedPerfFixture(n), footprintStyle },
    })));
  for (const { name, input } of [...cases, { name: "bands", input: readDraftParamArtifact(historicalRows, "stepped") }]) {
    const [first] = generateSteppedOptimizationProposals(normalizeParamsForMode("stepped", input));
    expect(first, name).toBeDefined();
    expect(first.params.slots).toHaveLength(input.slots.length);
    const base = join(folder, name);
    const params = await roundTrip(base, { mode: "stepped", params: first.params });
    await writeModel(base, createSteppedCadTrayModel(params));
  }
  verify(folder, "--stepped-slots");
});

const pattern = (diameter: number, ...positions: [number, number][]) => ({
  diameter, depth: 1.5,
  holes: positions.map(([offsetX, offsetY], index) => ({ id: `p${index}`, offsetX, offsetY })),
});
const ring = pattern(4, ...Array.from({ length: 8 }, (_, i): [number, number] =>
  [7.5 * Math.cos(i * Math.PI / 4), 7.5 * Math.sin(i * Math.PI / 4)]));

it("网格按独立节距核对槽口、槽底和逐孔覆盖", async () => {
  await mkdir("tmp", { recursive: true });
  const folder = await mkdtemp("tmp/grid-posts-");
  console.log("网格槽孔样本", folder);
  const cases: Record<string, Partial<TrayParams>> = {
    dense: {
      holeDiameter: 25, slotDiameter: 25.4, baseHoleStructure: "magnet-post-hole",
      magnetPostHoles: { schemaVersion: 1, defaultPattern: ring, overridesByTargetId: {} },
    },
    rectangle: {
      ...createOldWorldGridSlotSnapshot(findOldWorldRectangularPreset("old-world-25x50")!),
      spacingIndependent: true, spacingX: 2.5, spacingY: 4.2, boundarySpacingIndependent: true, boundarySpacing: 4,
      baseThickness: 4, baseHoleStructure: "magnet-post-hole",
      magnetPostHoles: {
        schemaVersion: 1,
        defaultPattern: { diameter: 4, depth: 1.5, holes: [0, 1, 2, 3].map(i => ({
          id: String(i), offsetX: 7.5 * Math.cos(i * Math.PI / 2), offsetY: 7.5 * Math.sin(i * Math.PI / 2),
          diameter: 1 + i * 1.3, depth: 0.8 + i * 0.5,
        })) },
        overridesByTargetId: { "grid-1-2": pattern(4), "grid-3-4": pattern(3, [1, 6]) },
      },
    },
    narrow: {
      rows: 2, columns: 30, spacing: 0.1, cornerRadius: 3.35, baseThickness: 2.42, holeDepth: 2.78,
      holeDiameter: 20, slotDiameter: 20.54, baseHoleStructure: "none",
    },
  };
  for (const [name, patch] of Object.entries(cases)) {
    const base = join(folder, name);
    const params = await roundTrip(base, {
      mode: "grid", params: normalizeParamsForMode("grid", { ...DEFAULT_TRAY_PARAMS, rows: 4, columns: 5, spacing: 3, ...patch }),
    });
    await writeModel(base, createTrayModel(params));
  }
  verify(folder, "--grid-posts");
});

it("转换底盘从现行参数回读，核对斜面接缝、偏心桩孔和未启用布局", async () => {
  await mkdir("tmp", { recursive: true });
  const folder = await mkdtemp("tmp/conversion-");
  console.log("转换底盘样本", folder);
  const large = { sourceStandardId: "source-50x100", targetStandardId: "target-ellipse-70x105", sideBevelWidth: 1.8 };
  const edge = { sourceStandardId: "source-30x60", targetStandardId: "target-ellipse-42x75", sideBevelWidth: 4 };
  const cases = [
    { name: "dormant", enabled: false },
    { name: "offset", override: pattern(5, [0, 6.646992]) },
    { name: "mixed", override: {
      diameter: 4, depth: 1.5,
      holes: [
        { id: "left", offsetX: -5, offsetY: 0, depth: 1.8 },
        { id: "right", offsetX: 5, offsetY: 0, diameter: 5 },
        // 同一 X 的孔分开排列，批量回读必须按原序核对各自的孔底。
        { id: "upper", offsetX: -5, offsetY: 5, diameter: 3, depth: 1.2 },
      ],
    } },
    { name: "empty", base: large, override: pattern(5) },
    { name: "ring", base: large },
    { name: "seam", base: edge, override: pattern(1, [13.754600633106708, 21.429469631188056]) },
  ];
  for (const { name, base, enabled, override } of cases) {
    const path = join(folder, name);
    const params = await roundTrip(path, {
      mode: "base-converter",
      params: normalizeBaseConverterParams({
        ...base, floorThickness: 3, recessDepth: 2, conversionClearance: 0.2,
        magnetPostHolesEnabled: enabled ?? true,
        magnetPostHoles: {
          schemaVersion: 1, defaultPattern: ring,
          overridesByTargetId: override ? { conversion: override } : {},
        },
      }),
    });
    await writeModel(path, createBaseConverterModel(params));
  }
  verify(folder, "--conversion-posts");
});

it("收纳单件回读核对多槽八孔环、旋转槽、零孔覆盖与逐孔尺寸", async () => {
  await mkdir("tmp", { recursive: true });
  const folder = await mkdtemp("tmp/storage-");
  console.log("收纳样本", folder);
  const standard = createDefaultStorageSteppedParams();
  const tray = standard.trays[0];
  tray.presetId = "custom";
  tray.slots = Array.from({ length: 14 }, (_, i) => createFreeSlotInstance({
    id: `s${i}`, width: 25, x: 117.7 + (i % 7 - 3) * 31, y: 37.7 + (i < 7 ? -16 : 16),
  }));
  tray.baseHoleStructure = "magnet-post-hole";
  tray.magnetPostHoles = { schemaVersion: 1, defaultPattern: ring, overridesByTargetId: {} };

  const mixed = withStorageSteppedDepthPreset(createDefaultStorageSteppedParams(), "300-60-60-80-100");
  const last = mixed.trays[3];
  last.presetId = "custom";
  last.slots = [0, 37, 90].map((rotation, i) => createFreeSlotInstance({
    id: `s${i}`, width: 42, height: 25, x: 45 + i * 72, y: 47.7, rotation,
  }));
  last.baseHoleStructure = "magnet-post-hole";
  last.magnetPostHoles = {
    schemaVersion: 1, defaultPattern: {
      diameter: 4, depth: 1.5, holes: [
        { id: "a", offsetX: -5, offsetY: 0, depth: 1.1 },
        { id: "b", offsetX: 6, offsetY: 2, diameter: 5, depth: 2 },
      ],
    },
    overridesByTargetId: { s0: pattern(4) },
  };
  for (const [params, stepIndex] of [[standard, 0], [mixed, 3]] as const) {
    const path = join(folder, storageSteppedPartFileStem(params, storageSteppedTrayPartId(stepIndex)));
    const restored = await roundTrip(path, { mode: "storage-stepped", params });
    expect(validateStorageSteppedParams(restored).errors).toEqual([]);
    await writeModel(path, createStorageSteppedTrayModel(restored, stepIndex));
  }
  verify(folder, "--storage-posts");
});

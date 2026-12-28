import { describe, expect, it } from "vitest";
import { measurements } from "@jscad/modeling";
import mixedRowsArtifact from "@/lib/fixtures/historical-simple-stepped-mixed-rows.json";
import baseHolesArtifact from "@/lib/fixtures/historical-simple-stepped-base-holes.json";
import { ParamArtifactReadError, prepareParamFileObject, readDraftParamArtifact } from "@/lib/historical-param-artifact-reader";
import { createSteppedCadTrayModel } from "@/lib/stepped-cad-construction";
import { buildSteppedCadFeatureGraph } from "@/lib/stepped-cad-feature-graph";
import { generateSteppedOptimizationProposals } from "@/lib/stepped-global-optimize";
import type { SteppedLayoutParams } from "@/types/custom-tray";

const { measureBoundingBox, measureVolume } = measurements;

const historicalArtifacts = [
  ["不等宽行与空行", mixedRowsArtifact, [150, 127.6, 16], 187161.1476323115],
  ["底板磁吸孔", baseHolesArtifact, [180, 110, 15], 191461.78925491695],
] as const;

describe("历史 simple-stepped 模型等价性", () => {
  it("保留旧开关和显式选择的小铁片规格，未指定仍使用原默认值", () => {
    const raw = { ...baseHolesArtifact.params, baseHoleStructure: undefined, enableBaseHole: true };
    const read = (params: unknown) => readDraftParamArtifact({ ...baseHolesArtifact, params }, "stepped");
    const original = read(raw);
    expect(original.baseHoleStructure).toBe("magnetic-base-hole");
    expect(original.smallBaseHoleSize).toBe("20");
    expect(original.enableBaseHole).toBeUndefined();
    const explicit = read({ ...raw, smallBaseHoleSize: "25" });
    const diameters = (params: SteppedLayoutParams) =>
      buildSteppedCadFeatureGraph(params).baseHolePlan.instructions.map(hole => hole.diameter);
    expect(diameters(original)).toEqual([25.2, 20.2, 25.2, 20.2, 20.2]);
    expect(diameters(explicit)).toEqual([25.2, 25.2, 25.2, 25.2, 25.2]);
    expect(diameters(read({ ...raw, enableBaseHole: false }))).toEqual([]);
  });

  it("版本 2 的旧行带结构保留偏心桩孔、独立零孔和休眠配置", () => {
    const pattern = { diameter: 4, depth: 1.5, holes: [{ id: "m", offsetX: 4, offsetY: 2 }] };
    const magnetPostHoles = { schemaVersion: 1, defaultPattern: pattern,
      overridesByTargetId: { "slot-2": { ...pattern, holes: [] } } };
    const params = { ...baseHolesArtifact.params, baseHoleStructure: "magnet-post-hole", magnetPostHoles };
    const input = { ...baseHolesArtifact, version: 2, params };
    const restored = readDraftParamArtifact(input, "stepped");
    expect(buildSteppedCadFeatureGraph(restored).baseHolePlan.instructions.map(hole => hole.slotId))
      .toEqual(["slot-1", "slot-3", "slot-4", "slot-5"]);
    expect(restored.magnetPostHoles).toEqual(magnetPostHoles);
    expect(readDraftParamArtifact({ ...input, params: { ...params, baseHoleStructure: "none" } }, "stepped")
      .magnetPostHoles).toEqual(magnetPostHoles);
    expect(() => prepareParamFileObject({ ...input, version: 1 })).toThrow("版本 2");
  });

  it("行引用失效时仅按唯一的行内槽位清单恢复，保留各层和原件", () => {
    const input = structuredClone(mixedRowsArtifact);
    input.params.slots[4].rowId = "lost";
    const before = structuredClone(input);
    const restored = prepareParamFileObject(input);
    expect(restored.status).toBe("ready");
    if (restored.status !== "ready") return;
    expect(restored.candidate.snapshot.params).toEqual(readDraftParamArtifact(mixedRowsArtifact, "stepped"));
    expect(restored.candidate.report.adjustments).toContainEqual(
      expect.objectContaining({ path: "slots[].rowId", count: 1 }),
    );
    expect(input).toEqual(before);
  });

  it.each(["无归属", "多行认领", "同名槽", "行标识重复"])("%s时导入和草稿读取均停止，避免漏槽或复制", issue => {
    const input = structuredClone(mixedRowsArtifact);
    input.params.slots[4].rowId = "lost";
    if (issue === "无归属") input.params.rows[3].slotIds.pop();
    if (issue === "多行认领") input.params.rows[0].slotIds.push("slot-e");
    if (issue === "同名槽") input.params.slots[0].id = "slot-e";
    if (issue === "行标识重复") input.params.rows[1].id = "row-low";
    expect(() => prepareParamFileObject(input)).toThrow(ParamArtifactReadError);
    expect(() => readDraftParamArtifact(input, "stepped")).toThrow(/rows\[1\].id|slots\[4\].rowId/);
  });

  it.each([{ width: undefined }, { depth: -1 }, { centerX: null }, { centerY: "12" }])(
    "行带快照损坏时不以当前槽位包络替代承托面 %j", patch => {
      const params = readDraftParamArtifact(mixedRowsArtifact, "stepped");
      Object.assign(params.groups[1].legacyRectangularFootprint!, patch);
      const file = { version: 2, mode: "stepped", params };
      const path = "groups[1].legacyRectangularFootprint." + Object.keys(patch)[0];
      expect(() => prepareParamFileObject(file)).toThrow(path);
      expect(() => readDraftParamArtifact(file, "stepped")).toThrow(path);
      expect(() => buildSteppedCadFeatureGraph(params)).toThrow(path);
      expect(() => generateSteppedOptimizationProposals(params)).toThrow(path);
    },
  );

  it.each(historicalArtifacts)("%s：转换后关键几何满足旧后端黄金值", (_, artifact, expectedDimensions, expectedVolume) => {
    const preparation = prepareParamFileObject(structuredClone(artifact), {
      selectedMode: "stepped",
    });
    expect(preparation.status).toBe("ready");
    if (preparation.status !== "ready") {
      throw new Error("历史简易阶梯样本未能转换为 stepped");
    }
    const steppedParams = preparation.candidate.snapshot.params as SteppedLayoutParams;
    const newGeometry = createSteppedCadTrayModel(steppedParams);
    const [newMin, newMax] = measureBoundingBox(newGeometry);
    const newDimensions = newMax.map((value, index) => value - newMin[index]);

    expectedDimensions.forEach((dimension, index) => {
      expect(Math.abs(newDimensions[index] - dimension)).toBeLessThanOrEqual(0.1);
    });

    const newVolume = measureVolume(newGeometry);
    expect(newVolume).toBeGreaterThan(0);
    expect(Math.abs(newVolume - expectedVolume) / expectedVolume).toBeLessThanOrEqual(0.01);

    const graph = buildSteppedCadFeatureGraph(steppedParams);
    expect(graph.groups.map((group) => group.columnHeight)).toEqual(
      artifact.params.rows
        .filter((row) => row.slotIds.length > 0)
        .map((_, index) => artifact.params.firstRowHeight + index * artifact.params.stepHeight),
    );
    expect(graph.layers.length).toBeGreaterThan(0);
  });
});

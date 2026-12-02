import { describe, expect, it } from "vitest";
import { STEPPED_LAYOUT_DEFAULTS } from "@/lib/stepped-config";
import { DEFAULT_TRAY_PARAMS } from "@/lib/grid-config";
import {
  buildCurrentParamArtifact,
  buildMagnetHoleParamArtifact,
  createCurrentParamArtifactBlob,
  serializeCurrentParamArtifact,
} from "@/lib/current-param-artifact-encoder";
import { captureModeParamSnapshot } from "@/lib/mode-param-snapshot";
import { readDraftParamArtifact, readMagnetHoleParamArtifact } from "@/lib/historical-param-artifact-reader";

it("内部入口兼容旧包装并按新版包装保留多孔坐标精度", () => {
  const legacy = { version: 1, mode: "grid", params: DEFAULT_TRAY_PARAMS };
  const migrated = readMagnetHoleParamArtifact(legacy, "grid");
  expect(migrated.magnetPostHoles?.defaultPattern.holes).toEqual([{ id: "center", offsetX: 0, offsetY: 0 }]);
  const params = {
    ...migrated,
    magnetPostHoles: {
      schemaVersion: 1 as const,
      defaultPattern: { diameter: 5, depth: 2, holes: [
        { id: "left", offsetX: -3.000045, offsetY: 0, depth: 1.5 },
        { id: "right", offsetX: 6.000004, offsetY: 2 },
      ] },
      overridesByTargetId: {},
    },
  };
  const artifact = buildMagnetHoleParamArtifact(captureModeParamSnapshot("grid", params));
  const recovered = JSON.parse(JSON.stringify(artifact));
  expect(artifact.version).toBe(2);
  expect(readMagnetHoleParamArtifact(recovered, "grid").magnetPostHoles).toEqual(params.magnetPostHoles);
  expect(() => readDraftParamArtifact(recovered, "grid")).toThrow("不支持的版本号");
  expect(() => buildCurrentParamArtifact(captureModeParamSnapshot("grid", params))).toThrow("无法保存新版");
  expect(() => readDraftParamArtifact({ ...recovered, version: 1 }, "grid")).toThrow("需要版本 2");
});

describe("Current Param Artifact Encoder", () => {
  it("保留统一后的阶梯 Mode", () => {
    const snapshot = captureModeParamSnapshot(
      "stepped",
      STEPPED_LAYOUT_DEFAULTS,
    );

    expect(buildCurrentParamArtifact(snapshot)).toEqual({
      version: 1,
      mode: "stepped",
      params: STEPPED_LAYOUT_DEFAULTS,
    });
  });

  it("捕获后不受编辑器参数继续变化影响", () => {
    const params = structuredClone(STEPPED_LAYOUT_DEFAULTS);
    const snapshot = captureModeParamSnapshot("stepped", params);

    params.trayWidth += 10;
    params.groups.push({ ...params.groups[0], id: "later-group" });

    expect(snapshot.params.trayWidth).toBe(STEPPED_LAYOUT_DEFAULTS.trayWidth);
    expect(snapshot.params.groups).toHaveLength(
      STEPPED_LAYOUT_DEFAULTS.groups.length,
    );
  });

  it("序列化当前格式并保留三位小数精度", async () => {
    const params = structuredClone(STEPPED_LAYOUT_DEFAULTS);
    params.trayWidth = 12.34567;
    const snapshot = captureModeParamSnapshot("stepped", params);

    const serialized = serializeCurrentParamArtifact(snapshot);
    expect(JSON.parse(serialized)).toMatchObject({
      version: 1,
      mode: "stepped",
      params: { trayWidth: 12.346 },
    });

    const blob = createCurrentParamArtifactBlob(snapshot);
    expect(blob.type).toBe("application/json");
    expect(await blob.text()).toBe(serialized);
  });

  it("不把旧磁吸孔布尔字段写入当前产物", () => {
    const params = {
      ...STEPPED_LAYOUT_DEFAULTS,
      enableBaseHole: true,
    };
    const artifact = buildCurrentParamArtifact(
      captureModeParamSnapshot("stepped", params),
    );

    expect(artifact.params).not.toHaveProperty("enableBaseHole");
    expect(artifact.params.baseHoleStructure).toBe("none");
  });

  it("序列化堆叠盒体参数并保持往返一致", () => {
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
    const snapshot = captureModeParamSnapshot("grid", params);
    const serialized = serializeCurrentParamArtifact(snapshot);

    expect(JSON.parse(serialized)).toMatchObject({
      version: 1,
      mode: "grid",
      params: {
        stackableBox: {
          enabled: true,
          outerWidth: 200,
          outerDepth: 150,
          outerHeight: 50,
        },
      },
    });
  });
});

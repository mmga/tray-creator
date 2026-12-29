import { describe, expect, it, vi } from "vitest";
import {
  exportModelArtifactBundle,
} from "@/lib/model-artifact-bundle";
import { captureModeParamSnapshot } from "@/lib/mode-param-snapshot";
import { DEFAULT_TRAY_PARAMS } from "@/lib/grid-config";

describe("Model Artifact Bundle", () => {
  it("准备失败时不触发任何下载", async () => {
    const downloadBlob = vi.fn();
    const failure = new Error("STL 序列化失败");

    await expect(
      exportModelArtifactBundle(
        captureModeParamSnapshot("grid", DEFAULT_TRAY_PARAMS),
        async () => {
          throw failure;
        },
        { downloadBlob },
      ),
    ).rejects.toBe(failure);

    expect(downloadBlob).not.toHaveBeenCalled();
  });

  it("按 Mode 文件顺序下载，并把参数伴随文件放在最后", async () => {
    const downloadBlob = vi.fn();
    const snapshot = captureModeParamSnapshot("grid", DEFAULT_TRAY_PARAMS);

    await exportModelArtifactBundle(
      snapshot,
      async () => ({
        files: [
          { blob: new Blob(["first"]), filename: "first.stl" },
          { blob: new Blob(["manifest"]), filename: "manifest.json" },
        ],
        companionParamFilename: "params.json",
      }),
      { downloadBlob },
    );

    expect(downloadBlob.mock.calls.map((call) => call[1])).toEqual([
      "first.stl",
      "manifest.json",
      "params.json",
    ]);
    const paramsBlob = downloadBlob.mock.calls[2][0] as Blob;
    expect(JSON.parse(await paramsBlob.text())).toMatchObject({ mode: "grid" });
  });

  it("有实际桩孔且任一零件未闭合时，整套模型和参数均不下载", async () => {
    const downloadBlob = vi.fn();
    const snapshot = captureModeParamSnapshot("grid", {
      ...DEFAULT_TRAY_PARAMS, baseHoleStructure: "magnet-post-hole",
    });
    await expect(exportModelArtifactBundle(snapshot, async () => ({
      files: [
        { blob: new Blob(), filename: "body.stl" },
        { blob: new Blob(), filename: "lid.stl", meshWarning: true },
      ],
      companionParamFilename: "params.json",
    }), { downloadBlob })).rejects.toThrow(/lid\.stl.*闭合/);
    expect(downloadBlob).not.toHaveBeenCalled();
  });

  it("保留整批下载，只列出未经闭合确认的 STL", async () => {
    const downloadBlob = vi.fn();
    const warning = await exportModelArtifactBundle(
      captureModeParamSnapshot("grid", DEFAULT_TRAY_PARAMS),
      async () => ({
        files: [
          { blob: new Blob(), filename: "a.stl", meshWarning: true },
          { blob: new Blob(), filename: "b.stl" },
          { blob: new Blob(), filename: "c.stl", meshWarning: true },
        ],
        companionParamFilename: "params.json",
      }),
      { downloadBlob },
    );
    expect(downloadBlob).toHaveBeenCalledTimes(4);
    expect(warning).toContain("a.stl、c.stl");
    expect(warning).not.toContain("b.stl");
  });

  it("一个下载触发失败后继续其余文件并汇总失败", async () => {
    const downloadBlob = vi.fn((_blob: Blob, filename: string) => {
      if (filename !== "second.stl") throw new Error(filename);
    });

    const promise = exportModelArtifactBundle(
      captureModeParamSnapshot("grid", DEFAULT_TRAY_PARAMS),
      async () => ({
        files: [
          { blob: new Blob(), filename: "first.stl" },
          { blob: new Blob(), filename: "second.stl" },
        ],
        companionParamFilename: "params.json",
      }),
      { downloadBlob },
    );

    await expect(promise).rejects.toMatchObject({
      failures: [
        { filename: "first.stl" },
        { filename: "params.json" },
      ],
    });
    expect(downloadBlob).toHaveBeenCalledTimes(3);
  });

  it("STEP 伴随参数保留曲面构造所用的小数精度", async () => {
    const width = 32.400012345;
    const snapshot = captureModeParamSnapshot("grid", { ...DEFAULT_TRAY_PARAMS, slotDiameter: width });
    const downloaded = vi.fn();
    await exportModelArtifactBundle(snapshot, async () => ({
      files: [{ blob: new Blob(["STEP"]), filename: "tray.step" }],
      companionParamFilename: "tray.json",
    }), { downloadBlob: downloaded });
    expect(JSON.parse(await downloaded.mock.calls[1][0].text()).params.slotDiameter).toBe(width);
  });
});

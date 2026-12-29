import { describe, expect, it, vi } from "vitest";
import { STEPPED_LAYOUT_DEFAULTS } from "@/lib/stepped-config";
import { captureModeParamSnapshot } from "@/lib/mode-param-snapshot";

const { jscadToThreeGeometryMock } = vi.hoisted(() => ({
  jscadToThreeGeometryMock: vi.fn(),
}));

vi.mock("@/lib/jscad-to-three", () => ({
  jscadToThreeGeometry: jscadToThreeGeometryMock,
}));

import {
  exportSteppedSplitPartFiles,
  exportSteppedModelFiles,
  generateSteppedSplitPreview,
  generateSteppedPreview,
  getSteppedSplitBaseFilename,
  getSteppedSTLFilename,
} from "@/lib/stepped-model-service";

describe("stepped model service", () => {
  it("固定矩形的整件和分件文件名使用外形尺寸", () => {
    const params = {
      ...STEPPED_LAYOUT_DEFAULTS, footprintStyle: "rectangular" as const,
      traySizingMode: "fixed" as const, trayWidth: 180, trayDepth: 110,
      slots: [{ id: "single", groupId: STEPPED_LAYOUT_DEFAULTS.groups[0].id,
        x: 50, y: 60, width: 25, height: 25, shape: "circle" as const, rotation: 0 }],
    };
    const content = { width: 35.6, depth: 35.6, minX: 37.2, maxX: 62.8, minY: 47.2, maxY: 72.8 };
    expect(getSteppedSTLFilename(params, content)).toBe("tray_stepped_180x110_1slots.stl");
    expect(getSteppedSplitBaseFilename(params, content)).toBe("tray_stepped_split_180x110_1slots");
    expect(getSteppedSTLFilename({ ...params, traySizingMode: "auto" }, content)).toBe("tray_stepped_35.6x35.6_1slots.stl");
  });

  it("generates stepped previews through the worker port", async () => {
    const geometry = { id: "stepped-geom" } as never;
    const threeGeometry = { id: "three-stepped" };
    const workerPort = {
      generateStepped: vi.fn().mockResolvedValue({ geometry, volume: 789 }),
      generateSteppedSplitParts: vi.fn(),
      generateSteppedOutlinePreview: vi.fn(),
      exportSTL: vi.fn(),
    };
    jscadToThreeGeometryMock.mockReturnValue(threeGeometry);

    const { signal } = new AbortController();
    await expect(
      generateSteppedPreview(STEPPED_LAYOUT_DEFAULTS, workerPort, signal),
    ).resolves.toEqual({
      geometry,
      threeGeometry,
      volume: 789,
    });
    expect(workerPort.generateStepped).toHaveBeenCalledWith(STEPPED_LAYOUT_DEFAULTS, signal);
  });

  it("builds stepped filenames and exports param file blobs", async () => {
    const geometry = { id: "stepped-geom" } as never;
    const stlBlob = new Blob(["stl"], { type: "application/sla" });
    const workerPort = {
      generateStepped: vi.fn(),
      generateSteppedSplitParts: vi.fn(),
      generateSteppedOutlinePreview: vi.fn(),
      exportSTL: vi.fn().mockResolvedValue({
        blob: stlBlob,
        filename: "tray_stepped_260x260_0slots.stl",
      }),
    };
    const downloadPort = {
      downloadBlob: vi.fn(),
    };

    expect(
      getSteppedSTLFilename(STEPPED_LAYOUT_DEFAULTS, {
        width: 100,
        depth: 90,
        minX: 0,
        maxX: 0,
        minY: 0,
        maxY: 0,
      }),
    ).toBe("tray_stepped_100x90_0slots.stl");

    await exportSteppedModelFiles(
      captureModeParamSnapshot("stepped", STEPPED_LAYOUT_DEFAULTS),
      geometry,
      workerPort,
      downloadPort,
      {
        width: 260,
        depth: 260,
        minX: 0,
        maxX: 0,
        minY: 0,
        maxY: 0,
      },
    );

    expect(workerPort.exportSTL).toHaveBeenCalledWith(
      geometry,
      "tray_stepped_260x260_0slots.stl",
    );
    expect(downloadPort.downloadBlob).toHaveBeenCalledTimes(2);
    expect(downloadPort.downloadBlob).toHaveBeenNthCalledWith(
      1,
      stlBlob,
      "tray_stepped_260x260_0slots.stl",
    );
    expect(downloadPort.downloadBlob.mock.calls[1]?.[1]).toBe(
      "tray_stepped_260x260_0slots.json",
    );
    await expect(downloadPort.downloadBlob.mock.calls[1]?.[0].text()).resolves.toContain(
      '"mode": "stepped"',
    );
  });

  it("通过统一 Worker 端口生成分件预览", async () => {
    const geometry = { id: "split-part" } as never;
    const threeGeometry = { id: "three-split-part" };
    const workerPort = {
      generateStepped: vi.fn(),
      generateSteppedSplitParts: vi.fn().mockResolvedValue({
        parts: [{
          index: 0,
          filenameLabel: "part_01_low",
          label: "低组",
          fromHeight: 0,
          toHeight: 10,
          geometry,
        }],
      }),
      generateSteppedOutlinePreview: vi.fn(),
      exportSTL: vi.fn(),
    };
    jscadToThreeGeometryMock.mockReturnValue(threeGeometry);

    const { signal } = new AbortController();
    await expect(
      generateSteppedSplitPreview(STEPPED_LAYOUT_DEFAULTS, workerPort, signal),
    ).resolves.toEqual([expect.objectContaining({
      filenameLabel: "part_01_low",
      threeGeometry,
    })]);
    expect(workerPort.generateSteppedSplitParts).toHaveBeenCalledWith(STEPPED_LAYOUT_DEFAULTS, signal);
  });

  it("拆件转换中途失败时释放已创建的几何并保留错误", async () => {
    const dispose = vi.fn();
    const workerPort = {
      generateStepped: vi.fn(), generateSteppedOutlinePreview: vi.fn(), exportSTL: vi.fn(),
      generateSteppedSplitParts: vi.fn().mockResolvedValue({ parts: [{ geometry: {} }, { geometry: {} }] }),
    };
    jscadToThreeGeometryMock.mockReturnValueOnce({ dispose }).mockImplementationOnce(() => {
      throw new Error("零件网格异常");
    });
    await expect(generateSteppedSplitPreview(STEPPED_LAYOUT_DEFAULTS, workerPort)).rejects.toThrow("零件网格异常");
    expect(dispose).toHaveBeenCalledOnce();
  });

  it("整件和分件复用已检查的 STL，混合分件只对原几何发起导出", async () => {
    const prepared = { stl: new Blob(["closed"]), positions: new Float32Array(), normals: new Float32Array() };
    const raw = { id: "raw" };
    const workerPort = {
      generateStepped: vi.fn(), generateSteppedOutlinePreview: vi.fn(),
      generateSteppedSplitParts: vi.fn().mockResolvedValue({ parts: [
        { filenameLabel: "low", geometry: prepared }, { filenameLabel: "high", geometry: raw },
      ] }),
      exportSTL: vi.fn().mockResolvedValue({ blob: new Blob(["high"]), filename: "high.stl" }),
    };
    const snapshot = captureModeParamSnapshot("stepped", STEPPED_LAYOUT_DEFAULTS);
    const size = { width: 100, depth: 90, minX: 0, maxX: 100, minY: 0, maxY: 90 };
    const port = { downloadBlob: vi.fn() };
    await exportSteppedModelFiles(snapshot, prepared, workerPort, port, size);
    await exportSteppedSplitPartFiles(snapshot, workerPort, port, size);
    expect(workerPort.exportSTL).toHaveBeenCalledExactlyOnceWith(raw, "tray_stepped_split_100x90_0slots_high.stl");
    expect(port.downloadBlob).toHaveBeenNthCalledWith(1, prepared.stl, "tray_stepped_100x90_0slots.stl");
    expect(port.downloadBlob).toHaveBeenNthCalledWith(3, prepared.stl, "tray_stepped_split_100x90_0slots_low.stl");
    expect(port.downloadBlob).toHaveBeenCalledTimes(5);
  });

  it("以统一阶梯 Mode 导出分件 STL 与参数文件", async () => {
    const geometry = { id: "split-part" } as never;
    const stlBlob = new Blob(["stl"], { type: "application/sla" });
    const workerPort = {
      generateStepped: vi.fn(),
      generateSteppedSplitParts: vi.fn().mockResolvedValue({
        parts: [{
          index: 0,
          filenameLabel: "part_01_low",
          label: "低组",
          fromHeight: 0,
          toHeight: 10,
          geometry,
        }],
      }),
      generateSteppedOutlinePreview: vi.fn(),
      exportSTL: vi.fn().mockResolvedValue({ blob: stlBlob, filename: "part.stl" }),
    };
    const downloadPort = { downloadBlob: vi.fn() };

    expect(getSteppedSplitBaseFilename(STEPPED_LAYOUT_DEFAULTS, {
      width: 100,
      depth: 90,
      minX: 0,
      maxX: 0,
      minY: 0,
      maxY: 0,
    })).toBe("tray_stepped_split_100x90_0slots");

    await exportSteppedSplitPartFiles(
      captureModeParamSnapshot("stepped", STEPPED_LAYOUT_DEFAULTS),
      workerPort,
      downloadPort,
      {
        width: 260,
        depth: 260,
        minX: 0,
        maxX: 0,
        minY: 0,
        maxY: 0,
      },
    );

    expect(workerPort.exportSTL).toHaveBeenCalledWith(
      geometry,
      "tray_stepped_split_260x260_0slots_part_01_low.stl",
    );
    expect(downloadPort.downloadBlob).toHaveBeenCalledTimes(2);
    await expect(downloadPort.downloadBlob.mock.calls[1]?.[0].text()).resolves.toContain(
      '"mode": "stepped"',
    );
  });
});

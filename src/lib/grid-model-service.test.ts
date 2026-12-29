import { describe, expect, it, vi } from "vitest";
import {
  createOldWorldGridSlotSnapshot,
  DEFAULT_TRAY_PARAMS,
  findOldWorldRectangularPreset,
} from "@/lib/grid-config";
import { captureModeParamSnapshot } from "@/lib/mode-param-snapshot";

const { jscadToThreeGeometryMock } = vi.hoisted(() => ({
  jscadToThreeGeometryMock: vi.fn(),
}));

vi.mock("@/lib/jscad-to-three", () => ({
  jscadToThreeGeometry: jscadToThreeGeometryMock,
}));

import {
  exportGridModelFiles,
  generateGridPreview,
  getGridSTLFilename,
} from "@/lib/grid-model-service";

describe("grid model service", () => {
  it("generates previews by converting worker geometry to three geometry", async () => {
    const geometry = { id: "grid-geom" } as never;
    const threeGeometry = { id: "three-geom" };
    const workerPort = {
      generateGrid: vi.fn().mockResolvedValue({ geometry, volume: 123 }),
      exportSTL: vi.fn(),
    };
    jscadToThreeGeometryMock.mockReturnValue(threeGeometry);

    const { signal } = new AbortController();
    await expect(
      generateGridPreview(DEFAULT_TRAY_PARAMS, workerPort, signal),
    ).resolves.toEqual({
      geometry,
      threeGeometry,
      volume: 123,
    });
    expect(workerPort.generateGrid).toHaveBeenCalledWith(DEFAULT_TRAY_PARAMS, signal);
    expect(jscadToThreeGeometryMock).toHaveBeenCalledWith(geometry);
  });

  it("参数刚失效时不再把已返回的模型转换为预览网格", async () => {
    const controller = new AbortController();
    const geometry = {} as never;
    const workerPort = { generateGrid: vi.fn().mockResolvedValue({ geometry, volume: 1 }), exportSTL: vi.fn() };
    const pending = generateGridPreview(DEFAULT_TRAY_PARAMS, workerPort, controller.signal);
    controller.abort();
    await expect(pending).rejects.toHaveProperty("name", "AbortError");
    expect(jscadToThreeGeometryMock).not.toHaveBeenCalledWith(geometry);
  });

  it("builds filenames and exports both STL and JSON blobs", async () => {
    const geometry = { id: "grid-geom" } as never;
    const stlBlob = new Blob(["stl"], { type: "application/sla" });
    const workerPort = {
      generateGrid: vi.fn(),
      exportSTL: vi.fn().mockResolvedValue({
        blob: stlBlob,
        filename: "tray_2x5_32mm.stl",
      }),
    };
    const downloadPort = {
      downloadBlob: vi.fn(),
    };

    expect(getGridSTLFilename(DEFAULT_TRAY_PARAMS)).toBe("tray_2x5_32mm.stl");
    expect(getGridSTLFilename({ ...DEFAULT_TRAY_PARAMS, basePlateOnly: true })).toBe("tray_2x5_plate_32mm.stl");

    await exportGridModelFiles(
      captureModeParamSnapshot("grid", DEFAULT_TRAY_PARAMS),
      geometry,
      workerPort,
      downloadPort,
    );

    expect(workerPort.exportSTL).toHaveBeenCalledWith(
      geometry,
      "tray_2x5_32mm.stl",
    );
    expect(downloadPort.downloadBlob).toHaveBeenCalledTimes(2);
    expect(downloadPort.downloadBlob).toHaveBeenNthCalledWith(
      1,
      stlBlob,
      "tray_2x5_32mm.stl",
    );
    expect(downloadPort.downloadBlob.mock.calls[1]?.[1]).toBe(
      "tray_2x5_32mm.json",
    );
    await expect(
      downloadPort.downloadBlob.mock.calls[1]?.[0].text(),
    ).resolves.toContain('"mode": "grid"');
    await expect(
      downloadPort.downloadBlob.mock.calls[1]?.[0].text(),
    ).resolves.toContain('"columns": 2');
  });

  it("分层托盘完整导出沿用预览时已验证的文件，文件名和参数仍取自本次快照", async () => {
    const geometry = { positions: new Float32Array(), normals: new Float32Array(), stl: new Blob(["checked"]) };
    const workerPort = { generateGrid: vi.fn(), exportSTL: vi.fn() };
    const downloadBlob = vi.fn();
    const snapshot = captureModeParamSnapshot("grid", { ...DEFAULT_TRAY_PARAMS, rows: 7 });
    await exportGridModelFiles(snapshot, geometry, workerPort, { downloadBlob });
    expect(workerPort.exportSTL).not.toHaveBeenCalled();
    expect(downloadBlob.mock.calls[0][0]).toBe(geometry.stl);
    expect(downloadBlob.mock.calls.map(([, name]) => name)).toEqual(["tray_2x7_32mm.stl", "tray_2x7_32mm.json"]);
    expect(JSON.parse(await downloadBlob.mock.calls[1][0].text()).params.rows).toBe(7);
  });

  it("includes both nominal dimensions in rectangular grid filenames", () => {
    const rectangularParams = {
      ...DEFAULT_TRAY_PARAMS,
      ...createOldWorldGridSlotSnapshot(
        findOldWorldRectangularPreset("old-world-30x60")!,
      ),
    };

    expect(getGridSTLFilename(rectangularParams)).toBe(
      "tray_2x5_rectangle_30x60mm.stl",
    );
    expect(getGridSTLFilename({ ...rectangularParams, basePlateOnly: true })).toBe(
      "tray_2x5_plate_rectangle_30x60mm.stl",
    );
  });

  it("盒体快照缺少原位零件或盖子未通过磁铁桩孔闭合检查时不触发下载", async () => {
    const snapshot = captureModeParamSnapshot("grid", {
      ...DEFAULT_TRAY_PARAMS,
      stackableBox: { ...DEFAULT_TRAY_PARAMS.stackableBox!, enabled: true },
      baseHoleStructure: "magnet-post-hole",
      magnetPostHoles: { schemaVersion: 1, overridesByTargetId: {}, defaultPattern: {
        diameter: 4, depth: 1.5, holes: [{ id: "a", offsetX: 0, offsetY: 0 }],
      } },
    });
    const workerPort = { generateGrid: vi.fn(), exportSTL: vi.fn()
      .mockResolvedValueOnce({ filename: "body.stl", blob: new Blob() })
      .mockResolvedValueOnce({ filename: "lid.stl", blob: new Blob(), meshWarning: true }) };
    const port = { downloadBlob: vi.fn() };
    await expect(exportGridModelFiles(snapshot, {} as never, workerPort, port)).rejects.toThrow("重新锻造");
    expect(workerPort.exportSTL).not.toHaveBeenCalled();
    const parts = { body: {} as never, lid: {} as never, positions: new Float32Array(), normals: new Float32Array() };
    await expect(exportGridModelFiles(snapshot, parts, workerPort, port)).rejects.toThrow(/lid\.stl.*停止/);
    expect(port.downloadBlob).not.toHaveBeenCalled();
  });

  it("网格盒体复用旁置预览中的原位零件，分别导出两个 STL 和同一份参数", async () => {
    const boxParams = {
      ...DEFAULT_TRAY_PARAMS,
      stackableBox: {
        ...DEFAULT_TRAY_PARAMS.stackableBox!,
        enabled: true,
        outerWidth: 200,
        outerDepth: 150,
        outerHeight: 50,
      },
    };
    const body = { id: "body-geom" } as never;
    const lid = { id: "lid-geom" } as never;
    const bodyBlob = new Blob(["body"], { type: "application/sla" });
    const lidBlob = new Blob(["lid"], { type: "application/sla" });
    const geometry = { body, lid, positions: new Float32Array(), normals: new Float32Array() };
    const workerPort = {
      generateGrid: vi.fn().mockResolvedValue({ geometry, volume: 120, bodyVolume: 100, lidVolume: 20 }),
      exportSTL: vi
        .fn()
        .mockResolvedValueOnce({
          blob: bodyBlob,
          filename: "box_grid_200x150x50_2x5_body.stl",
        })
        .mockResolvedValueOnce({
          blob: lidBlob,
          filename: "box_grid_200x150x50_2x5_lid.stl",
        }),
    };
    const downloadPort = { downloadBlob: vi.fn() };

    const preview = await generateGridPreview(boxParams, workerPort);
    await exportGridModelFiles(
      captureModeParamSnapshot("grid", boxParams),
      preview.geometry,
      workerPort,
      downloadPort,
    );

    expect(workerPort.generateGrid).toHaveBeenCalledTimes(1);
    expect(workerPort.exportSTL.mock.calls.map(([part]) => part)).toEqual([body, lid]);
    expect(downloadPort.downloadBlob).toHaveBeenCalledTimes(3);
    expect(downloadPort.downloadBlob).toHaveBeenNthCalledWith(
      1,
      bodyBlob,
      "box_grid_200x150x50_2x5_body.stl",
    );
    expect(downloadPort.downloadBlob).toHaveBeenNthCalledWith(
      2,
      lidBlob,
      "box_grid_200x150x50_2x5_lid.stl",
    );
    expect(downloadPort.downloadBlob.mock.calls[2]?.[1]).toBe(
      "box_grid_200x150x50_2x5_body.json",
    );
  });
});

import fixture from "@/test/fixtures/contoured-ellipse-hollowing.json";
import type { CustomLayoutParams } from "@/types/custom-tray";
import { describe, expect, it, vi } from "vitest";
import { captureModeParamSnapshot } from "@/lib/mode-param-snapshot";
import { CUSTOM_LAYOUT_DEFAULTS } from "@/lib/custom-config";
import { calculateCustomEffectiveDimensions } from "@/lib/custom-layout-math";

const { jscadToThreeGeometryMock } = vi.hoisted(() => ({
  jscadToThreeGeometryMock: vi.fn(),
}));

vi.mock("@/lib/jscad-to-three", () => ({
  jscadToThreeGeometry: jscadToThreeGeometryMock,
}));

import {
  exportCustomModelFiles,
  generateCustomPreview,
  getCustomSTLFilename,
} from "@/lib/custom-layout-service";

describe("custom layout service", () => {
  it("贴合椭圆镂空沿用预览已验证的 STL，参数和文件名仍取自本次快照", async () => {
    const geometry = { positions: new Float32Array(), normals: new Float32Array(), stl: new Blob(["checked"]) };
    const workerPort = { generateCustom: vi.fn(), exportSTL: vi.fn() };
    const downloadBlob = vi.fn();
    const snapshot = captureModeParamSnapshot("custom", fixture as CustomLayoutParams);
    await exportCustomModelFiles(snapshot, geometry, workerPort, { downloadBlob },
      { width: 235.4, depth: 100.6, minX: 0, minY: 0, maxX: 235.4, maxY: 100.6 });
    expect(workerPort.exportSTL).not.toHaveBeenCalled();
    expect(downloadBlob).toHaveBeenCalledWith(geometry.stl, "tray_custom_235.4x100.6_4slots.stl");
    expect(JSON.parse(await downloadBlob.mock.calls[1][0].text()).params.slots).toHaveLength(4);
  });

  it("弧形贴合椭圆镂空导出要求 Worker 校验网格闭合", async () => {
    const geometry = { id: "custom-geom" } as never;
    const workerPort = {
      generateCustom: vi.fn(),
      exportSTL: vi.fn().mockResolvedValue({ blob: new Blob(), filename: "tray.stl" }),
    };
    await exportCustomModelFiles(
      captureModeParamSnapshot("custom", fixture as CustomLayoutParams), geometry,
      workerPort, { downloadBlob: vi.fn() },
      { width: 235.4, depth: 100.6, minX: 0, minY: 0, maxX: 235.4, maxY: 100.6 },
    );
    expect(workerPort.exportSTL).toHaveBeenCalledWith(geometry, "tray_custom_235.4x100.6_4slots.stl", true);
  });

  it("直边文件名忽略休眠固定尺寸，缺少尺寸上下文时从参数派生", () => {
    const params = { ...CUSTOM_LAYOUT_DEFAULTS, footprintStyle: "polygonal" as const,
      traySizingMode: "fixed" as const, boundarySpacingIndependent: true, boundarySpacing: 2,
      slots: [{ id: "a", x: 20, y: 20, shape: "circle" as const, width: 20, height: 20,
        slotWidth: 20, slotHeight: 20, rotation: 0 }] };
    expect(getCustomSTLFilename(params)).toBe("tray_custom_28x28_1slots.stl");
    expect(getCustomSTLFilename(params, { width: 123, depth: 87, minX: 0, maxX: 123, minY: 0, maxY: 87 }))
      .toBe("tray_custom_123x87_1slots.stl");
  });

  it("generates previews through the worker port", async () => {
    const geometry = { id: "custom-geom" } as never;
    const threeGeometry = { id: "three-custom" };
    const workerPort = {
      generateCustom: vi.fn().mockResolvedValue({ geometry, volume: 456 }),
      exportSTL: vi.fn(),
    };
    jscadToThreeGeometryMock.mockReturnValue(threeGeometry);

    const { signal } = new AbortController();
    await expect(
      generateCustomPreview(CUSTOM_LAYOUT_DEFAULTS, workerPort, signal),
    ).resolves.toEqual({
      geometry,
      threeGeometry,
      volume: 456,
    });
    expect(workerPort.generateCustom).toHaveBeenCalledWith(CUSTOM_LAYOUT_DEFAULTS, signal);
  });

  it("uses the actual tray footprint for filenames and exports JSON alongside STL", async () => {
    const geometry = { id: "custom-geom" } as never;
    const stlBlob = new Blob(["stl"], { type: "application/sla" });
    const workerPort = {
      generateCustom: vi.fn(),
      exportSTL: vi.fn().mockResolvedValue({
        blob: stlBlob,
        filename: "tray_custom_150x90_2slots.stl",
      }),
    };
    const downloadPort = {
      downloadBlob: vi.fn(),
    };
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      trayWidth: 260,
      trayDepth: 200,
      slots: [
        {
          id: "slot-1",
          x: 30,
          y: 40,
          shape: "circle" as const,
          width: 25,
          height: 25,
          rotation: 0,
        },
        {
          id: "slot-2",
          x: 70,
          y: 90,
          shape: "ellipse" as const,
          width: 30,
          height: 20,
          rotation: 15,
        },
      ],
    };
    const effectiveDimensions = {
      width: 120,
      depth: 80,
      minX: 0,
      maxX: 0,
      minY: 0,
      maxY: 0,
    };
    expect(getCustomSTLFilename(params, effectiveDimensions)).toBe(
      "tray_custom_120x80_2slots.stl",
    );

    const fixedParams = {
      ...params,
      traySizingMode: "fixed" as const,
      trayWidth: 150,
      trayDepth: 90,
    };
    expect(getCustomSTLFilename(fixedParams, effectiveDimensions)).toBe(
      "tray_custom_150x90_2slots.stl",
    );

    await exportCustomModelFiles(
      captureModeParamSnapshot("custom", fixedParams),
      geometry,
      workerPort,
      downloadPort,
      effectiveDimensions,
    );

    expect(workerPort.exportSTL).toHaveBeenCalledWith(
      geometry,
      "tray_custom_150x90_2slots.stl",
    );
    expect(downloadPort.downloadBlob).toHaveBeenCalledTimes(2);
    expect(downloadPort.downloadBlob).toHaveBeenNthCalledWith(
      1,
      stlBlob,
      "tray_custom_150x90_2slots.stl",
    );
    expect(downloadPort.downloadBlob.mock.calls[1]?.[1]).toBe(
      "tray_custom_150x90_2slots.json",
    );
    await expect(
      downloadPort.downloadBlob.mock.calls[1]?.[0].text(),
    ).resolves.toContain('"mode": "custom"');
  });

  it("自动矩形命名缺少导出尺寸时取含斜面的外形，显式尺寸不再外扩", () => {
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      boundarySpacing: 3,
      boundarySpacingIndependent: true,
      sideBevelWidth: 2,
      slots: [
        {
          id: "slot-1",
          x: 109.6,
          y: 112.8,
          shape: "circle" as const,
          width: 11,
          height: 11,
          slotWidth: 11.4,
          slotHeight: 11.4,
          rotation: 0,
        },
        {
          id: "slot-2",
          x: 89,
          y: 112.6,
          shape: "circle" as const,
          width: 11,
          height: 11,
          slotWidth: 11.4,
          slotHeight: 11.4,
          rotation: 0,
        },
        {
          id: "slot-3",
          x: 98.2,
          y: 103.1,
          shape: "circle" as const,
          width: 11,
          height: 11,
          slotWidth: 11.4,
          slotHeight: 11.4,
          rotation: 0,
        },
        {
          id: "slot-4",
          x: 81,
          y: 102.2,
          shape: "circle" as const,
          width: 11,
          height: 11,
          slotWidth: 11.4,
          slotHeight: 11.4,
          rotation: 0,
        },
      ],
    };

    expect(getCustomSTLFilename(params)).toBe("tray_custom_50x32_4slots.stl");
    expect(
      getCustomSTLFilename(params, calculateCustomEffectiveDimensions(params)),
    ).toBe("tray_custom_46x28_4slots.stl");
  });

  it("自定义盒体复用旁置预览中的原位零件，分别导出两个 STL 和同一份参数", async () => {
    const boxParams = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      stackableBox: {
        ...CUSTOM_LAYOUT_DEFAULTS.stackableBox!,
        enabled: true,
        outerWidth: 200,
        outerDepth: 150,
        outerHeight: 50,
      },
      slots: [
        {
          id: "slot-1",
          x: 60,
          y: 50,
          shape: "circle" as const,
          width: 25,
          height: 25,
          rotation: 0,
        },
      ],
    };
    const body = { id: "body-geom" } as never;
    const lid = { id: "lid-geom" } as never;
    const bodyBlob = new Blob(["body"], { type: "application/sla" });
    const lidBlob = new Blob(["lid"], { type: "application/sla" });
    const geometry = { body, lid, positions: new Float32Array(), normals: new Float32Array() };
    const workerPort = {
      generateCustom: vi.fn().mockResolvedValue({ geometry, volume: 120, bodyVolume: 100, lidVolume: 20 }),
      exportSTL: vi
        .fn()
        .mockResolvedValueOnce({
          blob: bodyBlob,
          filename: "box_custom_200x150x50_1slots_body.stl",
        })
        .mockResolvedValueOnce({
          blob: lidBlob,
          filename: "box_custom_200x150x50_1slots_lid.stl",
        }),
    };
    const downloadPort = { downloadBlob: vi.fn() };

    const preview = await generateCustomPreview(boxParams, workerPort);
    await exportCustomModelFiles(
      captureModeParamSnapshot("custom", boxParams),
      preview.geometry,
      workerPort,
      downloadPort,
      { width: 0, depth: 0, minX: 0, maxX: 0, minY: 0, maxY: 0 },
    );

    expect(workerPort.generateCustom).toHaveBeenCalledTimes(1);
    expect(workerPort.exportSTL.mock.calls.map(([part]) => part)).toEqual([body, lid]);
    expect(downloadPort.downloadBlob).toHaveBeenCalledTimes(3);
    expect(downloadPort.downloadBlob).toHaveBeenNthCalledWith(
      1,
      bodyBlob,
      "box_custom_200x150x50_1slots_body.stl",
    );
    expect(downloadPort.downloadBlob).toHaveBeenNthCalledWith(
      2,
      lidBlob,
      "box_custom_200x150x50_1slots_lid.stl",
    );
    expect(downloadPort.downloadBlob.mock.calls[2]?.[1]).toBe(
      "box_custom_200x150x50_1slots_body.json",
    );
  });
});

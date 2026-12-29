import { act, renderHook } from "@testing-library/react";
import { primitives } from "@jscad/modeling";
import { describe, expect, it, vi } from "vitest";
import { useStorageStepped } from "@/hooks/useStorageStepped";
import { loadThreeGeometry } from "@/lib/three-geometry-loader";
import { BufferGeometry } from "three";
import type {
  DownloadPort,
  StorageSteppedPartResult,
  StorageSteppedWorkerPort,
} from "@/lib/model-ports";
import type { StorageSteppedParams } from "@/types/storage-stepped";

const { cuboid } = primitives;

vi.mock("@/lib/three-geometry-loader", { spy: true });

function createFakeWorker() {
  const generationCalls: Array<{ partId: string; params: StorageSteppedParams }> = [];
  const exportCalls: Array<{ filename: string; geometry: unknown }> = [];
  const worker: StorageSteppedWorkerPort = {
    generateStorageSteppedPart: vi.fn(
      async (params, partId): Promise<StorageSteppedPartResult> => {
        generationCalls.push({ partId, params: structuredClone(params) });
        return {
          partId,
          geometry: cuboid({ size: [10, 10, 10] }),
          volume: 1000,
          assemblyOffset: [0, 0, 0],
        };
      },
    ),
    exportSTL: vi.fn(async (geometry, filename) => {
      exportCalls.push({ filename, geometry });
      return { blob: new Blob([filename]), filename };
    }),
  };
  return { worker, generationCalls, exportCalls };
}

function createDownloadRecorder() {
  const files: Array<{ filename: string; blob: Blob }> = [];
  const port: DownloadPort = {
    downloadBlob(blob, filename) {
      files.push({ filename, blob });
    },
  };
  return { port, files };
}

async function generate(result: { current: ReturnType<typeof useStorageStepped> }) {
  await act(async () => {
    await result.current.handleGenerate();
  });
}

describe("useStorageStepped", () => {
  function renderSlotEditor() {
    let id = 0;
    return renderHook(() => useStorageStepped({ idFactory: { createId: () => `slot-${++id}` } }));
  }

  it("收纳连续新增按成品槽距向右延伸，右侧放不下时向左找空位，撤销只去掉最后一个", () => {
    const { result } = renderSlotEditor();
    for (let i = 0; i < 4; i++) act(() => result.current.addSlot(32));
    const { slots } = result.current.currentTray;
    const pitch = slots[0].slotWidth! + result.current.params.slotSpacing;
    expect(slots.map((slot) => slot.x)).toEqual([0, 1, 2, -1].map((n) => expect.closeTo(117.7 + n * pitch)));
    expect(slots.every((slot) => slot.y === slots[0].y)).toBe(true);
    expect(result.current.validation.errors).toEqual([]);
    expect(result.current.params.trays[1].slots).toEqual([]);
    act(() => result.current.undo());
    expect(result.current.currentTray.slots).toEqual(slots.slice(0, -1));
  });

  it("旋转椭圆后新增圆槽按实际宽度留距，保留原槽的坐标和转角", () => {
    const { result } = renderSlotEditor();
    act(() => result.current.addSlot(60, 35.5, { outerOffset: 0.35 }));
    const id = result.current.currentTray.slots[0].id;
    act(() => result.current.updateSlotRotation(id, 90));
    const before = result.current.currentTray.slots[0];
    act(() => result.current.addSlot(25));
    const [first, second] = result.current.currentTray.slots;
    expect(first).toEqual(before);
    expect(second.x - first.x).toBeCloseTo(35.5 / 2 + 0.35 + result.current.params.slotSpacing + second.slotWidth! / 2);
    expect(result.current.validation.errors).toEqual([]);
  });

  it("收纳找不到合规候选时保留可调整的新槽和错误提示，不覆盖之前的槽心", () => {
    const { result } = renderSlotEditor();
    act(() => result.current.addSlot(180, 60));
    act(() => result.current.addSlot(180, 60));
    const [first, second] = result.current.currentTray.slots;
    expect(first.x).toBeCloseTo(117.7);
    expect(second.x).not.toBe(first.x);
    expect(result.current.validation.errors).toMatchObject([{ slotIds: [first.id, second.id] }]);
  });

  it("切换混合深度后保持原槽位居中，第 4 阶可独立编辑并通过撤销恢复", () => {
    const { result } = renderSlotEditor();
    act(() => result.current.addSlot(32));
    act(() => result.current.setDepthPreset("300-60-60-80-100"));
    expect(result.current.params.trays[0].slots[0].y).toBeCloseTo(27.7);
    act(() => result.current.setCurrentStepIndex(3));
    act(() => result.current.addSlot(32));
    expect(result.current.params.trays[3].slots[0].y).toBeCloseTo(47.7);

    act(() => result.current.setDepthPreset("240"));
    expect(result.current.currentStepIndex).toBe(2);
    expect(result.current.params.trays).toHaveLength(3);
    act(() => result.current.undo());
    expect(result.current.params.trays[3].slots).toHaveLength(1);
  });

  it("整阶复制可以撤销和重做，撤销后的新编辑会清除重做", () => {
    const { result } = renderSlotEditor();
    act(() => result.current.addSlot(32));
    act(() => result.current.copyTrayToStep(1));
    const copied = result.current.persistedParams.trays[1];
    expect(copied.slots).toHaveLength(1);

    act(() => result.current.undo());
    expect(result.current.persistedParams.trays[1].slots).toHaveLength(0);
    expect(result.current.canRedo).toBe(true);
    act(() => result.current.redo());
    expect(result.current.persistedParams.trays[1]).toEqual(copied);
    expect(result.current.canRedo).toBe(false);

    act(() => result.current.undo());
    act(() => result.current.setHeightSpec("storage"));
    expect(result.current.canRedo).toBe(false);
    act(() => result.current.redo());
    expect(result.current.persistedParams.trays[1].slots).toHaveLength(0);
    expect(result.current.persistedParams.heightSpecId).toBe("storage");
  });

  it("首次生成按主体与三块托盘分别请求，并缓存为独立零件", async () => {
    const { worker, generationCalls } = createFakeWorker();
    const { port } = createDownloadRecorder();
    const { result } = renderHook(() =>
      useStorageStepped({ workerPort: worker, downloadPort: port }),
    );

    expect(result.current.parts).toHaveLength(0);
    expect(result.current.isPreviewStale).toBe(true);

    await generate(result);

    expect(generationCalls.map((call) => call.partId)).toEqual([
      "body",
      "tray-1",
      "tray-2",
      "tray-3",
    ]);
    expect(result.current.parts).toHaveLength(4);
    expect(result.current.isPreviewStale).toBe(false);
    expect(result.current.volume).toBeGreaterThan(0);
  });

  it("切换主体高度只重建主体并更新三块托盘的装配位置", async () => {
    const { worker, generationCalls } = createFakeWorker();
    const { port } = createDownloadRecorder();
    const { result } = renderHook(() =>
      useStorageStepped({ workerPort: worker, downloadPort: port }),
    );
    await generate(result);
    const trayGeometry = result.current.parts[1].threeGeometry;
    expect(result.current.parts.map((part) => part.assemblyOffset[2])).toEqual([0, 24, 64, 104]);
    generationCalls.length = 0;

    act(() => result.current.setHeightSpec("storage"));
    await generate(result);

    expect(generationCalls.map((call) => call.partId)).toEqual(["body"]);
    expect(result.current.params.heightSpecId).toBe("storage");
    expect(result.current.parts.map((part) => part.assemblyOffset[2])).toEqual([0, 34, 74, 114]);
    expect(result.current.parts[1].threeGeometry).toBe(trayGeometry);
    expect(result.current.isPreviewStale).toBe(false);
  });

  it("修改某一阶槽位只重建该托盘", async () => {
    const { worker, generationCalls } = createFakeWorker();
    const { port } = createDownloadRecorder();
    const { result } = renderHook(() =>
      useStorageStepped({ workerPort: worker, downloadPort: port }),
    );
    await generate(result);
    generationCalls.length = 0;

    act(() => {
      result.current.setCurrentStepIndex(1);
      result.current.addSlot(32);
    });
    await generate(result);

    expect(generationCalls.map((call) => call.partId)).toEqual(["tray-2"]);
    expect(result.current.params.trays[1].slots).toHaveLength(1);
  });

  it("接口变化使全部零件重建", async () => {
    const { worker, generationCalls } = createFakeWorker();
    const { port } = createDownloadRecorder();
    const { result } = renderHook(() =>
      useStorageStepped({ workerPort: worker, downloadPort: port }),
    );
    await generate(result);
    generationCalls.length = 0;

    act(() => result.current.updateInterface("assemblyClearance", 0.4));
    await generate(result);

    expect(generationCalls.map((call) => call.partId)).toEqual([
      "body",
      "tray-1",
      "tray-2",
      "tray-3",
    ]);
  });

  it("复制托盘可撤销，其他阶保持独立", async () => {
    const { worker } = createFakeWorker();
    const { port } = createDownloadRecorder();
    let counter = 0;
    const { result } = renderHook(() =>
      useStorageStepped({
        workerPort: worker,
        downloadPort: port,
        idFactory: { createId: () => `slot-${++counter}` },
      }),
    );

    act(() => {
      result.current.setCurrentStepIndex(0);
      result.current.addSlot(32);
    });
    expect(result.current.params.trays[0].slots).toHaveLength(1);

    act(() => result.current.copyTrayToStep(1));
    expect(result.current.params.trays[1].slots).toHaveLength(1);
    expect(result.current.params.trays[0].slots[0].id).not.toBe(
      result.current.params.trays[1].slots[0].id,
    );

    act(() => result.current.undo());
    expect(result.current.params.trays[1].slots).toHaveLength(0);
    expect(result.current.params.trays[0].slots).toHaveLength(1);
  });

  it("一次拖动只产生一次撤销记录", () => {
    const { worker } = createFakeWorker();
    const { port } = createDownloadRecorder();
    const { result } = renderHook(() =>
      useStorageStepped({ workerPort: worker, downloadPort: port }),
    );

    act(() => result.current.addSlot(32));
    const slot = result.current.params.trays[0].slots[0];
    const originalX = slot.x;

    act(() => {
      result.current.beginContinuousEdit();
      result.current.updateMultipleSlotsLive([{ id: slot.id, x: 50, y: 30 }]);
      result.current.updateMultipleSlotsLive([{ id: slot.id, x: 55, y: 32 }]);
      result.current.commitContinuousEdit();
    });

    expect(result.current.params.trays[0].slots[0]).toMatchObject({ x: 55, y: 32 });
    act(() => result.current.undo());
    expect(result.current.params.trays[0].slots[0].x).toBeCloseTo(originalX, 6);
  });

  it("非法托盘只阻断自身导出，主体仍可导出", async () => {
    const { worker, exportCalls } = createFakeWorker();
    const { port, files } = createDownloadRecorder();
    const { result } = renderHook(() =>
      useStorageStepped({ workerPort: worker, downloadPort: port }),
    );

    act(() =>
      result.current.updateBaseHole({
        baseHoleStructure: "magnet-post-hole",
        magnetPostHoleDepth: 3,
      }),
    );
    expect(
      result.current.getPartBlockingReason("tray-1"),
    ).not.toBeNull();
    expect(result.current.getPartBlockingReason("body")).toBeNull();

    await act(async () => {
      await result.current.handleExportBody();
    });
    expect(exportCalls).toHaveLength(1);
    expect(files).toHaveLength(2);

    await act(async () => {
      await result.current.handleExportCurrentTray();
    });
    expect(exportCalls).toHaveLength(1);
    expect(files).toHaveLength(2);
  });

  it("整套导出准备四件 STL 与一份 JSON 后才触发下载", async () => {
    const { worker, exportCalls } = createFakeWorker();
    const { port, files } = createDownloadRecorder();
    const { result } = renderHook(() =>
      useStorageStepped({ workerPort: worker, downloadPort: port }),
    );

    await act(async () => {
      await result.current.handleExportAll();
    });

    expect(exportCalls).toHaveLength(4);
    expect(files.map((file) => file.filename)).toEqual([
      "storage_stepped_standard_body_ssi1.stl",
      "storage_stepped_standard_tray-step1_ssi1.stl",
      "storage_stepped_standard_tray-step2_ssi1.stl",
      "storage_stepped_standard_tray-step3_ssi1.stl",
      "storage_stepped_standard_params_ssi1.json",
    ]);
  });

  it("锻造时同时导出整套和当前托盘，每件只建模一次并保留各自的参数文件", async () => {
    const { worker, generationCalls, exportCalls } = createFakeWorker();
    const { port, files } = createDownloadRecorder();
    const { result } = renderHook(() => useStorageStepped({ workerPort: worker, downloadPort: port }));
    await act(async () => {
      await Promise.all([
        result.current.handleGenerate(),
        result.current.handleExportAll(),
        result.current.handleExportCurrentTray(),
      ]);
    });
    expect(generationCalls.map(c => c.partId)).toEqual(["body", "tray-1", "tray-2", "tray-3"]);
    expect(files).toHaveLength(7);
    const trays = exportCalls.filter(c => c.filename.includes("tray-step1"));
    expect(trays).toHaveLength(2);
    expect(trays[0].geometry).toBe(trays[1].geometry);
    expect(result.current.parts).toHaveLength(4);
  });

  it("收纳锻造被取消时仅补建导出所需的主体，保留点击时的高度", async () => {
    const { worker, generationCalls } = createFakeWorker();
    vi.mocked(worker.generateStorageSteppedPart).mockImplementationOnce((_params, _id, signal) =>
      new Promise((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason))),
    );
    const { port, files } = createDownloadRecorder();
    const { result } = renderHook(() => useStorageStepped({ workerPort: worker, downloadPort: port }));
    await act(async () => {
      const preview = result.current.handleGenerate();
      const exporting = result.current.handleExportBody();
      expect(worker.generateStorageSteppedPart).toHaveBeenCalledTimes(4);
      result.current.cancelGeneration();
      result.current.setHeightSpec("storage");
      await Promise.all([preview, exporting]);
    });
    expect(result.current.parts).toHaveLength(0);
    expect(generationCalls.at(-1)).toMatchObject({ partId: "body", params: { heightSpecId: "standard" } });
    expect(worker.generateStorageSteppedPart).toHaveBeenCalledTimes(5);
    expect(files).toHaveLength(2);
    expect(files[0].filename).toContain("standard_body");
  });

  it("锻造中的主体建模失败时整套不下载，不重试掩盖错误", async () => {
    const { worker } = createFakeWorker();
    vi.mocked(worker.generateStorageSteppedPart).mockRejectedValueOnce(new Error("主体生成失败"));
    const { port, files } = createDownloadRecorder();
    const { result } = renderHook(() => useStorageStepped({ workerPort: worker, downloadPort: port }));
    await act(async () => {
      await Promise.all([result.current.handleGenerate(), result.current.handleExportAll()]);
    });
    expect(worker.generateStorageSteppedPart).toHaveBeenCalledTimes(4);
    expect(result.current.workerErrors.body).toBe("主体生成失败");
    expect(files).toHaveLength(0);
  });

  it("导出复用同一零件的打印几何，改高度只重建主体，改槽位只重建当前托盘", async () => {
    const { worker, generationCalls, exportCalls } = createFakeWorker();
    const { port, files } = createDownloadRecorder();
    const { result } = renderHook(() => useStorageStepped({ workerPort: worker, downloadPort: port }));
    await generate(result);
    const preview = await Promise.all(vi.mocked(worker.generateStorageSteppedPart).mock.results.map(r => r.value));
    generationCalls.length = 0;

    await act(() => result.current.handleExportAll());
    await act(() => result.current.handleExportCurrentTray());
    expect(generationCalls).toEqual([]);
    expect(files).toHaveLength(7);
    for (const [i, part] of [...preview, preview[1]].entries()) {
      expect(exportCalls[i].geometry).toBe(part.geometry);
      expect(vi.mocked(worker.exportSTL).mock.calls[i][2]).toBe(true);
    }

    act(() => result.current.setHeightSpec("storage"));
    await act(() => result.current.handleExportAll());
    expect(generationCalls.map(call => call.partId)).toEqual(["body"]);
    expect(files[7].filename).toContain("storage_stepped_storage_body");

    act(() => result.current.addSlot(32));
    await act(() => result.current.handleExportCurrentTray());
    expect(generationCalls.map(call => call.partId)).toEqual(["body", "tray-1"]);
    expect(exportCalls.at(-1)?.geometry).not.toBe(preview[1].geometry);
  });

  it("过期生成结果不覆盖新参数对应的缓存", async () => {
    const resolvers: Array<(value: StorageSteppedPartResult) => void> = [];
    const worker: StorageSteppedWorkerPort = {
      generateStorageSteppedPart: vi.fn(
        (_params, partId) =>
          new Promise<StorageSteppedPartResult>((resolve) => {
            resolvers.push(resolve);
            void partId;
          }),
      ),
      exportSTL: vi.fn(async (_geometry, filename) => ({
        blob: new Blob([filename]),
        filename,
      })),
    };
    const { port } = createDownloadRecorder();
    let counter = 0;
    const { result } = renderHook(() =>
      useStorageStepped({
        workerPort: worker,
        downloadPort: port,
        idFactory: { createId: () => `slot-${++counter}` },
      }),
    );

    let generatePromise: Promise<void> | null = null;
    act(() => {
      generatePromise = result.current.handleGenerate();
    });
    expect(resolvers).toHaveLength(4);
    const calls = vi.mocked(worker.generateStorageSteppedPart).mock.calls;
    const signal = calls[0][2];
    expect(signal?.aborted).toBe(false);
    expect(calls.every(call => call[2] === signal)).toBe(true);

    act(() => result.current.setHeightSpec("storage"));
    expect(signal?.aborted).toBe(true);

    await act(async () => {
      for (const resolve of resolvers) {
        resolve({
          partId: "body",
          geometry: cuboid({ size: [1, 1, 1] }),
          volume: 1,
          assemblyOffset: [0, 0, 0],
        });
      }
      await generatePromise;
    });

    expect(result.current.parts).toHaveLength(0);
    expect(result.current.isGenerating).toBe(false);
  });
});

describe("useStorageStepped 资源释放", () => {
  it("取消新一轮收纳锻造时保留旧缓存和过期标记，再次生成只请求改过的主体", async () => {
    const { worker, generationCalls } = createFakeWorker();
    const { result } = renderHook(() => useStorageStepped({ workerPort: worker }));
    await generate(result);
    const body = result.current.parts[0].threeGeometry;
    act(() => result.current.setHeightSpec("storage"));
    await act(async () => {
      const pending = result.current.handleGenerate();
      result.current.cancelGeneration();
      await pending;
    });
    expect(vi.mocked(worker.generateStorageSteppedPart).mock.calls.at(-1)?.[2]?.aborted).toBe(true);
    expect(result.current.isGenerating).toBe(false);
    expect(result.current.parts[0].threeGeometry).toBe(body);
    expect(result.current.isPreviewStale).toBe(true);
    generationCalls.length = 0;
    await generate(result);
    expect(generationCalls.map(call => call.partId)).toEqual(["body"]);
    expect(result.current.isPreviewStale).toBe(false);
  });

  it("网格转换期间参数变化时释放过期结果并允许重新生成", async () => {
    const { worker } = createFakeWorker();
    const { result } = renderHook(() => useStorageStepped({ workerPort: worker }));
    const { promise: converting, resolve: markConverting } = Promise.withResolvers<void>();
    const { promise: conversion, resolve: completeConversion } = Promise.withResolvers<BufferGeometry>();
    vi.mocked(loadThreeGeometry).mockImplementationOnce(() => {
      markConverting();
      return conversion;
    });
    let pending!: Promise<void>;
    await act(async () => {
      pending = result.current.handleGenerate();
      await converting;
    });
    act(() => result.current.setHeightSpec("storage"));
    const obsoleteGeometry = new BufferGeometry();
    const dispose = vi.spyOn(obsoleteGeometry, "dispose");
    await act(async () => {
      completeConversion(obsoleteGeometry);
      await pending;
    });
    expect(dispose).toHaveBeenCalledOnce();
    expect(result.current.parts).toHaveLength(0);
    expect(result.current.isGenerating).toBe(false);
    await generate(result);
    expect(result.current.parts).toHaveLength(4);
    expect(result.current.isPreviewStale).toBe(false);
  });

  it("同一批 React 更新内完成锻造后立即导出和重试，复用新几何且只释放被替换的主体", async () => {
    const { worker, generationCalls, exportCalls } = createFakeWorker();
    const { port } = createDownloadRecorder();
    const { result } = renderHook(
      () => useStorageStepped({ workerPort: worker, downloadPort: port }),
      { reactStrictMode: true },
    );
    await generate(result);
    const [body, ...trays] = result.current.parts.map((p) => vi.spyOn(p.threeGeometry, "dispose"));
    generationCalls.length = 0;
    act(() => result.current.setHeightSpec("storage"));
    await act(async () => {
      await result.current.handleGenerate();
      await result.current.handleExportBody();
      await result.current.handleGenerate();
    });

    expect.soft(body).toHaveBeenCalledOnce();
    for (const tray of trays) expect(tray).not.toHaveBeenCalled();
    expect(generationCalls.map(c => c.partId)).toEqual(["body"]);
    expect(exportCalls).toHaveLength(1);
    expect(result.current.isPreviewStale).toBe(false);
  });

  it("卸载时释放缓存的 Three.js 几何", async () => {
    const { worker } = createFakeWorker();
    const { port } = createDownloadRecorder();
    const { result, unmount } = renderHook(() =>
      useStorageStepped({ workerPort: worker, downloadPort: port }),
    );
    await generate(result);
    const geometries = result.current.parts.map((part) => part.threeGeometry);
    const spies = geometries.map((geometry) => vi.spyOn(geometry, "dispose"));
    unmount();
    for (const spy of spies) {
      expect(spy).toHaveBeenCalled();
    }
  });
});

describe("useStorageStepped 失败与重试", () => {
  it("单件生成失败会记录错误，重试成功后清除", async () => {
    let failTray = true;
    const worker: StorageSteppedWorkerPort = {
      generateStorageSteppedPart: vi.fn(async (_params, partId): Promise<StorageSteppedPartResult> => {
        if (partId === "tray-2" && failTray) {
          throw new Error("模拟几何失败");
        }
        return {
          partId,
          geometry: cuboid({ size: [2, 2, 2] }),
          volume: 8,
          assemblyOffset: [0, 0, 0],
        };
      }),
      exportSTL: vi.fn(async (_geometry, filename) => ({
        blob: new Blob([filename]),
        filename,
      })),
    };
    const { port } = createDownloadRecorder();
    const { result } = renderHook(() =>
      useStorageStepped({ workerPort: worker, downloadPort: port }),
    );

    await generate(result);
    expect(result.current.parts.map((part) => part.partId)).toEqual([
      "body",
      "tray-1",
      "tray-3",
    ]);
    expect(result.current.workerErrors["tray-2"]).toContain("模拟几何失败");
    expect(result.current.isPreviewStale).toBe(true);

    failTray = false;
    await generate(result);
    expect(result.current.parts.map((part) => part.partId)).toEqual([
      "body",
      "tray-1",
      "tray-2",
      "tray-3",
    ]);
    expect(result.current.workerErrors["tray-2"]).toBeUndefined();
    expect(result.current.isPreviewStale).toBe(false);
  });
});

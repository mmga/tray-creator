import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerResponse } from "@/lib/worker/tray.worker";
import { DEFAULT_TRAY_PARAMS } from "@/lib/grid-config";
import { CUSTOM_LAYOUT_DEFAULTS } from "@/lib/custom-config";
import { STEPPED_LAYOUT_DEFAULTS } from "@/lib/stepped-config";
import { BASE_CONVERTER_DEFAULTS } from "@/lib/base-converter-config";
import { createDefaultStorageSteppedParams } from "@/lib/storage-stepped-config";

class FakeWorker {
  static instances: FakeWorker[] = [];

  onmessage: ((event: MessageEvent<WorkerResponse>) => unknown) | null = null;
  onerror: ((event: ErrorEvent) => unknown) | null = null;
  onmessageerror: ((event: MessageEvent) => unknown) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();

  constructor(url: URL, options: WorkerOptions) {
    void url;
    void options;
    FakeWorker.instances.push(this);
  }

  emit(data: WorkerResponse) {
    this.onmessage?.({ data } as MessageEvent<WorkerResponse>);
  }

  emitError(message: string) {
    this.onerror?.({ message } as ErrorEvent);
  }

  emitMessageError() {
    this.onmessageerror?.({ data: null } as MessageEvent);
  }
}

async function observeSettlement(promise: Promise<unknown>) {
  return Promise.race([
    promise.then(
      () => ({ status: "resolved" as const }),
      (error: unknown) => ({ status: "rejected" as const, error }),
    ),
    new Promise<{ status: "pending" }>((resolve) => {
      setTimeout(() => resolve({ status: "pending" }), 0);
    }),
  ]);
}

describe("worker service", () => {
  beforeEach(() => {
    vi.resetModules();
    FakeWorker.instances = [];
    vi.stubGlobal("Worker", FakeWorker as unknown as typeof Worker);
  });

  it("终止运行中的预览后，原队列的导出交给新线程，旧响应与重复取消均无效", async () => {
    const { trayWorkerService } = await import("@/lib/worker/worker-service");
    const service = trayWorkerService!;
    const controller = new AbortController();
    const old = FakeWorker.instances[0];
    const preview = service.generateGrid(DEFAULT_TRAY_PARAMS, controller.signal);
    const output = service.exportSTL({} as never, "saved.stl");
    expect(old.postMessage).toHaveBeenCalledTimes(1);
    const { requestId } = old.postMessage.mock.calls[0][0];
    controller.abort();
    await expect(preview).rejects.toHaveProperty("name", "AbortError");
    expect(old.terminate).toHaveBeenCalledTimes(1);

    const next = FakeWorker.instances[1];
    const [file] = next.postMessage.mock.calls[0];
    expect(file).toMatchObject({ type: "EXPORT_STL", filename: "saved.stl" });
    old.emit({ type: "ERROR", requestId, message: "过期的错误" });
    old.emitError("过期线程退出");
    next.emit({ type: "EXPORT_SUCCESS", requestId: file.requestId, filename: "saved.stl", blob: new Blob() });
    await expect(output).resolves.toMatchObject({ filename: "saved.stl" });
    expect(next.terminate).not.toHaveBeenCalled();
  });

  it("预先取消和中途撤销排队请求都不打断另一份建模，完成后取消不影响后续任务", async () => {
    const { trayWorkerService } = await import("@/lib/worker/worker-service");
    const service = trayWorkerService!;
    const worker = FakeWorker.instances[0];
    const canceled = new AbortController();
    const kept = new AbortController();
    const base = service.generateBaseConverter(BASE_CONVERTER_DEFAULTS, kept.signal);
    const preview = service.generateCustom(CUSTOM_LAYOUT_DEFAULTS, canceled.signal);
    const split = service.generateSteppedSplitParts(STEPPED_LAYOUT_DEFAULTS, canceled.signal);
    canceled.abort();
    await expect(preview).rejects.toHaveProperty("name", "AbortError");
    await expect(split).rejects.toHaveProperty("name", "AbortError");
    await expect(service.generateStepped(STEPPED_LAYOUT_DEFAULTS, canceled.signal))
      .rejects.toHaveProperty("name", "AbortError");
    const next = service.generateGrid(DEFAULT_TRAY_PARAMS);
    expect(worker.postMessage).toHaveBeenCalledTimes(1);
    const success = (i: number) => worker.emit({
      type: "GENERATION_SUCCESS", requestId: worker.postMessage.mock.calls[i][0].requestId,
      geometry: {} as never, volumeInfo: 1,
    });
    success(0);
    kept.abort();
    await expect(base).resolves.toMatchObject({ volume: 1 });
    expect(worker.postMessage.mock.calls[1][0].type).toBe("GENERATE_GRID");
    success(1);
    await expect(next).resolves.toMatchObject({ volume: 1 });
    expect(worker.terminate).not.toHaveBeenCalled();
  });

  it("将排布轮次交给建模线程并按请求编号接收建议", async () => {
    const { trayWorkerService } = await import("@/lib/worker/worker-service");
    const worker = FakeWorker.instances[0];
    const promise = trayWorkerService!.optimizeStepped(STEPPED_LAYOUT_DEFAULTS, 2);
    const [request] = worker.postMessage.mock.calls[0];
    expect(request).toMatchObject({ type: "OPTIMIZE_STEPPED", params: STEPPED_LAYOUT_DEFAULTS, variantIndex: 2 });
    worker.emit({ type: "STEPPED_OPTIMIZATION_SUCCESS", requestId: request.requestId, proposals: [] });
    await expect(promise).resolves.toEqual([]);
  });

  it("posts generation requests and resolves successful responses", async () => {
    const { trayWorkerService } = await import("@/lib/worker/worker-service");
    const service = trayWorkerService;
    expect(service).not.toBeNull();

    const worker = FakeWorker.instances[0];
    const geometry = { id: "grid-geom" } as never;
    const promise = service!.generateGrid(DEFAULT_TRAY_PARAMS);
    const request = worker.postMessage.mock.calls[0]?.[0] as {
      type: string;
      requestId: string;
      params: unknown;
    };

    expect(request.type).toBe("GENERATE_GRID");
    expect(request.params).toEqual(DEFAULT_TRAY_PARAMS);

    worker.emit({
      type: "GENERATION_SUCCESS",
      requestId: request.requestId,
      geometry,
      volumeInfo: 321,
    });

    await expect(promise).resolves.toEqual({ geometry, volume: 321 });
  });

  it("同时撤销整组收纳预览只终止一次线程，不再投递过期托盘，其他请求继续", async () => {
    const { trayWorkerService } = await import("@/lib/worker/worker-service");
    const service = trayWorkerService!;
    const params = createDefaultStorageSteppedParams();
    const controller = new AbortController();
    const requests = ["body", "tray-1", "tray-2", "tray-3"].map(partId =>
      service.generateStorageSteppedPart(params, partId, controller.signal),
    );
    const output = service.exportSTL({} as never, "keep.stl");
    const settled = Promise.allSettled(requests);
    controller.abort();

    expect(FakeWorker.instances).toHaveLength(2);
    const [first, next] = FakeWorker.instances;
    expect(first.terminate).toHaveBeenCalledOnce();
    expect(first.postMessage).toHaveBeenCalledOnce();
    const [request] = next.postMessage.mock.calls[0];
    expect(request.type).toBe("EXPORT_STL");
    next.emit({ type: "EXPORT_SUCCESS", requestId: request.requestId, filename: "keep.stl", blob: new Blob() });
    await expect(output).resolves.toMatchObject({ filename: "keep.stl" });
    for (const result of await settled) expect(result).toMatchObject({ status: "rejected", reason: { name: "AbortError" } });
  });

  it("routes storage stepped part requests and keeps the assembly offset", async () => {
    const { trayWorkerService } = await import("@/lib/worker/worker-service");
    const worker = FakeWorker.instances[0];
    const params = createDefaultStorageSteppedParams();
    const promise = trayWorkerService!.generateStorageSteppedPart(params, "tray-2");
    const request = worker.postMessage.mock.calls[0]?.[0] as {
      type: string;
      requestId: string;
      partId: string;
    };
    expect(request.type).toBe("GENERATE_STORAGE_STEPPED_PART");
    expect(request.partId).toBe("tray-2");

    const geometry = { positions: new Float32Array(), normals: new Float32Array(), stl: new Blob() };
    worker.emit({
      type: "STORAGE_STEPPED_PART_SUCCESS",
      requestId: request.requestId,
      partId: "tray-2",
      geometry,
      volume: 42,
      assemblyOffset: [0, -40, 24],
    });

    await expect(promise).resolves.toEqual({
      partId: "tray-2",
      geometry,
      volume: 42,
      assemblyOffset: [0, -40, 24],
    });
  });

  it("routes base converter generation requests", async () => {
    const { trayWorkerService } = await import("@/lib/worker/worker-service");
    const worker = FakeWorker.instances[0];
    const promise = trayWorkerService!.generateBaseConverter(
      BASE_CONVERTER_DEFAULTS,
    );
    const request = worker.postMessage.mock.calls[0]?.[0] as {
      type: string;
      requestId: string;
      params: unknown;
    };
    expect(request).toMatchObject({
      type: "GENERATE_BASE_CONVERTER",
      params: BASE_CONVERTER_DEFAULTS,
    });
    worker.emit({
      type: "GENERATION_SUCCESS",
      requestId: request.requestId,
      geometry: { id: "base-converter-geom" } as never,
      volumeInfo: 42,
    });
    await expect(promise).resolves.toEqual({
      geometry: { id: "base-converter-geom" },
      volume: 42,
    });
  });

  it("routes custom, stepped, split, and outline preview requests to their response shapes", async () => {
    const { trayWorkerService } = await import("@/lib/worker/worker-service");
    const service = trayWorkerService!;
    const worker = FakeWorker.instances[0];

    const customPromise = service.generateCustom(CUSTOM_LAYOUT_DEFAULTS);
    const customRequest = worker.postMessage.mock.calls[0]?.[0] as {
      requestId: string;
      type: string;
    };
    worker.emit({
      type: "GENERATION_SUCCESS",
      requestId: customRequest.requestId,
      geometry: { id: "custom-geom" } as never,
      volumeInfo: 111,
    });
    await expect(customPromise).resolves.toEqual({
      geometry: { id: "custom-geom" },
      volume: 111,
    });

    const steppedPromise = service.generateStepped(STEPPED_LAYOUT_DEFAULTS);
    const steppedGenerationRequest = worker.postMessage.mock.calls[1]?.[0] as {
      requestId: string;
      type: string;
    };
    expect(steppedGenerationRequest.type).toBe("GENERATE_STEPPED");
    worker.emit({
      type: "GENERATION_SUCCESS",
      requestId: steppedGenerationRequest.requestId,
      geometry: { id: "stepped-geom" } as never,
      volumeInfo: 222,
    });
    await expect(steppedPromise).resolves.toEqual({
      geometry: { id: "stepped-geom" },
      volume: 222,
    });

    const steppedSplitPromise = service.generateSteppedSplitParts(
      STEPPED_LAYOUT_DEFAULTS,
    );
    const steppedSplitRequest = worker.postMessage.mock.calls[2]?.[0] as {
      requestId: string;
      type: string;
    };
    expect(steppedSplitRequest.type).toBe("GENERATE_STEPPED_SPLIT_PARTS");
    worker.emit({
      type: "STEPPED_SPLIT_PARTS_SUCCESS",
      requestId: steppedSplitRequest.requestId,
      parts: [
        {
          index: 0,
          filenameLabel: "part_01_cad_low",
          label: "低组",
          fromHeight: 0,
          toHeight: 10,
          geometry: { id: "cad-split-geom" } as never,
        },
      ],
    });
    await expect(steppedSplitPromise).resolves.toEqual({
      parts: [
        {
          index: 0,
          filenameLabel: "part_01_cad_low",
          label: "低组",
          fromHeight: 0,
          toHeight: 10,
          geometry: { id: "cad-split-geom" },
        },
      ],
    });

    const previewPromise =
      service.generateSteppedOutlinePreview(STEPPED_LAYOUT_DEFAULTS);
    const previewRequest = worker.postMessage.mock.calls[3]?.[0] as {
      requestId: string;
      type: string;
    };
    expect(previewRequest.type).toBe("GENERATE_STEPPED_OUTLINE_PREVIEW");
    worker.emit({
      type: "STEPPED_OUTLINE_PREVIEW_SUCCESS",
      requestId: previewRequest.requestId,
      outlinePreview: null,
      durationMs: 9,
    });
    await expect(previewPromise).resolves.toEqual({
      outlinePreview: null,
      durationMs: 9,
    });
  });

  it("自定义分层响应保留显示缓冲区、已验证的 STL 和体积", async () => {
    const { trayWorkerService } = await import("@/lib/worker/worker-service");
    const worker = FakeWorker.instances[0];
    const pending = trayWorkerService!.generateCustom(CUSTOM_LAYOUT_DEFAULTS);
    const { requestId } = worker.postMessage.mock.lastCall![0];
    const geometry = { positions: new Float32Array(), normals: new Float32Array(), stl: new Blob() };
    worker.emit({ type: "LAYER_MESH_SUCCESS", requestId, geometry, volumeInfo: 128 });
    await expect(pending).resolves.toEqual({ geometry, volume: 128 });
  });

  it("网格和自定义盒体预览直接带回打印件与分项体积", async () => {
    const { trayWorkerService } = await import("@/lib/worker/worker-service");
    const worker = FakeWorker.instances[0];
    for (const type of ["GENERATE_GRID", "GENERATE_CUSTOM"]) {
      const promise = type === "GENERATE_GRID"
        ? trayWorkerService!.generateGrid(DEFAULT_TRAY_PARAMS)
        : trayWorkerService!.generateCustom(CUSTOM_LAYOUT_DEFAULTS);
      const request = worker.postMessage.mock.lastCall![0];
      expect(request.type).toBe(type);
      const geometry = {
        body: { id: "body" } as never, lid: { id: "lid" } as never,
        positions: new Float32Array(), normals: new Float32Array(),
      };
      worker.emit({ type: "BOX_PARTS_SUCCESS", requestId: request.requestId, geometry, bodyVolume: 80, lidVolume: 15 });
      await expect(promise).resolves.toEqual({ geometry, volume: 95, bodyVolume: 80, lidVolume: 15 });
    }
  });

  it("exports STL blobs and rejects worker errors", async () => {
    const { trayWorkerService } = await import("@/lib/worker/worker-service");
    const service = trayWorkerService!;
    const worker = FakeWorker.instances[0];

    const exportPromise = service.exportSTL(
      { id: "geom" } as never,
      "model.stl",
    );
    const exportRequest = worker.postMessage.mock.calls[0]?.[0] as {
      requestId: string;
      type: string;
    };
    expect(exportRequest.type).toBe("EXPORT_STL");
    const blob = new Blob(["stl"], { type: "application/sla" });
    worker.emit({
      type: "EXPORT_SUCCESS",
      requestId: exportRequest.requestId,
      blob,
      filename: "model.stl",
      meshWarning: true,
    });
    await expect(exportPromise).resolves.toEqual({
      blob,
      filename: "model.stl",
      meshWarning: true,
    });

    const errorPromise = service.generateGrid(DEFAULT_TRAY_PARAMS);
    const errorRequest = worker.postMessage.mock.calls[1]?.[0] as {
      requestId: string;
    };
    worker.emit({
      type: "ERROR",
      requestId: errorRequest.requestId,
      message: "boom",
    });
    await expect(errorPromise).rejects.toThrow("boom");

    const split = service.generateSteppedSplitParts(STEPPED_LAYOUT_DEFAULTS);
    const { requestId } = worker.postMessage.mock.calls[2][0];
    worker.emit({ type: "ERROR", requestId, message: "装配干涉", slotId: "slot-7" });
    await expect(split).rejects.toMatchObject({ slotId: "slot-7", message: "装配干涉" });
  });

  it("rejects unexpected response types and terminates the worker", async () => {
    const { trayWorkerService } = await import("@/lib/worker/worker-service");
    const service = trayWorkerService!;
    const worker = FakeWorker.instances[0];

    const promise = service.exportSTL({ id: "geom" } as never, "model.stl");
    const request = worker.postMessage.mock.calls[0]?.[0] as {
      requestId: string;
    };
    worker.emit({
      type: "GENERATION_SUCCESS",
      requestId: request.requestId,
      geometry: { id: "unexpected" } as never,
      volumeInfo: 1,
    });
    await expect(promise).rejects.toThrow(
      "Unexpected worker response: GENERATION_SUCCESS",
    );

    service.terminate();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it("rejects requests immediately after the worker becomes unavailable", async () => {
    const { trayWorkerService } = await import("@/lib/worker/worker-service");
    const service = trayWorkerService!;

    service.terminate();

    const settlement = await observeSettlement(
      service.generateGrid(DEFAULT_TRAY_PARAMS),
    );
    expect(settlement).toMatchObject({ status: "rejected" });
  });

  it("keeps the service callable when worker initialization fails", async () => {
    vi.stubGlobal("Worker", vi.fn(() => {
      throw new Error("worker script missing");
    }));
    const { trayWorkerService } = await import("@/lib/worker/worker-service");

    expect(trayWorkerService).not.toBeNull();
    await expect(
      trayWorkerService!.generateGrid(DEFAULT_TRAY_PARAMS),
    ).rejects.toThrow("worker script missing");
  });

  it.each([
    ["error", (worker: FakeWorker) => worker.emitError("worker crashed")],
    ["messageerror", (worker: FakeWorker) => worker.emitMessageError()],
  ])("线程 %s 只中断正在执行的请求，未发送的请求交给新线程", async (_, failWorker) => {
    const { trayWorkerService } = await import("@/lib/worker/worker-service");
    const service = trayWorkerService!;
    const worker = FakeWorker.instances[0];
    const gridPromise = service.generateGrid(DEFAULT_TRAY_PARAMS);
    const customPromise = service.generateCustom(CUSTOM_LAYOUT_DEFAULTS);

    expect(worker.postMessage).toHaveBeenCalledTimes(1);
    const settled = Promise.allSettled([gridPromise, customPromise]);
    failWorker(worker);

    const next = FakeWorker.instances[1];
    expect(next.postMessage).toHaveBeenCalledTimes(1);
    const [request] = next.postMessage.mock.calls[0];
    expect(request.type).toBe("GENERATE_CUSTOM");
    failWorker(worker);
    expect(next.terminate).not.toHaveBeenCalled();
    next.emit({ type: "GENERATION_SUCCESS", requestId: request.requestId, geometry: {} as never, volumeInfo: 42 });
    await expect(settled).resolves.toMatchObject([
      { status: "rejected" },
      { status: "fulfilled", value: { volume: 42 } },
    ]);
  });

  it("recreates a crashed worker for the next request", async () => {
    const { trayWorkerService } = await import("@/lib/worker/worker-service");
    const service = trayWorkerService!;
    const crashedWorker = FakeWorker.instances[0];
    const crashedRequest = service.generateGrid(DEFAULT_TRAY_PARAMS);

    crashedWorker.emitError("worker crashed");
    await expect(crashedRequest).rejects.toThrow("worker crashed");

    const recoveryRequest = service.generateGrid(DEFAULT_TRAY_PARAMS);
    expect(FakeWorker.instances).toHaveLength(2);
    const recoveredWorker = FakeWorker.instances[1];
    crashedWorker.emitError("late stale error");
    expect(recoveredWorker.terminate).not.toHaveBeenCalled();
    const request = recoveredWorker.postMessage.mock.calls[0]?.[0] as {
      requestId: string;
    };
    recoveredWorker.emit({
      type: "GENERATION_SUCCESS",
      requestId: request.requestId,
      geometry: { id: "recovered" } as never,
      volumeInfo: 123,
    });

    await expect(recoveryRequest).resolves.toEqual({
      geometry: { id: "recovered" },
      volume: 123,
    });
  });

  it("显式终止同时拒绝正在处理和排队的任务，不重启线程", async () => {
    const { trayWorkerService } = await import("@/lib/worker/worker-service");
    const service = trayWorkerService!;
    const running = service.generateGrid(DEFAULT_TRAY_PARAMS);
    const queued = service.generateCustom(CUSTOM_LAYOUT_DEFAULTS);

    service.terminate();
    await expect(running).rejects.toThrow("后台建模 Worker 已终止");
    await expect(queued).rejects.toThrow("后台建模 Worker 已终止");
    expect(FakeWorker.instances).toHaveLength(1);
  });

  it("排队任务发送失败时，后续请求仍能出队", async () => {
    const { trayWorkerService } = await import("@/lib/worker/worker-service");
    const service = trayWorkerService!;
    const worker = FakeWorker.instances[0];
    const first = service.generateGrid(DEFAULT_TRAY_PARAMS);
    const failed = service.generateCustom(CUSTOM_LAYOUT_DEFAULTS);
    const last = service.generateStepped(STEPPED_LAYOUT_DEFAULTS);
    worker.postMessage.mockImplementationOnce(() => { throw new Error("发送失败"); });
    const reply = (i: number) => worker.emit({
      type: "GENERATION_SUCCESS", requestId: worker.postMessage.mock.calls[i][0].requestId,
      geometry: {} as never, volumeInfo: i + 1,
    });
    reply(0);
    await expect(failed).rejects.toThrow("发送失败");
    await expect(first).resolves.toMatchObject({ volume: 1 });
    reply(2);
    await expect(last).resolves.toMatchObject({ volume: 3 });
  });

  it("propagates synchronous postMessage failures", async () => {
    const { trayWorkerService } = await import("@/lib/worker/worker-service");
    const worker = FakeWorker.instances[0];
    worker.postMessage.mockImplementationOnce(() => {
      throw new Error("structured clone failed");
    });

    await expect(
      trayWorkerService!.generateGrid(DEFAULT_TRAY_PARAMS),
    ).rejects.toThrow("structured clone failed");
  });
});

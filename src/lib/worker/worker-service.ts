import type { Geom3 } from "@jscad/modeling/src/geometries/types";
import type { TrayParams } from "@/types/tray";
import type {
  BaseConverterParams,
  CustomLayoutParams,
  GroupOutlinePreview,
  SteppedLayoutParams,
} from "@/types/custom-tray";
import type { StorageSteppedParams } from "@/types/storage-stepped";
import type { WorkerRequest, WorkerResponse } from "./tray.worker";
import type { ModeParamSnapshot } from "../mode-param-snapshot";
import type { GridGeometry, STLExportResult } from "../model-ports";

let _nextId = 0;
function generateRequestId(): string {
  return `req_${++_nextId}_${Date.now()}`;
}

interface PendingRequest {
  request: WorkerRequest;
  signal?: AbortSignal;
  resolveResponse: (response: WorkerResponse) => void;
  reject: (reason: Error) => void;
}

function toWorkerError(reason: unknown, fallbackMessage: string): Error {
  if (reason instanceof Error) return reason;
  if (
    reason &&
    typeof reason === "object" &&
    "message" in reason &&
    typeof reason.message === "string" &&
    reason.message
  ) {
    return new Error(`${fallbackMessage}：${reason.message}`);
  }
  return new Error(fallbackMessage);
}

class TrayWorkerService {
  private worker: Worker | null = null;
  private workerUnavailableReason: Error | null = null;
  private explicitlyTerminated = false;
  private pendingRequests = new Map<string, PendingRequest>();

  constructor() {
    if (typeof window !== "undefined") {
      this.initWorker();
    }
  }

  private initWorker() {
    try {
      const worker = new Worker(new URL("./tray.worker.ts", import.meta.url), {
        type: "module",
      });
      worker.onmessage = this.handleMessage.bind(this);
      worker.onerror = (event) => {
        this.handleWorkerFailure(worker, event, "后台建模 Worker 运行失败");
      };
      worker.onmessageerror = (event) => {
        this.handleWorkerFailure(
          worker,
          event,
          "后台建模 Worker 响应无法读取",
        );
      };
      this.worker = worker;
      this.workerUnavailableReason = null;
    } catch (error) {
      this.worker = null;
      this.workerUnavailableReason = toWorkerError(
        error,
        "后台建模 Worker 初始化失败",
      );
    }
  }

  private handleWorkerFailure(
    failedWorker: Worker,
    reason: unknown,
    fallbackMessage: string,
  ) {
    if (this.worker !== failedWorker) return;
    const error = toWorkerError(reason, fallbackMessage);
    this.worker = null;
    this.workerUnavailableReason = error;
    failedWorker.terminate();
    // 只有队首已发给故障线程，后续请求仍在本地。
    const running = this.pendingRequests.entries().next();
    if (running.done) return;
    const [id, pending] = running.value;
    this.pendingRequests.delete(id);
    pending.reject(error);
    this.postNext();
  }

  private rejectAllPending(error: Error) {
    const pendingRequests = [...this.pendingRequests.values()];
    this.pendingRequests.clear();
    for (const pending of pendingRequests) {
      pending.reject(error);
    }
  }

  private handleMessage(event: MessageEvent<WorkerResponse>) {
    const data = event.data;
    const pending = this.pendingRequests.get(data.requestId);
    if (!pending) return;
    this.pendingRequests.delete(data.requestId);

    if (data.type === "ERROR") {
      pending.reject(new Error(data.message));
    } else {
      pending.resolveResponse(data);
    }
    this.postNext();
  }

  // 同步建模无法中途读消息。线程只接收队首，取消时仅需重启它，其他请求留在本地。
  private postNext() {
    if (!this.pendingRequests.size) return;
    if (!this.worker && !this.explicitlyTerminated) this.initWorker();
    if (!this.worker) {
      this.rejectAllPending(this.workerUnavailableReason ?? new Error("后台建模 Worker 当前不可用"));
      return;
    }
    for (const [id, pending] of this.pendingRequests) {
      try {
        this.worker.postMessage(pending.request);
        return;
      } catch (error) {
        this.pendingRequests.delete(id);
        pending.reject(toWorkerError(error, "后台建模 Worker 请求失败"));
      }
    }
  }

  private request<TResult>(
    createRequest: (requestId: string) => WorkerRequest,
    decodeResponse: (response: WorkerResponse) => TResult,
    signal?: AbortSignal,
  ): Promise<TResult> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    // 开发热更新不会替换已启动的 Worker；空闲时重建以加载最新算法，正式版继续复用。
    if (
      process.env.NODE_ENV === "development" &&
      this.worker &&
      this.pendingRequests.size === 0
    ) {
      this.worker.terminate();
      this.worker = null;
    }

    const requestId = generateRequestId();
    const abort = () => {
      if (!signal || !this.pendingRequests.has(requestId)) return;
      const running = this.pendingRequests.values().next().value?.signal === signal;
      // 同一收纳预览的零件共享信号，先整组出队，避免逐件重启线程。
      for (const [id, pending] of this.pendingRequests) {
        if (pending.signal !== signal) continue;
        this.pendingRequests.delete(id);
        pending.reject(signal.reason);
      }
      if (running) {
        this.worker?.terminate();
        this.worker = null;
        this.postNext();
      }
    };
    return new Promise<TResult>((resolve, reject) => {
      this.pendingRequests.set(requestId, {
        request: createRequest(requestId),
        signal,
        reject,
        resolveResponse: (response) => {
          try {
            resolve(decodeResponse(response));
          } catch (error) {
            reject(toWorkerError(error, "后台建模 Worker 请求失败"));
          }
        },
      });
      signal?.addEventListener("abort", abort, { once: true });
      if (this.pendingRequests.size === 1) this.postNext();
    }).finally(() => signal?.removeEventListener("abort", abort));
  }

  public prepareManualSplit(snapshot: ModeParamSnapshot<"grid"> | ModeParamSnapshot<"custom">) {
    return this.request(
      (requestId) => ({ type: "PREPARE_MANUAL_SPLIT", requestId, snapshot }),
      (response) => {
        if (response.type !== "MANUAL_SPLIT_SCENE_SUCCESS") throw new Error("无法读取拆件平面");
        return response.scene;
      },
    );
  }

  public planManualSplitRoute(input: Omit<Extract<WorkerRequest, { type: "PLAN_MANUAL_SPLIT_ROUTE" }>, "type" | "requestId">) {
    return this.request(
      (requestId) => ({ type: "PLAN_MANUAL_SPLIT_ROUTE", requestId, ...input }),
      (response) => {
        if (response.type !== "MANUAL_SPLIT_ROUTE_SUCCESS") throw new Error("无法读取分割线候选");
        return response.routes;
      },
    );
  }

  public generateManualSplitParts(snapshot: ModeParamSnapshot<"grid"> | ModeParamSnapshot<"custom">, forPrint = false) {
    return this.request(
      (requestId) => ({ type: "GENERATE_MANUAL_SPLIT_PARTS", requestId, snapshot, forPrint }),
      (response) => {
        if (response.type !== "MANUAL_SPLIT_PARTS_SUCCESS") throw new Error("无法读取拆件模型");
        return response.parts;
      },
    );
  }

  public async generateGrid(
    params: TrayParams,
    signal?: AbortSignal,
  ): Promise<{ geometry: GridGeometry; volume: number; bodyVolume?: number; lidVolume?: number }> {
    return this.request(
      (requestId) => ({ type: "GENERATE_GRID", requestId, params }),
      (data) => {
        if (data.type === "LAYER_MESH_SUCCESS") return { geometry: data.geometry, volume: data.volumeInfo };
        if (data.type !== "GENERATION_SUCCESS") {
          throw new Error(`Unexpected worker response: ${data.type}`);
        }
        return {
          geometry: data.geometry,
          volume: data.volumeInfo,
          bodyVolume: data.bodyVolume,
          lidVolume: data.lidVolume,
        };
      },
      signal,
    );
  }

  public async generateCustom(
    params: CustomLayoutParams,
    signal?: AbortSignal,
  ): Promise<{ geometry: Geom3; volume: number; bodyVolume?: number; lidVolume?: number }> {
    return this.request(
      (requestId) => ({ type: "GENERATE_CUSTOM", requestId, params }),
      (data) => {
        if (data.type !== "GENERATION_SUCCESS") {
          throw new Error(`Unexpected worker response: ${data.type}`);
        }
        return {
          geometry: data.geometry,
          volume: data.volumeInfo,
          bodyVolume: data.bodyVolume,
          lidVolume: data.lidVolume,
        };
      },
      signal,
    );
  }

  public async generateGridBoxParts(
    params: TrayParams,
  ): Promise<{ body: Geom3; lid: Geom3; bodyVolume: number; lidVolume: number }> {
    return this.request(
      (requestId) => ({ type: "GENERATE_GRID_BOX_PARTS", requestId, params }),
      (data) => {
        if (data.type !== "BOX_PARTS_SUCCESS") {
          throw new Error(`Unexpected worker response: ${data.type}`);
        }
        return {
          body: data.body,
          lid: data.lid,
          bodyVolume: data.bodyVolume,
          lidVolume: data.lidVolume,
        };
      },
    );
  }

  public async generateCustomBoxParts(
    params: CustomLayoutParams,
  ): Promise<{ body: Geom3; lid: Geom3; bodyVolume: number; lidVolume: number }> {
    return this.request(
      (requestId) => ({ type: "GENERATE_CUSTOM_BOX_PARTS", requestId, params }),
      (data) => {
        if (data.type !== "BOX_PARTS_SUCCESS") {
          throw new Error(`Unexpected worker response: ${data.type}`);
        }
        return {
          body: data.body,
          lid: data.lid,
          bodyVolume: data.bodyVolume,
          lidVolume: data.lidVolume,
        };
      },
    );
  }

  public async generateBaseConverter(
    params: BaseConverterParams,
    signal?: AbortSignal,
  ): Promise<{ geometry: Geom3; volume: number }> {
    return this.request(
      (requestId) => ({
        type: "GENERATE_BASE_CONVERTER",
        requestId,
        params,
      }),
      (data) => {
        if (data.type !== "GENERATION_SUCCESS") {
          throw new Error(`Unexpected worker response: ${data.type}`);
        }
        return { geometry: data.geometry, volume: data.volumeInfo };
      },
      signal,
    );
  }

  public optimizeStepped(params: SteppedLayoutParams, variantIndex: number) {
    return this.request(
      (requestId) => ({ type: "OPTIMIZE_STEPPED", requestId, params, variantIndex }),
      (data) => {
        if (data.type !== "STEPPED_OPTIMIZATION_SUCCESS") {
          throw new Error(`排布请求收到意外响应：${data.type}`);
        }
        return data.proposals;
      },
    );
  }

  public async generateStepped(
    params: SteppedLayoutParams,
    signal?: AbortSignal,
  ): Promise<{ geometry: Geom3; volume: number }> {
    return this.request(
      (requestId) => ({ type: "GENERATE_STEPPED", requestId, params }),
      (data) => {
        if (data.type !== "GENERATION_SUCCESS") {
          throw new Error(`Unexpected worker response: ${data.type}`);
        }
        return { geometry: data.geometry, volume: data.volumeInfo };
      },
      signal,
    );
  }

  public async generateSteppedSplitParts(
    params: SteppedLayoutParams,
  ): Promise<{ parts: {
    index: number;
    filenameLabel: string;
    label: string;
    fromHeight: number;
    toHeight: number;
    geometry: Geom3;
  }[] }> {
    return this.request(
      (requestId) => ({
        type: "GENERATE_STEPPED_SPLIT_PARTS",
        requestId,
        params,
      }),
      (data) => {
        if (data.type !== "STEPPED_SPLIT_PARTS_SUCCESS") {
          throw new Error(`Unexpected worker response: ${data.type}`);
        }
        return { parts: data.parts };
      },
    );
  }

  public async generateSteppedOutlinePreview(
    params: SteppedLayoutParams,
  ): Promise<{ outlinePreview: GroupOutlinePreview[] | null; durationMs: number }> {
    return this.request(
      (requestId) => ({
        type: "GENERATE_STEPPED_OUTLINE_PREVIEW",
        requestId,
        params,
      }),
      (data) => {
        if (data.type !== "STEPPED_OUTLINE_PREVIEW_SUCCESS") {
          throw new Error(`Unexpected worker response: ${data.type}`);
        }
        return {
          outlinePreview: data.outlinePreview,
          durationMs: data.durationMs,
        };
      },
    );
  }

  public async generateStorageSteppedPart(
    params: StorageSteppedParams,
    partId: string,
    signal?: AbortSignal,
  ): Promise<{ partId: string; geometry: Geom3; volume: number; assemblyOffset: [number, number, number] }> {
    return this.request(
      (requestId) => ({
        type: "GENERATE_STORAGE_STEPPED_PART",
        requestId,
        params,
        partId,
      }),
      (data) => {
        if (data.type !== "STORAGE_STEPPED_PART_SUCCESS") {
          throw new Error(`Unexpected worker response: ${data.type}`);
        }
        return {
          partId: data.partId,
          geometry: data.geometry,
          volume: data.volume,
          assemblyOffset: data.assemblyOffset,
        };
      },
      signal,
    );
  }

  public async exportSTL(
    geometry: Geom3,
    filename: string,
    verifyClosed = false,
  ): Promise<STLExportResult> {
    return this.request(
      (requestId) => ({
        type: "EXPORT_STL",
        requestId,
        geometry,
        filename,
        ...(verifyClosed ? { verifyClosed } : {}),
      }),
      (data) => {
        if (data.type !== "EXPORT_SUCCESS") {
          throw new Error(`Unexpected worker response: ${data.type}`);
        }
        return { blob: data.blob, filename: data.filename, meshWarning: data.meshWarning };
      },
    );
  }

  public terminate() {
    const worker = this.worker;
    this.worker = null;
    this.explicitlyTerminated = true;
    worker?.terminate();
    const error = new Error("后台建模 Worker 已终止");
    this.workerUnavailableReason = error;
    this.rejectAllPending(error);
  }
}

// 单例模式，整个应用复用一个 Worker 以防内存泄漏
export const trayWorkerService =
  typeof window !== "undefined" ? new TrayWorkerService() : null;

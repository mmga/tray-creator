import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePreviewLifecycle } from "@/hooks/usePreviewLifecycle";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

const { toastMock } = vi.hoisted(() => ({ toastMock: vi.fn() }));

vi.mock("@/hooks/useToast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

describe("usePreviewLifecycle", () => {
  beforeEach(() => {
    toastMock.mockReset();
  });

  it("当前 Snapshot 指纹变化时重新生成几何后再导出", async () => {
    let params = { rows: 1 };
    const firstGeometry = { id: "first" } as never;
    const secondGeometry = { id: "second" } as never;
    const generatePreview = vi
      .fn()
      .mockResolvedValueOnce({
        geometry: firstGeometry,
        threeGeometry: { dispose: vi.fn() },
        volume: 1,
      })
      .mockResolvedValueOnce({
        geometry: secondGeometry,
        threeGeometry: { dispose: vi.fn() },
        volume: 2,
      });
    const exportModel = vi.fn().mockResolvedValue("请检查网格闭合");
    const validateSnapshot = vi.fn(() => null);
    const fingerprintSnapshot = vi.fn((snapshot) => JSON.stringify(snapshot));

    const { result } = renderHook(() =>
      usePreviewLifecycle({
        getParams: () => params,
        captureSnapshot: (current) => structuredClone(current),
        captureExportContext: () => undefined,
        fingerprintSnapshot,
        validateSnapshot,
        generatePreview,
        exportModel,
      }),
    );

    await act(async () => {
      await result.current.handleGenerate();
    });

    params = { rows: 2 };
    await act(async () => {
      await result.current.handleExportSTL();
    });

    expect(validateSnapshot).toHaveBeenCalledTimes(2);
    expect(fingerprintSnapshot).toHaveBeenCalledTimes(2);
    expect(generatePreview).toHaveBeenCalledTimes(2);
    expect(generatePreview).toHaveBeenLastCalledWith({ rows: 2 }, expect.objectContaining({ aborted: false }));
    expect(toastMock).toHaveBeenCalledWith("info", "请检查网格闭合");
    expect(exportModel).toHaveBeenCalledWith(
      { rows: 2 },
      secondGeometry,
      undefined,
    );
  });

  it("导出复用同指纹的在途预览，后续编辑不改变要导出的快照", async () => {
    const params = { rows: 1, name: "锻造时" };
    const deferred = createDeferred<{
      geometry: never;
      threeGeometry: { dispose: () => void };
      volume: number;
    }>();
    const generatePreview = vi.fn().mockReturnValue(deferred.promise);
    const exportModel = vi.fn();
    const { result } = renderHook(() => usePreviewLifecycle({
      getParams: () => params,
      captureSnapshot: (current) => structuredClone(current),
      captureExportContext: (snapshot) => snapshot.name,
      fingerprintSnapshot: (snapshot) => String(snapshot.rows),
      generatePreview,
      exportModel,
    }));

    let done: Promise<unknown>;
    act(() => {
      const preview = result.current.handleGenerate();
      params.name = "导出时";
      done = Promise.all([preview, result.current.handleExportSTL()]);
      params.rows = 2;
      result.current.invalidatePreview();
    });
    const geometry = {} as never;
    const threeGeometry = { dispose: vi.fn() };
    deferred.resolve({ geometry, threeGeometry, volume: 1 });
    await act(async () => { await done; });

    expect(generatePreview).toHaveBeenCalledTimes(1);
    expect(generatePreview.mock.calls[0][1]).toMatchObject({ aborted: false });
    expect(exportModel).toHaveBeenCalledWith({ rows: 1, name: "导出时" }, geometry, "导出时");
    expect(threeGeometry.dispose).toHaveBeenCalledTimes(1);
    expect(result.current.threeGeometry).toBeNull();
    expect(result.current.isPreviewStale).toBe(true);
  });

  it("主动取消时终止共享建模，释放迟到结果且不触发导出，随后可重试", async () => {
    const late = { geometry: {} as never, threeGeometry: { dispose: vi.fn() }, volume: 1 };
    const pending = createDeferred<typeof late>();
    const generatePreview = vi.fn().mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ ...late, threeGeometry: { dispose: vi.fn() }, volume: 2 });
    const exportModel = vi.fn();
    const { result } = renderHook(() => usePreviewLifecycle({
      getParams: () => 1, captureSnapshot: value => value, captureExportContext: () => null,
      fingerprintSnapshot: String, generatePreview, exportModel,
    }));
    let shared!: Promise<void[]>;
    act(() => {
      shared = Promise.all([result.current.handleGenerate(), result.current.handleExportSTL()]);
    });
    act(() => result.current.cancelGeneration());
    expect(generatePreview).toHaveBeenCalledTimes(1);
    expect(generatePreview.mock.calls[0][1].aborted).toBe(true);
    expect(result.current.isGenerating).toBe(false);
    await act(async () => {
      pending.resolve(late);
      await shared;
    });
    expect(late.threeGeometry.dispose).toHaveBeenCalledOnce();
    expect(exportModel).not.toHaveBeenCalled();
    expect(toastMock).not.toHaveBeenCalledWith("error", expect.anything());
    await act(() => result.current.handleExportSTL());
    expect(exportModel).toHaveBeenCalledOnce();
    expect(result.current.volume).toBe(2);
  });

  it("预览失败时共享请求的导出只报错一次并可重试", async () => {
    const generatePreview = vi.fn()
      .mockRejectedValueOnce(new Error("模型生成出错"))
      .mockResolvedValueOnce({ geometry: {}, threeGeometry: { dispose: vi.fn() }, volume: 1 });
    const exportModel = vi.fn();
    const { result } = renderHook(() => usePreviewLifecycle({
      getParams: () => 1,
      captureSnapshot: (current) => current,
      captureExportContext: () => undefined,
      fingerprintSnapshot: String,
      generatePreview,
      exportModel,
    }));
    await act(async () => {
      const preview = result.current.handleGenerate();
      const exporting = result.current.handleExportSTL();
      result.current.invalidatePreview();
      await Promise.all([preview, exporting]);
    });
    expect(exportModel).not.toHaveBeenCalled();
    expect(toastMock).toHaveBeenCalledExactlyOnceWith("error", "模型生成失败：模型生成出错");
    await act(async () => { await result.current.handleExportSTL(); });
    expect(generatePreview).toHaveBeenCalledTimes(2);
    expect(exportModel).toHaveBeenCalledTimes(1);
  });

  it("导出开始时原子捕获上下文，并在 Snapshot 失效后继续导出旧几何", async () => {
    let params = { rows: 1 };
    const deferred = createDeferred<{
      geometry: never;
      threeGeometry: { dispose: () => void };
      volume: number;
    }>();
    const geometry = { id: "exported" } as never;
    const threeGeometry = { dispose: vi.fn() };
    const exportModel = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() =>
      usePreviewLifecycle({
        getParams: () => params,
        captureSnapshot: (current: { rows: number }) =>
          structuredClone(current),
        captureExportContext: (snapshot) => ({
          rowsAtExportStart: snapshot.rows,
        }),
        fingerprintSnapshot: JSON.stringify,
        generatePreview: vi.fn().mockReturnValue(deferred.promise),
        exportModel,
      }),
    );
    let exportPromise: Promise<void> | undefined;

    act(() => {
      exportPromise = result.current.handleExportSTL();
    });
    params = { rows: 2 };
    act(() => {
      result.current.invalidatePreview();
    });
    deferred.resolve({ geometry, threeGeometry, volume: 1 });
    await act(async () => {
      await exportPromise;
    });

    expect(exportModel).toHaveBeenCalledWith(
      { rows: 1 },
      geometry,
      { rowsAtExportStart: 1 },
    );
    expect(threeGeometry.dispose).toHaveBeenCalledTimes(1);
    expect(result.current.threeGeometry).toBeNull();
    expect(result.current.isPreviewStale).toBe(true);
  });

  it("Snapshot 校验失败时同时阻断生成和导出", async () => {
    const generatePreview = vi.fn();
    const exportModel = vi.fn();
    const { result } = renderHook(() =>
      usePreviewLifecycle({
        getParams: () => ({ rows: 1 }),
        captureSnapshot: (current) => current,
        captureExportContext: () => undefined,
        fingerprintSnapshot: JSON.stringify,
        generatePreview,
        exportModel,
        validateSnapshot: () => "底板孔位不适配",
      }),
    );

    await act(async () => {
      await result.current.handleGenerate();
      await result.current.handleExportSTL();
    });

    expect(generatePreview).not.toHaveBeenCalled();
    expect(exportModel).not.toHaveBeenCalled();
    expect(toastMock).toHaveBeenCalledWith("error", "底板孔位不适配");
  });

  it.each(["同参数手动重试", "新参数导出"])("旧请求结束不影响%s", async (action) => {
    let rows = 1;
    const exportModel = vi.fn();
    const first = createDeferred<{
      geometry: never;
      threeGeometry: { dispose: () => void };
      volume: number;
    }>();
    const second = createDeferred<{
      geometry: never;
      threeGeometry: { dispose: () => void };
      volume: number;
    }>();
    const firstGeometry = { dispose: vi.fn() };
    const secondGeometry = { dispose: vi.fn() };
    const generatePreview = vi.fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { result } = renderHook(() =>
      usePreviewLifecycle({
        getParams: () => ({ rows }),
        captureSnapshot: (current) => current,
        captureExportContext: () => undefined,
        fingerprintSnapshot: JSON.stringify,
        generatePreview,
        exportModel,
      }),
    );

    act(() => { void result.current.handleGenerate(); });
    act(() => {
      if (action === "新参数导出") {
        rows = 2;
        void result.current.handleExportSTL();
      } else {
        void result.current.handleGenerate();
      }
    });
    expect(generatePreview.mock.calls[0][1]).toMatchObject({ aborted: true });
    expect(generatePreview.mock.calls[1][1]).toMatchObject({ aborted: false });
    first.resolve({ geometry: {} as never, threeGeometry: firstGeometry, volume: 1 });
    await act(async () => { await Promise.resolve(); });
    expect(result.current.isGenerating).toBe(true);

    const geometry = { id: 2 } as never;
    second.resolve({ geometry, threeGeometry: secondGeometry, volume: 2 });
    await act(async () => { await Promise.resolve(); });
    expect(result.current.isGenerating).toBe(false);
    if (action === "新参数导出") {
      expect(exportModel).toHaveBeenCalledExactlyOnceWith({ rows: 2 }, geometry, undefined);
    }
    expect(firstGeometry.dispose).toHaveBeenCalledTimes(1);
  });

  it("卸载时释放当前预览几何体", async () => {
    const threeGeometry = { dispose: vi.fn() };
    const { result, unmount } = renderHook(() =>
      usePreviewLifecycle({
        getParams: () => ({ rows: 1 }),
        captureSnapshot: (current) => current,
        captureExportContext: () => undefined,
        fingerprintSnapshot: JSON.stringify,
        generatePreview: vi.fn().mockResolvedValue({
          geometry: {} as never,
          threeGeometry,
          volume: 1,
        }),
        exportModel: vi.fn(),
      }),
    );

    await act(async () => {
      await result.current.handleGenerate();
    });
    unmount();

    expect(threeGeometry.dispose).toHaveBeenCalledTimes(1);
  });

  it("卸载后释放迟到请求的几何体而不接纳结果", async () => {
    const deferred = createDeferred<{
      geometry: never;
      threeGeometry: { dispose: () => void };
      volume: number;
    }>();
    const threeGeometry = { dispose: vi.fn() };
    const { result, unmount } = renderHook(() =>
      usePreviewLifecycle({
        getParams: () => ({ rows: 1 }),
        captureSnapshot: (current) => current,
        captureExportContext: () => undefined,
        fingerprintSnapshot: JSON.stringify,
        generatePreview: vi.fn().mockReturnValue(deferred.promise),
        exportModel: vi.fn(),
      }),
    );

    act(() => {
      void result.current.handleGenerate();
    });
    unmount();
    deferred.resolve({
      geometry: {} as never,
      threeGeometry,
      volume: 1,
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(threeGeometry.dispose).toHaveBeenCalledTimes(1);
  });

  it("keeps box volume breakdowns and clears them on invalidate", async () => {
    const geometry = { id: "box" } as never;
    const threeGeometry = { dispose: vi.fn() };
    const generatePreview = vi.fn().mockResolvedValue({
      geometry,
      threeGeometry,
      volume: 120,
      bodyVolume: 100,
      lidVolume: 20,
    });
    const { result } = renderHook(() =>
      usePreviewLifecycle({
        getParams: () => ({ rows: 1 }),
        captureSnapshot: (current: { rows: number }) =>
          structuredClone(current),
        captureExportContext: () => undefined,
        fingerprintSnapshot: JSON.stringify,
        generatePreview,
        exportModel: vi.fn(),
      }),
    );

    await act(async () => {
      await result.current.handleGenerate();
    });

    expect(result.current.volume).toBe(120);
    expect(result.current.bodyVolume).toBe(100);
    expect(result.current.lidVolume).toBe(20);

    act(() => {
      result.current.invalidatePreview();
    });

    expect(result.current.volume).toBe(0);
    expect(result.current.bodyVolume).toBeUndefined();
    expect(result.current.lidVolume).toBeUndefined();
  });
});

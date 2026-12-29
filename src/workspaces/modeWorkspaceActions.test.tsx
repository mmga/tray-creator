import type { ReactNode } from "react";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useStlExport } from "@/workspaces/draft-action-area";
import { DEFAULT_TRAY_PARAMS } from "@/lib/grid-config";
import { CUSTOM_LAYOUT_DEFAULTS } from "@/lib/custom-config";
import { STEPPED_LAYOUT_DEFAULTS } from "@/lib/stepped-config";
import {
  BASE_CONVERTER_DEFAULTS,
  SOURCE_BASE_STANDARDS,
  TARGET_BASE_STANDARDS,
  createConversionGeometrySnapshot,
} from "@/lib/base-converter-config";

const {
  clearDraftBindingMock,
  commitLoadedDraftBindingMock,
  requestResetMock,
  requestDraftLoadMock,
  useAutoPreviewMock,
  useWorkspaceDraftSupportMock,
} = vi.hoisted(() => {
  const clearDraftBinding = vi.fn();
  const commitLoadedDraftBinding = vi.fn();
  return {
    clearDraftBindingMock: clearDraftBinding,
    commitLoadedDraftBindingMock: commitLoadedDraftBinding,
    requestResetMock: vi.fn(),
    requestDraftLoadMock: vi.fn(),
    useAutoPreviewMock: vi.fn(),
    useWorkspaceDraftSupportMock: vi.fn(() => ({
      draftActions: {
        currentDraftId: null,
        hasUnsavedChanges: false,
        onSaveDraft: vi.fn(),
        onOpenDraftDialog: vi.fn(),
      },
      overlays: null,
      clearDraftBinding,
      commitLoadedDraftBinding,
    })),
  };
});

vi.mock("next/dynamic", () => ({
  default: () =>
    function DynamicPanel({ actions }: { actions: ReactNode }) {
      return <div data-testid="dynamic-panel">{actions}</div>;
    },
}));

vi.mock("@/workspaces/shared", () => ({
  useWorkspaceDraftSupport: useWorkspaceDraftSupportMock,
}));

vi.mock("@/hooks/useAutoPreview", () => ({
  useAutoPreview: useAutoPreviewMock,
}));

vi.mock("@/lib/param-download", () => ({
  downloadParamFile: vi.fn(),
}));

vi.mock("@/components/PanelActionSection", () => ({
  PanelActionSection({ adapter }: { adapter: import("@/workspaces/draft-action-area").DraftActionAreaAdapter }) {
    return (
      <div
        data-testid={`actions-${adapter.kind}`}
        data-generate-state={adapter.state.generate.state}
        data-export-state={adapter.state.exportWhole.state}
        data-stale={String(adapter.state.stale)}
        data-can-split={adapter.kind === "stepped" ? String(adapter.state.exportSplit.state === "available") : undefined}
      >
        {adapter.kind === "automatic" ? (
          <button type="button" onClick={() => void adapter.perform({ type: "set-auto-preview", enabled: !adapter.state.preview.enabled })}>
            自动预览
          </button>
        ) : null}
        <button type="button" onClick={() => void adapter.perform({ type: "generate" })}>锻造</button>
        <button type="button" onClick={() => void adapter.perform({ type: "export-whole" })}>完整导出</button>
        {adapter.kind === "stepped" ? (
          <button type="button" onClick={() => void adapter.perform({ type: "export-split" })}>分件导出</button>
        ) : null}
        <button type="button" onClick={() => void adapter.perform({ type: "reset" })}>重置</button>
        <button type="button" onClick={() => void adapter.perform({ type: "import-params", file: new File(["{}"], "params.json") })}>导入</button>
      </div>
    );
  },
}));

import { useGridWorkspace } from "@/workspaces/grid/useGridWorkspace";
import { useCustomWorkspace } from "@/workspaces/custom/useCustomWorkspace";
import { useSteppedWorkspace } from "@/workspaces/stepped/useSteppedWorkspace";
import { useBaseConverterWorkspace } from "@/workspaces/base-converter/useBaseConverterWorkspace";

function renderWorkspacePanel(panel: ReactNode) {
  return render(<>{panel}</>);
}

describe("Mode Workspace Draft Action Area", () => {
  beforeEach(() => {
    clearDraftBindingMock.mockReset();
    useAutoPreviewMock.mockReset();
    useWorkspaceDraftSupportMock.mockClear();
    commitLoadedDraftBindingMock.mockReset();
    requestResetMock.mockReset();
    requestDraftLoadMock.mockReset();
  });

  it("按设计版本和托盘去重，旧请求结束不解锁新版，失败可重试", async () => {
    const old = Promise.withResolvers<void>();
    const next = Promise.withResolvers<void>();
    const run = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
    const { result, rerender } = renderHook(({ revision, id }) => useStlExport(revision, run, id), {
      initialProps: { revision: 1, id: "tray-1" },
    });
    act(() => { void result.current.run(); });
    rerender({ revision: 1, id: "tray-2" });
    expect(result.current.availability(null).state).toBe("available");
    rerender({ revision: 1, id: "tray-1" });
    expect(result.current.availability(null).state).toBe("busy");
    rerender({ revision: 2, id: "tray-1" });
    let exporting!: Promise<void>;
    act(() => { exporting = result.current.run(); });
    await act(async () => old.resolve());
    expect(result.current.availability(null).state).toBe("busy");
    await act(async () => {
      next.reject(new Error("下载失败"));
      await expect(exporting).rejects.toThrow("下载失败");
    });
    expect(result.current.availability(null).state).toBe("available");
    await act(() => result.current.run());
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("grid 仅在活动面板挂载后启用自动预览，并路由重置与导入", async () => {
    const onRequestParamImport = vi.fn(async () => ({ status: "success" as const }));
    const model = {
      params: DEFAULT_TRAY_PARAMS,
      replaceParams: vi.fn(),
      resetParams: vi.fn(),
      updateParam: vi.fn(),
      handleGenerate: vi.fn(),
      handleExportSTL: vi.fn(),
      isGenerating: false,
      isPreviewStale: true,
      volume: 0,
    };
    const { result } = renderHook(() => useGridWorkspace({
      model: model as never,
      onRequestParamImport,
      onRequestReset: requestResetMock,
      onRequestDraftLoad: requestDraftLoadMock,
    }));

    expect(useAutoPreviewMock).not.toHaveBeenCalled();
    renderWorkspacePanel(result.current.panel);
    expect(screen.getByTestId("actions-automatic")).toHaveAttribute(
      "data-stale",
      "true",
    );
    expect(useAutoPreviewMock).toHaveBeenLastCalledWith(
      DEFAULT_TRAY_PARAMS,
      expect.objectContaining({ enabled: false, isBlocked: false }),
    );

    fireEvent.click(screen.getByRole("button", { name: "自动预览" }));
    fireEvent.click(screen.getByRole("button", { name: "锻造" }));
    fireEvent.click(screen.getByRole("button", { name: "重置" }));
    fireEvent.click(screen.getByRole("button", { name: "导入" }));

    expect(useAutoPreviewMock).toHaveBeenLastCalledWith(
      DEFAULT_TRAY_PARAMS,
      expect.objectContaining({ enabled: true }),
    );
    expect(model.handleGenerate).toHaveBeenCalledTimes(1);
    expect(requestResetMock).toHaveBeenCalledTimes(1);
    expect(model.resetParams).not.toHaveBeenCalled();
    await waitFor(() => expect(onRequestParamImport).toHaveBeenCalledTimes(1));
    expect(clearDraftBindingMock).not.toHaveBeenCalled();
    act(() => result.current.replacementTarget.commitReset());
    expect(model.resetParams).toHaveBeenCalledTimes(1);
    expect(clearDraftBindingMock).toHaveBeenCalledTimes(1);
    expect(model.replaceParams).not.toHaveBeenCalled();
    act(() => result.current.replacementTarget.commitImport({
      ...DEFAULT_TRAY_PARAMS,
      rows: 3,
    }));
    expect(clearDraftBindingMock).toHaveBeenCalledTimes(2);
    expect(model.replaceParams).toHaveBeenCalledWith(
      expect.objectContaining({ rows: 3 }),
    );
  });

  it("grid 适配违规会阻断自动预览、锻造和完整导出", () => {
    const model = {
      params: DEFAULT_TRAY_PARAMS,
      replaceParams: vi.fn(),
      resetParams: vi.fn(),
      updateParam: vi.fn(),
      handleGenerate: vi.fn(),
      handleExportSTL: vi.fn(),
      isGenerating: false,
      isPreviewStale: true,
      volume: 0,
      baseHoleFitViolations: [],
      baseHoleFitBlockingReason: "底板孔位不适配",
    };
    const { result } = renderHook(() => useGridWorkspace({
      model: model as never,
      onRequestParamImport: vi.fn(async () => ({ status: "success" as const })),
      onRequestReset: requestResetMock,
      onRequestDraftLoad: requestDraftLoadMock,
    }));

    renderWorkspacePanel(result.current.panel);

    expect(useAutoPreviewMock).toHaveBeenCalledWith(
      DEFAULT_TRAY_PARAMS,
      expect.objectContaining({ isBlocked: true }),
    );
    expect(screen.getByTestId("actions-automatic")).toHaveAttribute(
      "data-generate-state",
      "blocked",
    );
    expect(screen.getByTestId("actions-automatic")).toHaveAttribute(
      "data-export-state",
      "blocked",
    );
  });

  it.each([
    { label: "首次进入", geometry: null, stale: false, enabled: true },
    { label: "已有当前模型", geometry: {}, stale: false, enabled: false },
    { label: "已有旧模型", geometry: {}, stale: true, enabled: true },
  ])("底盘自动预览按模型状态调度，$label", ({ geometry, stale, enabled }) => {
    const model = {
      params: BASE_CONVERTER_DEFAULTS,
      viewParams: BASE_CONVERTER_DEFAULTS,
      isGenerating: false,
      isPreviewStale: stale,
      threeGeometry: geometry,
      handleGenerate: vi.fn(),
    };
    const { result } = renderHook(() => useBaseConverterWorkspace({
      model: model as never,
      onRequestParamImport: vi.fn(),
      onRequestReset: requestResetMock,
      onRequestDraftLoad: requestDraftLoadMock,
    }));
    renderWorkspacePanel(result.current.panel);
    expect(useAutoPreviewMock).toHaveBeenLastCalledWith(
      model.params,
      expect.objectContaining({ enabled, isBlocked: false }),
    );
    fireEvent.click(screen.getByRole("button", { name: "锻造" }));
    expect(model.handleGenerate).toHaveBeenCalledTimes(1);
  });

  it("转换底盘默认启用 300ms 自动预览，并在几何不兼容时阻断生成与导出", () => {
    const source = SOURCE_BASE_STANDARDS.find(
      (entry) => entry.id === "source-50x100",
    )!;
    const target = TARGET_BASE_STANDARDS.find(
      (entry) => entry.id === "target-circle-50",
    )!;
    const params = {
      ...BASE_CONVERTER_DEFAULTS,
      sourceStandardId: source.id,
      targetStandardId: target.id,
      geometrySnapshot: createConversionGeometrySnapshot(source, target),
    };
    const model = {
      params,
      viewParams: params,
      replaceParams: vi.fn(),
      resetParams: vi.fn(),
      updateParam: vi.fn(),
      updateParams: vi.fn(),
      beginContinuousEdit: vi.fn(),
      previewParam: vi.fn(),
      commitContinuousEdit: vi.fn(),
      cancelContinuousEdit: vi.fn(),
      undo: vi.fn(),
      canUndo: false,
      handleGenerate: vi.fn(),
      handleExportSTL: vi.fn(),
      isGenerating: false,
      isPreviewStale: true,
      volume: 0,
    };
    const { result } = renderHook(() => useBaseConverterWorkspace({
      model: model as never,
      onRequestParamImport: vi.fn(async () => ({ status: "success" as const })),
      onRequestReset: requestResetMock,
      onRequestDraftLoad: requestDraftLoadMock,
    }));

    renderWorkspacePanel(result.current.panel);

    expect(useAutoPreviewMock).toHaveBeenCalledWith(
      params,
      expect.objectContaining({
        enabled: true,
        isBlocked: true,
        delayMs: 300,
      }),
    );
    expect(screen.getByTestId("actions-automatic")).toHaveAttribute(
      "data-generate-state",
      "blocked",
    );
    expect(screen.getByTestId("actions-automatic")).toHaveAttribute(
      "data-export-state",
      "blocked",
    );
  });

  it.each([
    { name: "简版贯穿孔", patch: {
      generationKind: "push-fit" as const,
      pushFitHexHole: { acrossFlats: 3, offsetX: 30, offsetY: 0 },
    } },
    { name: "转换底盘桩孔", patch: {
      floorThickness: 3,
      magnetPostHolesEnabled: true,
      magnetPostHoles: {
        schemaVersion: 1 as const, overridesByTargetId: {},
        defaultPattern: { diameter: 5, depth: 1.5, holes: [{ id: "p", offsetX: 6.647, offsetY: 6.647 }] },
      },
    } },
  ])("$name 不适配时阻断 3D 与 STL，但保留自动预览编辑上下文", ({ patch }) => {
    const params = { ...BASE_CONVERTER_DEFAULTS, ...patch };
    const model = {
      params,
      viewParams: params,
      replaceParams: vi.fn(),
      resetParams: vi.fn(),
      updateParam: vi.fn(),
      updateParams: vi.fn(),
      beginContinuousEdit: vi.fn(),
      previewParam: vi.fn(),
      previewParams: vi.fn(),
      commitContinuousEdit: vi.fn(),
      cancelContinuousEdit: vi.fn(),
      undo: vi.fn(),
      canUndo: false,
      handleGenerate: vi.fn(),
      handleExportSTL: vi.fn(),
      isGenerating: false,
      isPreviewStale: true,
      volume: 0,
    };
    const { result } = renderHook(() => useBaseConverterWorkspace({
      model: model as never,
      onRequestParamImport: vi.fn(async () => ({ status: "success" as const })),
      onRequestReset: requestResetMock,
      onRequestDraftLoad: requestDraftLoadMock,
    }));

    renderWorkspacePanel(result.current.panel);

    expect(useAutoPreviewMock).toHaveBeenCalledWith(
      params,
      expect.objectContaining({ isBlocked: true }),
    );
    expect(screen.getByTestId("actions-automatic")).toHaveAttribute(
      "data-generate-state",
      "blocked",
    );
    expect(screen.getByTestId("actions-automatic")).toHaveAttribute(
      "data-export-state",
      "blocked",
    );
  });

  it("custom 的自动预览状态随 Draft Action Area 挂载，并路由外部参数提交", async () => {
    const onRequestParamImport = vi.fn(async () => ({ status: "success" as const }));
    const persistedParams = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      trayWidth: 180,
    };
    const model = {
      params: CUSTOM_LAYOUT_DEFAULTS,
      persistedParams,
      setParams: vi.fn(),
      updateParam: vi.fn(),
      effectiveDimensions: { width: 120, depth: 140 },
      handleGenerate: vi.fn(),
      handleExportSTL: vi.fn(),
      isGenerating: false,
      isPreviewStale: true,
      volume: 0,
    };
    const { result } = renderHook(() => useCustomWorkspace({
      model: model as never,
      interactionState: { selectedSlotIds: [] } as never,
      onRequestParamImport,
      onRequestReset: requestResetMock,
      onRequestDraftLoad: requestDraftLoadMock,
    }));

    expect(useAutoPreviewMock).not.toHaveBeenCalled();
    renderWorkspacePanel(result.current.panel);
    expect(screen.getByTestId("actions-automatic")).toHaveAttribute(
      "data-stale",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "自动预览" }));
    fireEvent.click(screen.getByRole("button", { name: "重置" }));
    fireEvent.click(screen.getByRole("button", { name: "导入" }));

    expect(useAutoPreviewMock).toHaveBeenLastCalledWith(
      persistedParams,
      expect.objectContaining({ enabled: true }),
    );
    expect(useWorkspaceDraftSupportMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ params: persistedParams }),
    );
    await waitFor(() => expect(onRequestParamImport).toHaveBeenCalledTimes(1));
    expect(requestResetMock).toHaveBeenCalledTimes(1);
    expect(clearDraftBindingMock).not.toHaveBeenCalled();
    act(() => result.current.replacementTarget.commitReset());
    expect(model.setParams).toHaveBeenNthCalledWith(1, CUSTOM_LAYOUT_DEFAULTS);
    act(() => result.current.replacementTarget.commitImport({
      ...CUSTOM_LAYOUT_DEFAULTS,
      trayWidth: 180,
    }));
    expect(clearDraftBindingMock).toHaveBeenCalledTimes(2);
    expect(model.setParams).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ trayWidth: 180 }),
    );
  });

  it("stepped 在重置和导入后清除 Mode Interaction State", async () => {
    const onRequestParamImport = vi.fn(async () => ({ status: "success" as const }));
    const resetInteractionState = vi.fn();
    const model = {
      params: STEPPED_LAYOUT_DEFAULTS,
      setParams: vi.fn(),
      effectiveDimensions: { width: 120, depth: 140 },
      handleGenerate: vi.fn(),
      handleExportSTL: vi.fn(),
      isGenerating: false,
      isPreviewStale: true,
    };
    const interactionState = {
      selectedSlotIds: [],
      previewGroupId: null,
      activeSteppedGroupId: null,
      setPreviewGroupId: vi.fn(),
      setActiveSteppedGroupId: vi.fn(),
      resetInteractionState,
    };
    const { result } = renderHook(() =>
      useSteppedWorkspace({
        onLocateSlots: vi.fn(),
        model: model as never,
        interactionState: interactionState as never,
        onRequestParamImport,
        onRequestReset: requestResetMock,
        onRequestDraftLoad: requestDraftLoadMock,
      }),
    );
    renderWorkspacePanel(result.current.panel);

    fireEvent.click(screen.getByRole("button", { name: "重置" }));
    fireEvent.click(screen.getByRole("button", { name: "导入" }));

    await waitFor(() => expect(onRequestParamImport).toHaveBeenCalledTimes(1));
    expect(requestResetMock).toHaveBeenCalledTimes(1);
    expect(resetInteractionState).not.toHaveBeenCalled();
    act(() => result.current.replacementTarget.commitReset());
    act(() => result.current.replacementTarget.commitImport(STEPPED_LAYOUT_DEFAULTS));
    expect(resetInteractionState).toHaveBeenCalledTimes(2);
    expect(clearDraftBindingMock).toHaveBeenCalledTimes(2);
  });

  it("槽口被挡时可直接定位低槽，仍可自行导出原设计", () => {
    const group = STEPPED_LAYOUT_DEFAULTS.groups[0];
    const params = {
      ...STEPPED_LAYOUT_DEFAULTS, footprintStyle: "rectangular", baseHoleStructure: "none",
      groups: [{ ...group, bottomHeight: 10 }, { ...group, id: "high", bottomHeight: 20 }],
      slots: [100, 60, 140].map((x, i) => ({
        id: "slot-" + i, x, y: 100, width: 25, height: 25, shape: "circle", rotation: 0,
        groupId: i ? "high" : group.id,
      })),
    };
    const onLocateSlots = vi.fn();
    const handleExportSTL = vi.fn();
    const { result } = renderHook(() => useSteppedWorkspace({
      onLocateSlots,
      model: { params, handleExportSTL } as never,
      interactionState: { activeSteppedGroupId: group.id, selectedSlotIds: [] } as never,
      onRequestParamImport: vi.fn(),
      onRequestReset: requestResetMock,
      onRequestDraftLoad: requestDraftLoadMock,
    }));
    renderWorkspacePanel(result.current.panel);
    expect(screen.getByRole("status")).toHaveTextContent("完全遮挡 1 个");
    fireEvent.click(screen.getByRole("button", { name: "选中被挡槽" }));
    expect(onLocateSlots).toHaveBeenCalledWith(["slot-0"]);
    fireEvent.click(screen.getByRole("button", { name: "完整导出" }));
    expect(handleExportSTL).toHaveBeenCalledOnce();
  });

  it("统一阶梯模式保留分件导出条件", () => {
    const onRequestParamImport = vi.fn(async () => ({ status: "success" as const }));
    const model = {
      params: {
        ...STEPPED_LAYOUT_DEFAULTS,
        enableSplitAssembly: true,
        groups: [
          ...STEPPED_LAYOUT_DEFAULTS.groups,
          { ...STEPPED_LAYOUT_DEFAULTS.groups[0], id: "group-2" },
        ],
        slots: [{ id: "slot-1" }],
      },
      setParams: vi.fn(),
      effectiveDimensions: { width: 120, depth: 140 },
      handleGenerate: vi.fn(),
      handleExportSTL: vi.fn(async () => {}),
      handleExportSplitParts: vi.fn(async () => {}),
      splitSlotIssue: { slotId: "slot-1", message: "磁铁桩孔补强与阶梯分件装配干涉" },
      isGenerating: false,
      isPreviewStale: false,
    };
    const onLocateSlots = vi.fn();
    const resetInteractionState = vi.fn();
    const { result } = renderHook(() =>
      useSteppedWorkspace({
        onLocateSlots,
        model: model as never,
        interactionState: {
          selectedSlotIds: [],
          previewGroupId: null,
          activeSteppedGroupId: null,
          setPreviewGroupId: vi.fn(),
          setActiveSteppedGroupId: vi.fn(),
          resetInteractionState,
        } as never,
        onRequestParamImport,
        onRequestReset: requestResetMock,
        onRequestDraftLoad: requestDraftLoadMock,
      }),
    );
    renderWorkspacePanel(result.current.panel);

    expect(screen.getByTestId("actions-stepped")).toHaveAttribute(
      "data-can-split",
      "true",
    );
    expect(screen.getByText(/磁铁桩孔补强/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "选中槽位 1" }));
    expect(onLocateSlots).toHaveBeenCalledExactlyOnceWith(["slot-1"]);
    fireEvent.click(screen.getByRole("button", { name: "完整导出" }));
    fireEvent.click(screen.getByRole("button", { name: "完整导出" }));
    fireEvent.click(screen.getByRole("button", { name: "分件导出" }));
    fireEvent.click(screen.getByRole("button", { name: "分件导出" }));

    expect(model.handleExportSTL).toHaveBeenCalledTimes(1);
    expect(model.handleExportSplitParts).toHaveBeenCalledTimes(1);
    expect(useWorkspaceDraftSupportMock).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "stepped" }),
    );
  });
});

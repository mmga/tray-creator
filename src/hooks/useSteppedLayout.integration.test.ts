import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STEPPED_LAYOUT_DEFAULTS } from "@/lib/stepped-config";
import { browserDownloadPort } from "@/lib/download-port";
import { generateSteppedOptimizationProposals } from "@/lib/stepped-global-optimize";
import type {
  GroupOutlinePreview,
} from "@/types/custom-tray";

const {
  generateSteppedPreviewMock,
  exportSteppedModelFilesMock,
  generateSteppedSplitPreviewMock,
  exportSteppedSplitPartFilesMock,
  useSteppedOutlinePreviewMock,
  buildSteppedBridgeWarningMock,
  toastMock,
  trayWorkerServiceMock,
  randomIdFactoryMock,
  pauseOutlinePreviewMock,
  resumeOutlinePreviewMock,
} = vi.hoisted(() => ({
  generateSteppedPreviewMock: vi.fn(),
  exportSteppedModelFilesMock: vi.fn(),
  generateSteppedSplitPreviewMock: vi.fn(),
  exportSteppedSplitPartFilesMock: vi.fn(),
  useSteppedOutlinePreviewMock: vi.fn(),
  buildSteppedBridgeWarningMock: vi.fn(),
  toastMock: vi.fn(),
  trayWorkerServiceMock: {
    generateStepped: vi.fn(),
    optimizeStepped: vi.fn(),
    exportSTL: vi.fn(),
    generateSteppedOutlinePreview: vi.fn(),
  },
  randomIdFactoryMock: {
    createId: vi.fn(),
  },
  pauseOutlinePreviewMock: vi.fn(),
  resumeOutlinePreviewMock: vi.fn(),
}));

vi.mock("@/lib/stepped-model-service", () => ({
  generateSteppedPreview: generateSteppedPreviewMock,
  exportSteppedModelFiles: exportSteppedModelFilesMock,
  generateSteppedSplitPreview: generateSteppedSplitPreviewMock,
  exportSteppedSplitPartFiles: exportSteppedSplitPartFilesMock,
}));

vi.mock("@/hooks/useSteppedOutlinePreview", () => ({
  useSteppedOutlinePreview: useSteppedOutlinePreviewMock,
}));

vi.mock("@/lib/stepped-bridge-warning", () => ({
  buildSteppedBridgeWarning: buildSteppedBridgeWarningMock,
}));

vi.mock("@/hooks/useToast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

vi.mock("@/lib/worker/worker-service", () => ({
  trayWorkerService: trayWorkerServiceMock,
}));

vi.mock("@/lib/id-factory", () => ({
  randomIdFactory: randomIdFactoryMock,
}));

import { useSteppedLayout } from "@/hooks/useSteppedLayout";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const outlinePreviewValue: GroupOutlinePreview[] = [
  {
    key: "group-1-preview",
    groupId: STEPPED_LAYOUT_DEFAULTS.groups[0].id,
    color: STEPPED_LAYOUT_DEFAULTS.groups[0].color,
    bottomHeight: STEPPED_LAYOUT_DEFAULTS.groups[0].bottomHeight,
    points: [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
    ],
  },
];

describe("useSteppedLayout", () => {
  beforeEach(() => {
    generateSteppedPreviewMock.mockReset();
    exportSteppedModelFilesMock.mockReset();
    generateSteppedSplitPreviewMock.mockReset();
    exportSteppedSplitPartFilesMock.mockReset();
    useSteppedOutlinePreviewMock.mockReset();
    buildSteppedBridgeWarningMock.mockReset();
    toastMock.mockReset();
    trayWorkerServiceMock.generateStepped.mockReset();
    trayWorkerServiceMock.optimizeStepped.mockReset().mockImplementation(async (params, variantIndex) =>
      generateSteppedOptimizationProposals(params, { variantIndex }));
    trayWorkerServiceMock.exportSTL.mockReset();
    trayWorkerServiceMock.generateSteppedOutlinePreview.mockReset();
    randomIdFactoryMock.createId.mockReset();
    pauseOutlinePreviewMock.mockReset();
    resumeOutlinePreviewMock.mockReset();

    useSteppedOutlinePreviewMock.mockReturnValue({
      outlinePreview: outlinePreviewValue,
      pauseOutlinePreview: pauseOutlinePreviewMock,
      resumeOutlinePreview: resumeOutlinePreviewMock,
    });
    buildSteppedBridgeWarningMock.mockImplementation((params) =>
      params.slots.length > 0
        ? {
            groupId: params.groups[0]?.id,
            groupName: "预警组",
            separatedClusterCount: 2,
            mergedClusterCount: 1,
            effectiveBridgeGap: 6,
          }
        : null,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("空阶梯保留编辑能力，增加凹槽后才允许生成和导出", async () => {
    randomIdFactoryMock.createId.mockReturnValue("slot-1");
    const { result } = renderHook(() => useSteppedLayout());
    expect(result.current.blockingReason).toContain("至少添加一个凹槽");
    await act(async () => {
      await result.current.handleGenerate();
      await result.current.handleExportSTL();
    });
    expect(generateSteppedPreviewMock).not.toHaveBeenCalled();
    expect(exportSteppedModelFilesMock).not.toHaveBeenCalled();

    act(() => { result.current.addSlot(25); });
    expect(result.current.blockingReason).toBeNull();
    act(() => { result.current.undo(); });
    expect(result.current.blockingReason).toContain("至少添加一个凹槽");
    expect(result.current.canRedo).toBe(true);
    act(() => result.current.redo());
    expect(result.current.blockingReason).toBeNull();
    expect(result.current.params.slots).toHaveLength(1);
  });

  it("固定底板外的槽保留在草稿，整件和分件受阻，移回底板后自动恢复", async () => {
    const { result } = renderHook(() => useSteppedLayout());
    act(() => result.current.setParams({
      ...STEPPED_LAYOUT_DEFAULTS, footprintStyle: "rectangular", traySizingMode: "fixed",
      trayWidth: 180, trayDepth: 110, enableSplitAssembly: true,
      slots: [{
        id: "outside", groupId: STEPPED_LAYOUT_DEFAULTS.groups[0].id,
        x: 217, y: 70, shape: "circle", width: 25, height: 25, rotation: 0,
      }],
    }));
    expect(result.current.params.slots[0].x).toBe(217);
    expect(result.current.blockingReason).toContain("没有切入所属层");
    await act(async () => {
      await result.current.handleExportSTL();
      await result.current.handleExportSplitParts();
    });
    expect(exportSteppedModelFilesMock).not.toHaveBeenCalled();
    expect(exportSteppedSplitPartFilesMock).not.toHaveBeenCalled();
    expect(toastMock).toHaveBeenCalledWith("error", expect.stringContaining("没有切入所属层"));
    act(() => { result.current.updateSlotPosition("outside", 80, 70); });
    expect(result.current.blockingReason).toBeNull();
  });

  it("底板孔位不适配时整件和分件统一阻断", async () => {
    const { result } = renderHook(() => useSteppedLayout());
    act(() => result.current.setParams({
      ...STEPPED_LAYOUT_DEFAULTS,
      enableSplitAssembly: true,
      baseHoleStructure: "magnet-post-hole",
      magnetPostHoleDiameter: 15,
      slots: [{
        id: "small-slot", groupId: STEPPED_LAYOUT_DEFAULTS.groups[0].id,
        x: 30, y: 30, shape: "circle", width: 10, height: 10, rotation: 0,
      }],
    }));
    expect(result.current.blockingReason).toContain("底板孔位不适配");
    await act(async () => {
      await result.current.handleGenerateSplitPreview();
      await result.current.handleExportSplitParts();
    });
    expect(generateSteppedSplitPreviewMock).not.toHaveBeenCalled();
    expect(exportSteppedSplitPartFilesMock).not.toHaveBeenCalled();
    expect(toastMock).toHaveBeenCalledWith("error", expect.stringContaining("底板孔位不适配"));
  });

  it("暴露现行 CAD split lifecycle", () => {
    const { result } = renderHook(() => useSteppedLayout());

    expect(result.current).toHaveProperty("splitPreviewParts", null);
    expect(result.current).toHaveProperty("isGeneratingSplitPreview", false);
    expect(result.current.handleGenerateSplitPreview).toEqual(expect.any(Function));
    expect(result.current.clearSplitPreview).toEqual(expect.any(Function));
    expect(result.current.handleExportSplitParts).toEqual(expect.any(Function));
  });

  it("主模型与拆件流程复用同一权威 Base-hole Construction Plan", () => {
    const { result } = renderHook(() => useSteppedLayout());

    expect(result.current.baseHoleFitViolations).toBe(
      result.current.baseHolePlan.violations,
    );
  });

  it("wires outline preview state and manages groups", () => {
    randomIdFactoryMock.createId.mockReturnValue("group-2");
    const { result } = renderHook(() => useSteppedLayout());

    expect(result.current.outlinePreview).toEqual(outlinePreviewValue);
    expect(useSteppedOutlinePreviewMock).toHaveBeenCalledWith(
      expect.not.objectContaining({ activeGroupId: expect.anything() }),
      expect.objectContaining({ status: "ready" }),
      0,
    );
    expect(result.current.bridgeWarning).toBeNull();

    act(() => {
      result.current.addGroup();
    });
    expect(result.current.params.groups.at(-1)).toMatchObject({
      id: "group-2",
      name: "组 2",
    });
    act(() => {
      result.current.updateGroupHeight("group-2", 24);
      result.current.updateGroupSmoothingOverride("group-2", true);
      result.current.updateGroupSmoothingRadius("group-2", 90);
      result.current.updateGroupDisconnectOverride("group-2", true);
      result.current.updateGroupDisconnectDistance("group-2", 8);
    });

    expect(result.current.params.groups.at(-1)).toMatchObject({
      bottomHeight: 24,
      useGroupSmoothingRadius: true,
      groupSmoothingRadius: 90,
      useGroupDisconnectDistance: true,
      groupDisconnectDistance: 8,
    });
    act(() => {
      result.current.pauseOutlinePreview();
      result.current.resumeOutlinePreview();
    });
    expect(pauseOutlinePreviewMock).toHaveBeenCalledTimes(1);
    expect(resumeOutlinePreviewMock).toHaveBeenCalledTimes(1);
  });

  it("adds, inserts, duplicates, moves, trims, and removes stepped slots", () => {
    randomIdFactoryMock.createId
      .mockReturnValueOnce("group-2")
      .mockReturnValueOnce("slot-1")
      .mockReturnValueOnce("slot-2")
      .mockReturnValueOnce("copy-1");

    const { result } = renderHook(() => useSteppedLayout());

    act(() => {
      result.current.addGroup();
      result.current.addSlot(25, undefined, undefined, "group-2");
    });
    expect(result.current.params.slots[0]).toMatchObject({
      id: "slot-1",
      groupId: "group-2",
    });
    expect(result.current.bridgeWarning).not.toBeNull();

    act(() => {
      result.current.insertSlots([
        {
          x: 60,
          y: 70,
          shape: "circle",
          width: 32,
          height: 32,
          rotation: 0,
        },
      ], "group-2");
    });
    expect(result.current.params.slots[1]).toMatchObject({
      id: "slot-2",
      groupId: "group-2",
    });

    let duplicatedIds: string[] = [];
    act(() => {
      duplicatedIds = result.current.duplicateSlots(["slot-1"]);
    });
    expect(duplicatedIds).toEqual(["copy-1"]);
    expect(result.current.params.slots.at(-1)).toMatchObject({
      id: "copy-1",
      x: 140,
      y: 120,
    });

    act(() => {
      result.current.moveSelectedSlotsToGroup(
        ["slot-1", "slot-2"],
        STEPPED_LAYOUT_DEFAULTS.groups[0].id,
      );
    });
    expect(result.current.params.slots.slice(0, 2).map((slot) => slot.groupId)).toEqual([
      STEPPED_LAYOUT_DEFAULTS.groups[0].id,
      STEPPED_LAYOUT_DEFAULTS.groups[0].id,
    ]);

    act(() => {
      result.current.trimBaseplate();
    });
    expect(result.current.params.trayWidth).toBeGreaterThan(0);
    expect(result.current.params.trayDepth).toBeGreaterThan(0);

    act(() => {
      result.current.removeSlot("slot-2");
      result.current.removeGroup("group-2");
    });
    expect(result.current.params.slots.map((slot) => slot.id)).not.toContain(
      "slot-2",
    );
    expect(result.current.params.groups.map((group) => group.id)).not.toContain(
      "group-2",
    );
  });

  it("raises stepped group height when magnetic base holes are enabled", () => {
    const { result } = renderHook(() => useSteppedLayout());

    act(() => {
      result.current.setParams({
        ...STEPPED_LAYOUT_DEFAULTS,
        holeDepth: 4,
        groups: [
          {
            ...STEPPED_LAYOUT_DEFAULTS.groups[0],
            id: "group-1",
            bottomHeight: 5,
          },
        ],
        slots: [
          {
            id: "slot-1",
            x: 100,
            y: 120,
            shape: "circle",
            width: 60,
            height: 60,
            rotation: 0,
            groupId: "group-1",
          },
        ],
        baseHoleStructure: "magnetic-base-hole",
        baseHoleSize: "25",
      });
    });

    expect(result.current.params.baseHoleSize).toBe("40");
    expect(result.current.params.groups[0].bottomHeight).toBeGreaterThan(5);
  });

  it("supports undo, batch updates, and group reordering", () => {
    vi.useFakeTimers();
    randomIdFactoryMock.createId
      .mockReturnValueOnce("group-2")
      .mockReturnValueOnce("slot-1");

    const { result } = renderHook(() => useSteppedLayout());

    act(() => {
      result.current.addGroup();
      result.current.addSlot(25, undefined, undefined, "group-2");
    });

    act(() => {
      result.current.updateSlotPosition("slot-1", 50, 60);
    });
    expect(result.current.params.slots[0]).toMatchObject({ x: 50, y: 60 });

    act(() => {
      result.current.undo();
    });
    expect(result.current.params.slots[0]).toMatchObject({ x: 130, y: 130 });

    act(() => {
      result.current.updateMultipleSlots([
        { id: "slot-1", x: 80, y: 90, rotation: 45 },
      ]);
    });
    expect(result.current.params.slots[0]).toMatchObject({
      x: 80,
      y: 90,
      rotation: 45,
    });

    act(() => {
      result.current.undo();
    });
    expect(result.current.params.slots[0]).toMatchObject({
      x: 130,
      y: 130,
      rotation: 0,
    });

    act(() => {
      result.current.updateMultipleSlotsLive([
        { id: "slot-1", x: 95, y: 105, rotation: 30 },
      ]);
      result.current.commitContinuousEdit();
      result.current.reorderGroups(1, 0);
    });
    expect(result.current.params.slots[0]).toMatchObject({
      x: 95,
      y: 105,
      rotation: 30,
    });
    expect(result.current.params.groups.map((group) => group.id)).toEqual([
      "group-2",
      STEPPED_LAYOUT_DEFAULTS.groups[0].id,
    ]);
  });

  it("画布暂停构造时只移动槽位，提交才换轮廓，取消和撤销保留原尺寸", () => {
    randomIdFactoryMock.createId.mockReturnValueOnce("a").mockReturnValueOnce("b");
    const { result } = renderHook(() => useSteppedLayout());
    act(() => {
      result.current.addSlot(25);
      result.current.addSlot(25);
      result.current.updateSlotPosition("b", 175, 130);
    });
    const committed = result.current.contouredFootprintState;
    const original = result.current.effectiveDimensions;
    act(() => {
      result.current.setContouredWorkingPreviewEnabled(false);
      result.current.updateMultipleSlotsLive([{ id: "b", x: 207, y: 130 }]);
    });
    expect(result.current.params.slots[1].x).toBe(207);
    expect(result.current.workingContouredFootprintState.status).toBe("inactive");
    expect(result.current.contouredFootprintState).toBe(committed);
    expect(result.current.effectiveDimensions).toBe(original);
    act(() => result.current.cancelContinuousEdit());
    expect(result.current.params.slots[1].x).toBe(175);
    expect(result.current.contouredFootprintState).toBe(committed);
    act(() => {
      result.current.setContouredWorkingPreviewEnabled(true);
      result.current.updateMultipleSlotsLive([{ id: "b", x: 210, y: 130 }]);
    });
    expect(result.current.workingContouredFootprintState.status).toBe("ready");
    expect(result.current.effectiveDimensions).toBe(original);
    act(() => result.current.commitContinuousEdit());
    expect(result.current.effectiveDimensions.width).toBeGreaterThan(original.width);
    expect(result.current.contouredFootprintState).not.toBe(committed);
    act(() => result.current.undo());
    expect(result.current.params.slots[1].x).toBe(175);
    expect(result.current.effectiveDimensions).toEqual(original);
  });

  it("延迟的排布结果和异常不能覆盖新请求或已替换的设计", async () => {
    const stale = createDeferred<unknown[]>();
    const pending = createDeferred<unknown[]>();
    const { result } = renderHook(() => useSteppedLayout());
    trayWorkerServiceMock.optimizeStepped
      .mockReturnValueOnce(stale.promise)
      .mockReturnValueOnce(pending.promise);
    act(() => {
      result.current.generateOptimizationProposals();
      result.current.generateOptimizationProposals();
    });
    expect(trayWorkerServiceMock.optimizeStepped).toHaveBeenLastCalledWith(result.current.persistedParams, 1);
    await act(async () => stale.resolve([{ id: "old" }]));
    expect(result.current.isOptimizingLayout).toBe(true);
    expect(result.current.optimizationProposals).toEqual([]);
    act(() => result.current.setParams({ ...STEPPED_LAYOUT_DEFAULTS, spacing: 8 }));
    await act(async () => pending.reject(new Error("旧设计计算失败")));
    expect(result.current.isOptimizingLayout).toBe(false);
    expect(toastMock).not.toHaveBeenCalled();
    trayWorkerServiceMock.optimizeStepped.mockRejectedValueOnce(new Error("无效轮廓"));
    await act(async () => { result.current.generateOptimizationProposals(); });
    expect(toastMock).toHaveBeenCalledWith("error", "排布建议生成失败：无效轮廓");
    expect(result.current.isOptimizingLayout).toBe(false);
    expect(result.current.params.spacing).toBe(8);
  });

  it("固定底板搜索无解时明确告知，避免显示可应用的空操作", async () => {
    const { result } = renderHook(() => useSteppedLayout());
    act(() => result.current.setParams({
      ...STEPPED_LAYOUT_DEFAULTS, footprintStyle: "rectangular", traySizingMode: "fixed",
      trayWidth: 50, trayDepth: 50,
      slots: [10, 40].map(x => ({
        id: String(x), x, y: 25, shape: "circle", width: 40, height: 40, rotation: 0,
        groupId: STEPPED_LAYOUT_DEFAULTS.groups[0].id,
      })),
    }));
    const before = result.current.params;
    await act(async () => { result.current.generateOptimizationProposals(); });
    await waitFor(() => expect(result.current.isOptimizingLayout).toBe(false));
    expect(result.current.optimizationProposals).toEqual([]);
    expect(result.current.params).toBe(before);
    expect(toastMock).toHaveBeenCalledWith("info", expect.stringContaining("未找到满足固定底板"));
  });

  it("generates optimization proposals, applies them, and clears stale results", async () => {
    randomIdFactoryMock.createId
      .mockReturnValueOnce("group-2")
      .mockReturnValueOnce("slot-1")
      .mockReturnValueOnce("slot-2");

    const { result } = renderHook(() => useSteppedLayout());

    act(() => {
      result.current.addGroup();
      result.current.addSlot(40, undefined, undefined, "group-2");
      result.current.addSlot(
        25,
        undefined,
        undefined,
        STEPPED_LAYOUT_DEFAULTS.groups[0].id,
      );
    });

    const beforeApply = result.current.params;

    act(() => {
      result.current.generateOptimizationProposals();
    });
    expect(result.current.isOptimizingLayout).toBe(true);
    await waitFor(() => {
      expect(result.current.isOptimizingLayout).toBe(false);
      expect(result.current.optimizationProposals).toHaveLength(1);
    });

    act(() => {
      result.current.generateOptimizationProposals();
    });
    await waitFor(() => {
      expect(result.current.isOptimizingLayout).toBe(false);
      expect(result.current.optimizationProposals).toHaveLength(1);
    });

    const proposalToApply = result.current.optimizationProposals[0];
    expect(proposalToApply).toBeTruthy();

    act(() => {
      result.current.applyOptimizationProposal(proposalToApply.id);
    });
    expect(result.current.optimizationProposals).toEqual([]);
    expect(result.current.params).toEqual(proposalToApply.params);
    expect(result.current.isPreviewStale).toBe(true);

    act(() => {
      result.current.undo();
    });
    expect(result.current.params).toEqual(beforeApply);

    act(() => {
      result.current.generateOptimizationProposals();
    });
    expect(result.current.isOptimizingLayout).toBe(true);
    await waitFor(() => {
      expect(result.current.optimizationProposals).toHaveLength(1);
    });

    act(() => {
      result.current.updateParam("spacing", 7);
    });
    expect(result.current.optimizationProposals).toEqual([]);

    act(() => {
      result.current.generateOptimizationProposals();
      result.current.reorderGroups(1, 0);
    });
    await waitFor(() => {
      expect(result.current.isOptimizingLayout).toBe(false);
      expect(result.current.optimizationProposals).toEqual([]);
    });
  });

  it("ignores stale generation results and exports the latest generated model", async () => {
    randomIdFactoryMock.createId.mockReturnValue("slot-1");
    const staleGeometry = { id: "stale-geom" } as never;
    const freshGeometry = { id: "fresh-geom" } as never;
    const staleThreeGeometry = { dispose: vi.fn() };
    const freshThreeGeometry = { dispose: vi.fn() };
    const staleDeferred = createDeferred<{
      geometry: never;
      threeGeometry: never;
      volume: number;
    }>();

    generateSteppedPreviewMock
      .mockReturnValueOnce(staleDeferred.promise)
      .mockResolvedValueOnce({
        geometry: freshGeometry,
        threeGeometry: freshThreeGeometry as never,
        volume: 80,
      });
    exportSteppedModelFilesMock.mockResolvedValue(undefined);

    const { result } = renderHook(() => useSteppedLayout());

    act(() => {
      result.current.addSlot(25);
    });

    act(() => {
      void result.current.handleGenerate();
    });

    act(() => {
      result.current.updateParam("spacing", 9);
    });

    staleDeferred.resolve({
      geometry: staleGeometry,
      threeGeometry: staleThreeGeometry as never,
      volume: 50,
    });

    await waitFor(() => {
      expect(result.current.isGenerating).toBe(false);
    });
    expect(result.current.threeGeometry).toBeNull();
    expect(result.current.volume).toBe(0);
    expect(result.current.isPreviewStale).toBe(true);

    await act(async () => {
      await result.current.handleGenerate();
    });
    expect(result.current.threeGeometry).toBe(freshThreeGeometry as never);
    expect(result.current.volume).toBe(80);
    expect(result.current.isPreviewStale).toBe(false);

    await act(async () => {
      await result.current.handleExportSTL();
    });
    expect(exportSteppedModelFilesMock).toHaveBeenCalledWith(
      { mode: "stepped", params: result.current.params },
      freshGeometry,
      trayWorkerServiceMock,
      browserDownloadPort,
      expect.objectContaining({
        width: expect.any(Number),
        depth: expect.any(Number),
      }),
    );
  });

  it("导出刷新期间替换 Session 时仍使用开始时的 Snapshot 与派生尺寸", async () => {
    randomIdFactoryMock.createId.mockReturnValue("slot-1");
    const deferred = createDeferred<{
      geometry: never;
      threeGeometry: never;
      volume: number;
    }>();
    const geometry = { id: "stepped-export-snapshot" } as never;
    const threeGeometry = { dispose: vi.fn() };
    generateSteppedPreviewMock.mockReturnValueOnce(deferred.promise);
    exportSteppedModelFilesMock.mockResolvedValue(undefined);
    const { result } = renderHook(() => useSteppedLayout());

    act(() => {
      result.current.addSlot(25);
    });
    await waitFor(() => {
      expect(result.current.contouredFootprintState.status).toBe("ready");
    });
    const paramsAtExportStart = structuredClone(result.current.params);
    const dimensionsAtExportStart = { ...result.current.effectiveDimensions };
    let exportPromise: Promise<void> | undefined;

    act(() => {
      exportPromise = result.current.handleExportSTL();
    });
    act(() => {
      result.current.setParams((current) => ({
        ...current,
        spacing: 18,
      }));
    });
    expect(result.current.effectiveDimensions).not.toEqual(
      dimensionsAtExportStart,
    );

    deferred.resolve({
      geometry,
      threeGeometry: threeGeometry as never,
      volume: 50,
    });
    await act(async () => {
      await exportPromise;
    });

    expect(exportSteppedModelFilesMock).toHaveBeenCalledWith(
      { mode: "stepped", params: paramsAtExportStart },
      geometry,
      trayWorkerServiceMock,
      browserDownloadPort,
      dimensionsAtExportStart,
    );
    expect(threeGeometry.dispose).toHaveBeenCalledTimes(1);
    expect(result.current.threeGeometry).toBeNull();
    expect(result.current.isPreviewStale).toBe(true);
  });

  it("surfaces export and generation errors through toast messages", async () => {
    randomIdFactoryMock.createId.mockReturnValue("slot-1");
    generateSteppedPreviewMock.mockRejectedValueOnce(new Error("boom"));

    const { result } = renderHook(() => useSteppedLayout());

    act(() => {
      result.current.addSlot(25);
    });

    await act(async () => {
      await result.current.handleGenerate();
    });
    expect(toastMock).toHaveBeenCalledWith("error", "模型生成失败：boom");

    generateSteppedPreviewMock.mockResolvedValueOnce({
      geometry: { id: "geom" } as never,
      threeGeometry: { dispose: vi.fn() } as never,
      volume: 20,
    });
    exportSteppedModelFilesMock.mockRejectedValueOnce(new Error("export failed"));

    await act(async () => {
      await result.current.handleExportSTL();
    });
    expect(toastMock).toHaveBeenCalledWith("error", "STL 导出失败：export failed");
  });
});

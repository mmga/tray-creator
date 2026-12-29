"use client";

import { useState, useCallback, useRef, useMemo, useEffect } from "react";
import { browserDownloadPort } from "@/lib/download-port";
import { randomIdFactory } from "@/lib/id-factory";
import type {
  SteppedLayoutParams,
  GroupOutlinePreview,
} from "@/types/custom-tray";
import { EMPTY_STEPPED_MESSAGE, STEPPED_LAYOUT_DEFAULTS } from "@/lib/stepped-config";
import {
  useEditableParams,
  type EditTransactionOutcome,
} from "@/hooks/useEditableParams";
import { trayWorkerService } from "@/lib/worker/worker-service";
import type * as THREE from "three";
import type { SymmetryInsertSlot } from "@/lib/layout-symmetry";
import type { EllipseSlotInstanceConfig } from "@/lib/slot-instance-factory";
import { useSteppedOutlinePreview } from "@/hooks/useSteppedOutlinePreview";
import { buildSteppedBridgeWarning } from "@/lib/stepped-bridge-warning";
import type { BridgeWarning } from "@/lib/stepped-connectivity";
import { applySteppedBaseHoleDerivedFields } from "@/lib/stepped-base-hole";
import {
  applySteppedEditIntent,
  type SteppedContinuousEditIntent,
  type SteppedEditIntent,
  type SteppedSlotUpdate,
} from "@/lib/stepped-edit-intent";
import {
  calculateSteppedEffectiveDimensions,
  type SteppedLayoutExtents,
} from "@/lib/stepped-layout-math";
import type {
  DownloadPort,
  LayerGeometry,
  SteppedWorkerPort,
} from "@/lib/model-ports";
import type { SteppedOptimizationProposal } from "@/lib/stepped-global-optimize";
import { useRequestSequence } from "@/hooks/useRequestSequence";
import { useToast } from "@/hooks/useToast";
import type { SteppedPreviewResult } from "@/lib/stepped-model-service";
import {
  captureModeParamSnapshot,
  createModelGeometryFingerprint,
  type ModeParamSnapshot,
} from "@/lib/mode-param-snapshot";
import {
  getBaseHoleFitBlockingReason,
  type BaseHoleFitViolation,
} from "@/lib/base-hole-construction-plan";
import { createSteppedBaseHoleConstructionPlan } from "@/lib/base-hole-planning";
import { useSteppedContouredFootprint } from "@/hooks/useSteppedContouredFootprint";
import type { ContouredFootprintState } from "@/lib/contoured-footprint-state";
import type { ConstructedSteppedContouredFootprints } from "@/lib/stepped-contoured-footprint";
import type { BaseHoleConstructionPlan } from "@/lib/base-hole-construction-plan";
import { isCurrentMagnetHoleEditSession, type ApplyFlatMagnetHoleRequest, type MagnetHoleEditSession } from "@/lib/flat-magnet-hole-application";
import { prepareSteppedMagnetHoleApplication } from "@/lib/stepped-magnet-hole-application";
import { buildSteppedCadFeatureGraph, inspectRectangularSteppedSlots } from "@/lib/stepped-cad-feature-graph";

export interface UseSteppedLayoutControllerReturn {
  magnetHoleSession: MagnetHoleEditSession;
  applyMagnetPostHoles: (session: MagnetHoleEditSession, request: ApplyFlatMagnetHoleRequest) => string | undefined;
  params: SteppedLayoutParams;
  persistedParams: SteppedLayoutParams;
  transactionRevision: number;
  edit: (intent: SteppedEditIntent) => SteppedEditResult;
  previewEdit: (intent: SteppedContinuousEditIntent) => EditTransactionOutcome;
  setParams: React.Dispatch<React.SetStateAction<SteppedLayoutParams>>;
  updateParam: <K extends keyof SteppedLayoutParams>(
    key: K,
    value: SteppedLayoutParams[K],
  ) => void;
  previewParam: <K extends keyof SteppedLayoutParams>(
    key: K,
    value: SteppedLayoutParams[K],
  ) => void;
  addSlot: (
    width: number,
    height?: number,
    ellipseConfig?: EllipseSlotInstanceConfig,
    targetGroupId?: string,
  ) => void;
  removeSlot: (id: string) => void;
  removeSlots: (ids: string[]) => void;
  updateSlotPosition: (id: string, x: number, y: number) => void;
  updateMultipleSlots: (
    updates: { id: string; x: number; y: number; rotation?: number }[],
  ) => void;
  updateMultipleSlotsLive: (
    updates: { id: string; x: number; y: number; rotation?: number }[],
  ) => void;
  updateSlotRotation: (id: string, rotation: number) => void;
  insertSlots: (slots: SymmetryInsertSlot[], targetGroupId?: string) => void;
  duplicateSlots: (ids: string[]) => string[];
  trimBaseplate: () => void;
  addGroup: () => string | null;
  removeGroup: (groupId: string) => void;
  updateGroupHeight: (groupId: string, height: number) => void;
  updateGroupSmoothingOverride: (groupId: string, enabled: boolean) => void;
  updateGroupSmoothingRadius: (groupId: string, radius: number) => void;
  updateGroupDisconnectOverride: (groupId: string, enabled: boolean) => void;
  updateGroupDisconnectDistance: (groupId: string, distance: number) => void;
  previewGroupHeight: (groupId: string, height: number) => void;
  previewGroupSmoothingRadius: (groupId: string, radius: number) => void;
  previewGroupDisconnectDistance: (groupId: string, distance: number) => void;
  moveSelectedSlotsToGroup: (ids: string[], targetGroupId: string) => void;
  reorderGroups: (fromIndex: number, toIndex: number) => void;
  effectiveDimensions: SteppedLayoutExtents;
  beginContinuousEdit: () => boolean;
  commitContinuousEdit: () => void;
  cancelContinuousEdit: () => void;
  undo: () => void;
  canUndo: boolean;
  redo: () => void;
  canRedo: boolean;
  threeGeometry: THREE.BufferGeometry | null;
  volume: number;
  isGenerating: boolean;
  isPreviewStale: boolean;
  baseHoleFitViolations: readonly BaseHoleFitViolation[];
  baseHolePlan: BaseHoleConstructionPlan;
  slotIssues: ReturnType<typeof inspectRectangularSteppedSlots>;
  blockingReason: string | null;
  bridgeWarning: BridgeWarning | null;
  optimizationProposals: SteppedOptimizationProposal[];
  isOptimizingLayout: boolean;
  generateOptimizationProposals: () => void;
  applyOptimizationProposal: (proposalId: SteppedOptimizationProposal["id"]) => void;
  clearOptimizationProposals: () => void;
  pauseOutlinePreview: () => void;
  resumeOutlinePreview: () => void;
  handleGenerate: () => Promise<void>;
  cancelGeneration: () => void;
  handleExportSTL: () => Promise<void>;
  outlinePreview: GroupOutlinePreview[] | null;
  contouredFootprintState: ContouredFootprintState<ConstructedSteppedContouredFootprints>;
  workingContouredFootprintState: ContouredFootprintState<ConstructedSteppedContouredFootprints>;
  setContouredWorkingPreviewEnabled: (enabled: boolean) => void;
}

export interface SteppedEditResult {
  outcome: EditTransactionOutcome;
  createdIds: string[];
}

interface UseSteppedLayoutControllerOptions {
  generatePreview: (
    params: SteppedLayoutParams,
    workerPort: SteppedWorkerPort,
    signal: AbortSignal,
  ) => Promise<SteppedPreviewResult>;
  exportModel: (
    snapshot: ModeParamSnapshot<"stepped">,
    geometry: LayerGeometry,
    workerPort: SteppedWorkerPort,
    downloadPort: DownloadPort,
    effectiveDimensions: SteppedLayoutExtents,
  ) => Promise<string | void>;
}

export function useSteppedLayoutController({
  generatePreview: generatePreviewForMode,
  exportModel,
}: UseSteppedLayoutControllerOptions): UseSteppedLayoutControllerReturn {
  const [optimizationProposals, setOptimizationProposals] = useState<
    SteppedOptimizationProposal[]
  >([]);
  const [isOptimizingLayout, setIsOptimizingLayout] = useState(false);
  const [
    contouredWorkingPreviewEnabled,
    setContouredWorkingPreviewEnabled,
  ] = useState(false);
  const contouredFootprintStateRef = useRef<
    ContouredFootprintState<ConstructedSteppedContouredFootprints>
  >({ status: "inactive" });

  const { toast } = useToast();
  const { nextSeq, isStale } = useRequestSequence();
  const optimizationVariantRef = useRef(0);

  const clearOptimizationProposals = useCallback(() => {
    nextSeq();
    setOptimizationProposals([]);
    setIsOptimizingLayout(false);
  }, [nextSeq]);

  const normalizeParams = useCallback(
    (nextParams: SteppedLayoutParams) => {
      return applySteppedBaseHoleDerivedFields(nextParams);
    },
    [],
  );

  useEffect(
    () => () => {
      nextSeq();
    },
    [nextSeq],
  );

  const {
    params: persistedParams,
    viewParams: params,
    workingParams,
    paramsRef,
    replaceParams: setParams,
    applyChange,
    beginContinuousEdit: beginContinuousEditTransaction,
    previewContinuousEdit,
    commitContinuousEdit: commitContinuousEditTransaction,
    cancelContinuousEdit: cancelContinuousEditTransaction,
    hasActiveContinuousEdit,
    transactionRevision,
    sessionEpoch,
    undo,
    canUndo,
    redo,
    canRedo,
    threeGeometry,
    volume,
    isGenerating,
    isPreviewStale,
    handleGenerate: generatePreview,
    cancelGeneration,
    handleExportSTL: exportSTL,
  } = useEditableParams<
    SteppedLayoutParams,
    ModeParamSnapshot<"stepped">,
    SteppedLayoutExtents,
    LayerGeometry
  >({
    initialState: () => normalizeParams(STEPPED_LAYOUT_DEFAULTS),
    captureSnapshot: (currentParams) =>
      captureModeParamSnapshot("stepped", currentParams),
    captureExportContext: (snapshot) =>
      calculateSteppedEffectiveDimensions(
        snapshot.params,
        contouredFootprintStateRef.current,
      ),
    fingerprintSnapshot: createModelGeometryFingerprint,
    generatePreview: async (snapshot, signal) => {
      if (!trayWorkerService) {
        return null;
      }
      return generatePreviewForMode(snapshot.params, trayWorkerService, signal);
    },
    exportModel: async (snapshot, geometry, effectiveDimensions) => {
      if (!trayWorkerService) {
        return;
      }
      return exportModel(
        snapshot,
        geometry,
        trayWorkerService,
        browserDownloadPort,
        effectiveDimensions,
      );
    },
    validateSnapshot: ({ params }) => params.slots.length === 0 ? EMPTY_STEPPED_MESSAGE : null,
    onInvalidate: () => {
      optimizationVariantRef.current = 0;
      clearOptimizationProposals();
    },
    normalize: normalizeParams,
    areEqual: (left, right) => JSON.stringify(left) === JSON.stringify(right),
  });

  const contouredFootprints = useSteppedContouredFootprint({
    persistedParams,
    workingParams,
    sessionEpoch,
    workingEnabled: contouredWorkingPreviewEnabled,
  });
  const contouredFootprintState = contouredFootprints.committed;
  useEffect(() => {
    contouredFootprintStateRef.current = contouredFootprintState;
  }, [contouredFootprintState]);
  const workingContouredFootprintState = contouredFootprints.working;

  const baseHolePlan = useMemo(
    () => {
      if (persistedParams.magnetPostHoles && persistedParams.baseHoleStructure === "magnet-post-hole" &&
          (persistedParams.footprintStyle === "rectangular" || contouredFootprintState.status === "ready")) {
        return buildSteppedCadFeatureGraph(persistedParams, contouredFootprintState).baseHolePlan;
      }
      return createSteppedBaseHoleConstructionPlan(persistedParams, { contouredState: contouredFootprintState });
    },
    [contouredFootprintState, persistedParams],
  );
  const slotIssues = useMemo(() => inspectRectangularSteppedSlots(persistedParams), [persistedParams]);
  const baseHoleFitViolations = baseHolePlan.violations;
  const blockingReason =
    (persistedParams.slots.length === 0 ? EMPTY_STEPPED_MESSAGE : null) ??
    (contouredFootprintState.status === "failed"
      ? contouredFootprintState.error.message
      : null) ??
    slotIssues?.blockingReason ??
    getBaseHoleFitBlockingReason(baseHoleFitViolations);

  const handleGenerate = useCallback(() => {
    if (blockingReason) return Promise.resolve();
    return generatePreview();
  }, [blockingReason, generatePreview]);

  const applyMagnetPostHoles = useCallback((session: MagnetHoleEditSession, request: ApplyFlatMagnetHoleRequest) => {
    if (!isCurrentMagnetHoleEditSession(session, { epoch: sessionEpoch, revision: transactionRevision })) {
      return "阶梯布局已更新，请重新打开磁铁桩孔设计";
    }
    const previous = paramsRef.current;
    const result = prepareSteppedMagnetHoleApplication(previous, request, contouredFootprintStateRef.current);
    if (result.status === "invalid") return result.message;
    if (result.status === "confirm") return "请确认磁铁桩孔启用范围";
    if (result.candidate === previous) return;
    if (applyChange(() => result.candidate).status === "rejected") return "请先结束当前编辑";
  }, [applyChange, paramsRef, sessionEpoch, transactionRevision]);

  const handleExportSTL = useCallback(() => {
    if (blockingReason) return Promise.resolve();
    return exportSTL();
  }, [blockingReason, exportSTL]);

  const effectiveDimensions = useMemo(
    () => calculateSteppedEffectiveDimensions(persistedParams, contouredFootprintState),
    [contouredFootprintState, persistedParams],
  );

  const edit = useCallback((intent: SteppedEditIntent): SteppedEditResult => {
    let createdIds: string[] = [];
    const outcome = applyChange((previous) => {
      const application = applySteppedEditIntent(
        previous,
        intent,
        randomIdFactory,
      );
      createdIds = application.createdIds;
      return application.params;
    });
    return { outcome, createdIds };
  }, [applyChange]);

  const previewEdit = useCallback((intent: SteppedContinuousEditIntent) => (
    previewContinuousEdit((working) =>
      applySteppedEditIntent(working, intent, randomIdFactory).params
    )
  ), [previewContinuousEdit]);

  const updateParam = useCallback(
    <K extends keyof SteppedLayoutParams>(
      key: K,
      value: SteppedLayoutParams[K],
    ) => {
      edit({ type: "param.update", key, value } as SteppedEditIntent);
    },
    [edit],
  );
  const previewParam = useCallback(
    <K extends keyof SteppedLayoutParams>(
      key: K,
      value: SteppedLayoutParams[K],
    ) => {
      previewEdit({ type: "param.update", key, value } as SteppedContinuousEditIntent);
    },
    [previewEdit],
  );

  const addSlot = useCallback(
    (
      width: number,
      height?: number,
      ellipseConfig?: EllipseSlotInstanceConfig,
      targetGroupId?: string,
    ) => {
      edit({ type: "slot.add", width, height, ellipseConfig, targetGroupId });
    },
    [edit],
  );

  const removeSlot = useCallback(
    (id: string) => {
      edit({ type: "slot.remove", id });
    },
    [edit],
  );
  const removeSlots = useCallback((ids: string[]) => {
    edit({ type: "slots.remove", ids });
  }, [edit]);

  const updateSlotPosition = useCallback(
    (id: string, x: number, y: number) => {
      edit({ type: "slot.position", id, x, y });
    },
    [edit],
  );

  const {
    outlinePreview,
    pauseOutlinePreview,
    resumeOutlinePreview,
  } = useSteppedOutlinePreview(
    params,
    workingContouredFootprintState.status !== "inactive"
      ? workingContouredFootprintState
      : contouredFootprintState,
    sessionEpoch,
  );

  const updateMultipleSlots = useCallback(
    (updates: SteppedSlotUpdate[]) => {
      edit({ type: "slots.update", updates });
    },
    [edit],
  );

  const updateMultipleSlotsLive = useCallback(
    (updates: SteppedSlotUpdate[]) => {
      if (!hasActiveContinuousEdit()) {
        beginContinuousEditTransaction();
      }
      previewEdit({ type: "slots.update", updates });
    },
    [beginContinuousEditTransaction, hasActiveContinuousEdit, previewEdit],
  );

  const updateSlotRotation = useCallback(
    (id: string, rotation: number) => {
      edit({ type: "slot.rotation", id, rotation });
    },
    [edit],
  );

  const insertSlots = useCallback(
    (slotsToInsert: SymmetryInsertSlot[], targetGroupId?: string) => {
      if (slotsToInsert.length === 0) return;

      edit({ type: "slots.insert", slots: slotsToInsert, targetGroupId });
    },
    [edit],
  );

  const duplicateSlots = useCallback(
    (ids: string[]): string[] => {
      return edit({ type: "slots.duplicate", ids }).createdIds;
    },
    [edit],
  );

  const addGroup = useCallback(() => {
    return edit({ type: "group.add" }).createdIds[0] ?? null;
  }, [edit]);

  const removeGroup = useCallback(
    (groupId: string) => {
      edit({ type: "group.remove", groupId });
    },
    [edit],
  );

  const updateGroupHeight = useCallback(
    (groupId: string, height: number) => {
      edit({ type: "group.height", groupId, height });
    },
    [edit],
  );

  const updateGroupSmoothingOverride = useCallback(
    (groupId: string, enabled: boolean) => {
      edit({ type: "group.smoothing-override", groupId, enabled });
    },
    [edit],
  );

  const updateGroupSmoothingRadius = useCallback(
    (groupId: string, radius: number) => {
      edit({ type: "group.smoothing-radius", groupId, radius });
    },
    [edit],
  );

  const updateGroupDisconnectOverride = useCallback(
    (groupId: string, enabled: boolean) => {
      edit({ type: "group.disconnect-override", groupId, enabled });
    },
    [edit],
  );

  const updateGroupDisconnectDistance = useCallback(
    (groupId: string, distance: number) => {
      edit({ type: "group.disconnect-distance", groupId, distance });
    },
    [edit],
  );
  const previewGroupHeight = useCallback(
    (groupId: string, height: number) => {
      previewEdit({ type: "group.height", groupId, height });
    },
    [previewEdit],
  );
  const previewGroupSmoothingRadius = useCallback(
    (groupId: string, radius: number) => {
      previewEdit({ type: "group.smoothing-radius", groupId, radius });
    },
    [previewEdit],
  );
  const previewGroupDisconnectDistance = useCallback(
    (groupId: string, distance: number) => {
      previewEdit({ type: "group.disconnect-distance", groupId, distance });
    },
    [previewEdit],
  );

  const moveSelectedSlotsToGroup = useCallback(
    (ids: string[], targetGroupId: string) => {
      edit({ type: "slots.move-to-group", ids, targetGroupId });
    },
    [edit],
  );

  const reorderGroups = useCallback(
    (fromIndex: number, toIndex: number) => {
      edit({ type: "group.reorder", fromIndex, toIndex });
    },
    [edit],
  );

  const trimBaseplate = useCallback(() => {
    edit({ type: "baseplate.trim", effectiveDimensions });
  }, [edit, effectiveDimensions]);

  const bridgeWarning = useMemo<BridgeWarning | null>(() =>
    buildSteppedBridgeWarning(params, workingParams ? workingContouredFootprintState : contouredFootprintState),
    [params, workingParams, workingContouredFootprintState, contouredFootprintState],
  );

  const generateOptimizationProposalsForCurrentParams = useCallback(async () => {
    const requestId = nextSeq();
    setIsOptimizingLayout(true);
    setOptimizationProposals([]);
    try {
      if (!trayWorkerService) throw new Error("当前环境无法使用后台建模服务");
      const params = paramsRef.current;
      const proposals = await trayWorkerService.optimizeStepped(params, optimizationVariantRef.current++);
      if (isStale(requestId)) return;
      if (!proposals.length && params.slots.length) {
        toast("info", params.footprintStyle === "rectangular" && params.groups.some(group => group.legacyRectangularFootprint)
          ? "本轮未找到保留历史行带的新排布，原设计保持不变"
          : "未找到满足固定底板尺寸、圆角和边距的排布，请调整尺寸或间距");
      }
      setOptimizationProposals(proposals);
    } catch (error) {
      if (!isStale(requestId)) {
        toast("error", `排布建议生成失败：${error instanceof Error ? error.message : "未知错误"}`);
      }
    } finally {
      if (!isStale(requestId)) setIsOptimizingLayout(false);
    }
  }, [isStale, nextSeq, paramsRef, toast]);

  const applyOptimizationProposal = useCallback(
    (proposalId: SteppedOptimizationProposal["id"]) => {
      const proposal = optimizationProposals.find(
        (entry) => entry.id === proposalId,
      );
      if (!proposal) {
        return;
      }

      edit({ type: "params.replace", params: proposal.params });
    },
    [edit, optimizationProposals],
  );

  const beginContinuousEdit = useCallback(() => {
    return beginContinuousEditTransaction().status === "previewing";
  }, [beginContinuousEditTransaction]);
  const commitContinuousEdit = useCallback(() => {
    commitContinuousEditTransaction();
  }, [commitContinuousEditTransaction]);
  const cancelContinuousEdit = useCallback(() => {
    cancelContinuousEditTransaction();
  }, [cancelContinuousEditTransaction]);

  return {
    params,
    persistedParams,
    transactionRevision,
    edit,
    previewEdit,
    setParams,
    updateParam,
    previewParam,
    addSlot,
    removeSlot,
    removeSlots,
    updateSlotPosition,
    updateMultipleSlots,
    updateMultipleSlotsLive,
    updateSlotRotation,
    insertSlots,
    duplicateSlots,
    trimBaseplate,
    addGroup,
    removeGroup,
    updateGroupHeight,
    updateGroupSmoothingOverride,
    updateGroupSmoothingRadius,
    updateGroupDisconnectOverride,
    updateGroupDisconnectDistance,
    previewGroupHeight,
    previewGroupSmoothingRadius,
    previewGroupDisconnectDistance,
    moveSelectedSlotsToGroup,
    reorderGroups,
    effectiveDimensions,
    beginContinuousEdit,
    commitContinuousEdit,
    cancelContinuousEdit,
    undo,
    canUndo,
    redo,
    canRedo,
    threeGeometry,
    volume,
    isGenerating,
    isPreviewStale,
    baseHoleFitViolations,
    baseHolePlan,
    magnetHoleSession: { epoch: sessionEpoch, revision: transactionRevision },
    applyMagnetPostHoles,
    slotIssues,
    blockingReason,
    bridgeWarning,
    optimizationProposals,
    isOptimizingLayout,
    generateOptimizationProposals: generateOptimizationProposalsForCurrentParams,
    applyOptimizationProposal,
    clearOptimizationProposals,
    pauseOutlinePreview,
    resumeOutlinePreview,
    handleGenerate,
    cancelGeneration,
    handleExportSTL,
    outlinePreview,
    contouredFootprintState,
    workingContouredFootprintState,
    setContouredWorkingPreviewEnabled,
  };
}

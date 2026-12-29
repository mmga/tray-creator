"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { browserDownloadPort } from "@/lib/download-port";
import { randomIdFactory } from "@/lib/id-factory";
import type { CustomLayoutParams } from "@/types/custom-tray";
import { CUSTOM_LAYOUT_DEFAULTS } from "@/lib/custom-config";
import {
  isCurrentMagnetHoleEditSession, prepareFlatMagnetHoleApplication,
  type ApplyFlatMagnetHoleRequest, type MagnetHoleEditSession,
} from "@/lib/flat-magnet-hole-application";
import {
  addCustomSlot,
  applyCustomSlotUpdates,
  duplicateCustomSlots,
  expandCustomBoxToFit,
  type CircleSlotConfig,
  type EllipseSlotConfig,
  insertCustomSlots,
  removeCustomSlots,
  trimCustomBaseplate,
  updateCustomLayoutParam,
  updateCustomSlotPosition,
  updateCustomSlotRotation,
  type CustomSlotUpdate,
} from "@/lib/custom-layout-actions";
import {
  calculateCustomEffectiveDimensions,
  calculateCustomTrayFootprint,
  validateCustomBox,
  type LayoutExtents,
} from "@/lib/custom-layout-math";
import {
  exportCustomModelFiles,
  generateCustomPreview,
} from "@/lib/custom-layout-service";
import type { CustomGeometry } from "@/lib/model-ports";
import { useEditableParams } from "@/hooks/useEditableParams";
import { useCustomContouredFootprint } from "@/hooks/useCustomContouredFootprint";
import { trayWorkerService } from "@/lib/worker/worker-service";
import type { SymmetryInsertSlot } from "@/lib/layout-symmetry";
import type * as THREE from "three";
import {
  captureModeParamSnapshot,
  createModelGeometryFingerprint,
  type ModeParamSnapshot,
} from "@/lib/mode-param-snapshot";
import {
  getBaseHoleFitBlockingReason,
  type BaseHoleFitViolation,
} from "@/lib/base-hole-construction-plan";
import {
  applyCustomBaseHoleSupportingThickness,
} from "@/lib/base-hole-planning";
import type {
  ConstructedContouredFootprint,
} from "@/lib/contoured-footprint";
import type { ContouredFootprintState } from "@/lib/contoured-footprint-state";
import type { BaseHoleConstructionPlan } from "@/lib/base-hole-construction-plan";
import {
  getBottomHollowingBlockingReason,
  type CustomBottomHollowingLayout,
} from "@/lib/custom-bottom-hollowing";
import {
  getCustomCornerIssues,
  planCustomTrayConstruction,
} from "@/lib/flat-tray-construction";
import {
  enableBottomHollowingForLayout,
  updateBottomHollowingParam,
  type BottomHollowingStructureParam,
} from "@/lib/custom-bottom-hollowing-actions";
import { constructCustomContouredFootprintOutcome, projectCustomContouredFootprintInput } from "@/lib/custom-contoured-footprint";

import { prepareMagnetPattern, type MagnetPatternGeometry } from "@/lib/magnet-patterns";

interface UseCustomLayoutReturn {
  params: CustomLayoutParams;
  persistedParams: CustomLayoutParams;
  contouredFootprintState: ContouredFootprintState<ConstructedContouredFootprint>;
  workingContouredFootprintState: ContouredFootprintState<ConstructedContouredFootprint>;
  setContouredWorkingPreviewEnabled: (enabled: boolean) => void;
  setParams: React.Dispatch<React.SetStateAction<CustomLayoutParams>>;
  updateParam: <K extends keyof CustomLayoutParams>(
    key: K,
    value: CustomLayoutParams[K],
  ) => void;
  addSlot: (
    width: number,
    height?: number,
    ellipseConfig?: EllipseSlotConfig,
    circleConfig?: CircleSlotConfig,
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
  beginContinuousEdit: () => boolean;
  commitContinuousEdit: () => void;
  cancelContinuousEdit: () => void;
  updateSlotRotation: (id: string, rotation: number) => void;
  insertSlots: (slots: SymmetryInsertSlot[]) => void;
  duplicateSlots: (ids: string[]) => string[];
  trimBaseplate: () => void;
  expandBoxToFit: () => void;
  calculateEffectiveDimensions: () => {
    width: number;
    depth: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  };
  effectiveDimensions: {
    width: number;
    depth: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  };
  undo: () => void;
  canUndo: boolean;
  redo: () => void;
  canRedo: boolean;
  // 3D 相关
  threeGeometry: THREE.BufferGeometry | null;
  volume: number; // in mm^3
  bodyVolume?: number;
  lidVolume?: number;
  isGenerating: boolean;
  isPreviewStale: boolean;
  transactionRevision: number;
  cornerIssues: ReturnType<typeof getCustomCornerIssues>;
  baseHolePlan: BaseHoleConstructionPlan;
  baseHoleFitViolations: readonly BaseHoleFitViolation[];
  baseHoleFitBlockingReason: string | null;
  bottomHollowingLayout: CustomBottomHollowingLayout;
  committedBottomHollowing: CustomBottomHollowingLayout;
  bottomHollowingBlockingReason: string | null;
  constructionCenter: { centerX: number; centerY: number };
  setBottomHollowingEnabled: (enabled: boolean) => boolean;
  updateBottomHollowingParam: (key: BottomHollowingStructureParam, value: number) => void;
  updateBottomHollowingParamLive: (
    key: Exclude<BottomHollowingStructureParam, "enabled">,
    value: number,
  ) => void;
  applyMagnetPattern: (slotIds: readonly string[], pattern: MagnetPatternGeometry) => string | null;
  magnetHoleSession: MagnetHoleEditSession;
  applyMagnetPostHoles: (session: MagnetHoleEditSession, request: ApplyFlatMagnetHoleRequest) => string | undefined;
  blockingReason: string | null;
  handleGenerate: () => Promise<void>;
  cancelGeneration: () => void;
  handleExportSTL: () => Promise<void>;
}

export function useCustomLayout(): UseCustomLayoutReturn {
  const [
    contouredWorkingPreviewEnabled,
    setContouredWorkingPreviewEnabled,
  ] = useState(false);
  const contouredFootprintStateRef = useRef<
    ContouredFootprintState<ConstructedContouredFootprint>
  >({ status: "inactive" });
  const contouredFootprintFingerprintRef = useRef("");
  const {
    params: persistedParams,
    viewParams: params,
    paramsRef,
    setParams,
    applyChange,
    beginContinuousEdit: beginContinuousEditTransaction,
    previewContinuousEdit,
    commitContinuousEdit: commitContinuousEditTransaction,
    cancelContinuousEdit: cancelContinuousEditTransaction,
    hasActiveContinuousEdit,
    workingParams,
    sessionEpoch,
    undo,
    canUndo,
    redo,
    canRedo,
    threeGeometry,
    volume,
    bodyVolume,
    lidVolume,
    isGenerating,
    isPreviewStale,
    transactionRevision,
    handleGenerate: generatePreview,
    cancelGeneration,
    handleExportSTL: exportSTL,
  } = useEditableParams<
    CustomLayoutParams,
    ModeParamSnapshot<"custom">,
    LayoutExtents,
    CustomGeometry
  >({
    initialState: CUSTOM_LAYOUT_DEFAULTS,
    normalize: applyCustomBaseHoleSupportingThickness,
    captureSnapshot: (params) => captureModeParamSnapshot("custom", params),
    captureExportContext: (snapshot) => {
      let state = contouredFootprintStateRef.current;
      if (snapshot.params.footprintStyle === "polygonal"
        && createModelGeometryFingerprint(snapshot) !== contouredFootprintFingerprintRef.current) {
        const outcome = constructCustomContouredFootprintOutcome(projectCustomContouredFootprintInput(snapshot.params));
        state = outcome.ok ? { status: "ready", value: outcome.value }
          : { status: "failed", error: outcome.error };
      }
      const footprint = calculateCustomTrayFootprint(
        snapshot.params,
        state,
      );
      return {
        width: footprint.width,
        depth: footprint.depth,
        minX: footprint.minX,
        maxX: footprint.maxX,
        minY: footprint.minY,
        maxY: footprint.maxY,
      };
    },
    fingerprintSnapshot: createModelGeometryFingerprint,
    guard: () => trayWorkerService !== null,
    generatePreview: async (snapshot, signal) =>
      generateCustomPreview(snapshot.params, trayWorkerService!, signal),
    exportModel: async (snapshot, geometry, effectiveDimensions) => {
      return exportCustomModelFiles(
        snapshot,
        geometry,
        trayWorkerService!,
        browserDownloadPort,
        effectiveDimensions,
      );
    },
    // 主线程校验由下方的权威构造结果统一提供，避免生成前再次从快照重构轮廓。
    validateSnapshot: (snapshot) => {
      const result = validateCustomBox(snapshot.params);
      return result.valid
        ? null
        : (result.blockingReasons[0]?.message ?? "堆叠盒体参数无效");
    },
  });

  const contouredFootprints = useCustomContouredFootprint({
    persistedParams,
    workingParams,
    sessionEpoch,
    workingEnabled: contouredWorkingPreviewEnabled,
  });
  const contouredFootprintState = contouredFootprints.committed;
  useEffect(() => {
    contouredFootprintStateRef.current = contouredFootprintState;
    contouredFootprintFingerprintRef.current = createModelGeometryFingerprint(captureModeParamSnapshot("custom", persistedParams));
  }, [contouredFootprintState, persistedParams]);
  const workingContouredFootprintState = contouredFootprints.working;

  // 一次构造计划同时提供底板孔位、镂空结构与构造尺寸，避免多处重建。
  const constructionPlan = useMemo(
    () => planCustomTrayConstruction(persistedParams, contouredFootprintState),
    [contouredFootprintState, persistedParams],
  );
  const baseHolePlan = constructionPlan.baseHoles;
  const baseHoleFitViolations = baseHolePlan.violations;
  // 连续编辑期间也用当前布局检查结构和底板边界。
  const bottomHollowingLayout = useMemo(() => {
    if (params === persistedParams) return constructionPlan.bottomHollowing;
    if (!params.bottomHollowing?.enabled) return constructionPlan.bottomHollowing;
    return planCustomTrayConstruction(
      params,
      workingContouredFootprintState.status === "inactive"
        ? contouredFootprintState
        : workingContouredFootprintState,
    ).bottomHollowing;
  }, [constructionPlan.bottomHollowing, contouredFootprintState, params, persistedParams, workingContouredFootprintState]);
  const constructionCenter = {
    centerX: constructionPlan.centerX,
    centerY: constructionPlan.centerY,
  };
  const bottomHollowingBlockingReason =
    getBottomHollowingBlockingReason(bottomHollowingLayout);
  const baseHoleFitBlockingReason =
    (contouredFootprintState.status === "failed"
      ? contouredFootprintState.error.message
      : null) ??
    getBaseHoleFitBlockingReason(baseHoleFitViolations);

  const boxValidation = useMemo(() => validateCustomBox(params), [params]);
  const blockingReason = boxValidation.valid
    ? (bottomHollowingBlockingReason ?? baseHoleFitBlockingReason)
    : (boxValidation.blockingReasons[0]?.message ?? "堆叠盒体参数无效");

  const handleGenerate = useCallback(() => {
    if (blockingReason) return Promise.resolve();
    return generatePreview();
  }, [blockingReason, generatePreview]);

  const handleExportSTL = useCallback(() => {
    if (blockingReason) return Promise.resolve();
    return exportSTL();
  }, [blockingReason, exportSTL]);

  const calculateEffectiveDimensions = useCallback(
    () => calculateCustomEffectiveDimensions(paramsRef.current),
    [paramsRef],
  );

  const cornerIssues = useMemo(() => getCustomCornerIssues(params), [params]);
  const effectiveDimensions = useMemo(
    () => calculateCustomEffectiveDimensions(params),
    [params],
  );

  const applyMagnetPattern = useCallback((slotIds: readonly string[], pattern: MagnetPatternGeometry) => {
    const current = paramsRef.current;
    const prefix = randomIdFactory.createId();
    const result = prepareMagnetPattern(current, slotIds, pattern, contouredFootprintState, (index) => `${prefix}:${index}`);
    if (!result.candidate) return result.error;
    const reason = getBottomHollowingBlockingReason(result.layout);
    if (reason) return reason;
    const outcome = applyChange(() => result.candidate);
    return outcome.status === "rejected" ? "请先完成托盘上的其他编辑" : null;
  }, [applyChange, contouredFootprintState, paramsRef]);

  const setBottomHollowingEnabled = useCallback(
    (enabled: boolean) => {
      applyChange((prev) =>
        enableBottomHollowingForLayout(prev, enabled, randomIdFactory));
      return true;
    },
    [applyChange],
  );

  const updateBottomHollowingParameter = useCallback(
    (key: BottomHollowingStructureParam, value: number) => {
      applyChange((prev) => updateBottomHollowingParam(prev, key as Exclude<BottomHollowingStructureParam, "enabled">, value));
    },
    [applyChange],
  );

  // 滑块拖动期间只更新工作态，提交时由连续编辑事务形成一条撤销记录。
  const updateBottomHollowingParameterLive = useCallback(
    (key: Exclude<BottomHollowingStructureParam, "enabled">, value: number) => {
      if (!hasActiveContinuousEdit()) {
        beginContinuousEditTransaction();
      }
      previewContinuousEdit((working) => updateBottomHollowingParam(working, key, value));
    },
    [beginContinuousEditTransaction, hasActiveContinuousEdit, previewContinuousEdit],
  );

  const updateParam = useCallback(
    <K extends keyof CustomLayoutParams>(
      key: K,
      value: CustomLayoutParams[K],
    ) => {
      applyChange((prev) => updateCustomLayoutParam(prev, key, value));
    },
    [applyChange],
  );

  const addSlot = useCallback(
    (
      width: number,
      height?: number,
      ellipseConfig?: EllipseSlotConfig,
      circleConfig?: CircleSlotConfig,
    ) => {
      applyChange((prev) =>
        addCustomSlot(
          prev,
          randomIdFactory,
          width,
          height,
          ellipseConfig,
          circleConfig,
        ),
      );
    },
    [applyChange],
  );

  const removeSlots = useCallback(
    (ids: string[]) => {
      applyChange((prev) => removeCustomSlots(prev, ids));
    },
    [applyChange],
  );
  const removeSlot = useCallback((id: string) => removeSlots([id]), [removeSlots]);

  const updateSlotPosition = useCallback(
    (id: string, x: number, y: number) => {
      applyChange((prev) => updateCustomSlotPosition(prev, id, x, y));
    },
    [applyChange],
  );

  const updateMultipleSlots = useCallback(
    (updates: CustomSlotUpdate[]) => {
      applyChange((prev) => applyCustomSlotUpdates(prev, updates));
    },
    [applyChange],
  );

  const updateMultipleSlotsLive = useCallback(
    (updates: CustomSlotUpdate[]) => {
      if (!hasActiveContinuousEdit()) {
        beginContinuousEditTransaction();
      }
      previewContinuousEdit((working) =>
        applyCustomSlotUpdates(working, updates),
      );
    },
    [beginContinuousEditTransaction, hasActiveContinuousEdit, previewContinuousEdit],
  );

  const updateSlotRotation = useCallback(
    (id: string, rotation: number) => {
      applyChange((prev) => updateCustomSlotRotation(prev, id, rotation));
    },
    [applyChange],
  );

  const insertSlots = useCallback(
    (slotsToInsert: SymmetryInsertSlot[]) => {
      if (slotsToInsert.length === 0) return;
      applyChange((prev) =>
        insertCustomSlots(prev, randomIdFactory, slotsToInsert),
      );
    },
    [applyChange],
  );

  const duplicateSlots = useCallback(
    (ids: string[]): string[] => {
      const current = paramsRef.current;
      const result = duplicateCustomSlots(current, randomIdFactory, ids);
      applyChange(() => result.params);
      return result.newIds;
    },
    [applyChange, paramsRef],
  );

  const applyMagnetPostHoles = useCallback((session: MagnetHoleEditSession, request: ApplyFlatMagnetHoleRequest) => {
    if (!isCurrentMagnetHoleEditSession(session, { epoch: sessionEpoch, revision: transactionRevision })) {
      return "托盘参数已更新，请重新打开磁铁桩孔设计";
    }
    const previous = paramsRef.current;
    const result = prepareFlatMagnetHoleApplication({ mode: "custom", params: previous }, request);
    if (result.status === "invalid") return result.message;
    if (result.status === "confirm") return "请确认磁铁桩孔启用范围";
    const candidate = result.candidate;
    if (candidate.mode === "custom" && candidate.params !== previous &&
        applyChange(() => candidate.params).status === "rejected") return "请先结束当前编辑";
    return undefined;
  }, [applyChange, paramsRef, sessionEpoch, transactionRevision]);

  const trimBaseplate = useCallback(() => {
    applyChange((prev) => {
      if (prev.slots.length === 0) return prev;
      const dims = calculateCustomEffectiveDimensions(prev);
      return trimCustomBaseplate(prev, dims);
    });
  }, [applyChange]);

  const expandBoxToFit = useCallback(() => {
    applyChange((prev) => expandCustomBoxToFit(prev));
  }, [applyChange]);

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
    contouredFootprintState,
    workingContouredFootprintState,
    setContouredWorkingPreviewEnabled,
    setParams,
    updateParam,
    addSlot,
    removeSlot,
    removeSlots,
    updateSlotPosition,
    updateMultipleSlots,
    updateMultipleSlotsLive,
    beginContinuousEdit,
    commitContinuousEdit,
    cancelContinuousEdit,
    updateSlotRotation,
    insertSlots,
    duplicateSlots,
    trimBaseplate,
    expandBoxToFit,
    calculateEffectiveDimensions,
    effectiveDimensions,
    cornerIssues,
    undo,
    canUndo,
    redo,
    canRedo,
    threeGeometry,
    volume,
    bodyVolume,
    lidVolume,
    isGenerating,
    isPreviewStale,
    transactionRevision,
    baseHolePlan,
    baseHoleFitViolations,
    baseHoleFitBlockingReason,
    bottomHollowingLayout,
    committedBottomHollowing: constructionPlan.bottomHollowing,
    bottomHollowingBlockingReason,
    applyMagnetPattern,
    magnetHoleSession: { epoch: sessionEpoch, revision: transactionRevision },
    applyMagnetPostHoles,
    constructionCenter,
    setBottomHollowingEnabled,
    updateBottomHollowingParam: updateBottomHollowingParameter,
    updateBottomHollowingParamLive: updateBottomHollowingParameterLive,
    blockingReason,
    handleGenerate,
    cancelGeneration,
    handleExportSTL,
  };
}

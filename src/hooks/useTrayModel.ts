"use client";

import { useCallback, useMemo } from "react";
import type * as THREE from "three";
import type { TrayParams } from "@/types/tray";
import { browserDownloadPort } from "@/lib/download-port";
import {
  exportGridModelFiles,
  generateGridPreview,
} from "@/lib/grid-model-service";
import {
  replaceGridParams as replaceGridParamsState,
  resetGridParams as resetGridParamsState,
  updateGridParam,
} from "@/lib/grid-model-state";
import { trayWorkerService } from "@/lib/worker/worker-service";
import { useEditableParams } from "@/hooks/useEditableParams";
import {
  captureModeParamSnapshot,
  createModelGeometryFingerprint,
  type ModeParamSnapshot,
} from "@/lib/mode-param-snapshot";
import {
  getBaseHoleFitBlockingReason,
  type BaseHoleFitViolation,
} from "@/lib/base-hole-construction-plan";
import { createGridBaseHoleConstructionPlan } from "@/lib/base-hole-planning";
import { planGridTrayConstruction } from "@/lib/flat-tray-construction";
import type { BaseHoleConstructionPlan } from "@/lib/base-hole-construction-plan";
import { validateGridBox } from "@/lib/grid-layout-math";
import {
  isCurrentMagnetHoleEditSession, prepareFlatMagnetHoleApplication,
  type ApplyFlatMagnetHoleRequest, type MagnetHoleEditSession,
} from "@/lib/flat-magnet-hole-application";

interface UseTrayModelReturn {
  params: TrayParams;
  updateParam: <K extends keyof TrayParams>(
    key: K,
    value: TrayParams[K],
  ) => void;
  replaceParams: (next: TrayParams) => void;
  resetParams: () => void;
  threeGeometry: THREE.BufferGeometry | null;
  volume: number;
  bodyVolume?: number;
  lidVolume?: number;
  isGenerating: boolean;
  isPreviewStale: boolean;
  transactionRevision: number;
  magnetHoleSession: MagnetHoleEditSession;
  applyMagnetPostHoles: (session: MagnetHoleEditSession, request: ApplyFlatMagnetHoleRequest) => string | undefined;
  canUndo: boolean;
  undo: () => void;
  canRedo: boolean;
  redo: () => void;
  baseHolePlan: BaseHoleConstructionPlan;
  baseHoleFitViolations: readonly BaseHoleFitViolation[];
  baseHoleFitBlockingReason: string | null;
  blockingReason: string | null;
  handleGenerate: () => void;
  handleExportSTL: () => void;
}

function getGridBaseHolePlan(params: TrayParams) {
  return params.baseHoleStructure === "magnet-post-hole" && params.magnetPostHoles
    ? planGridTrayConstruction(params).baseHoles : createGridBaseHoleConstructionPlan(params);
}

export function useTrayModel(): UseTrayModelReturn {
  const {
    params,
    setParams,
    applyChange,
    getParams,
    canUndo,
    undo,
    canRedo,
    redo,
    threeGeometry,
    volume,
    bodyVolume,
    lidVolume,
    isGenerating,
    isPreviewStale,
    transactionRevision,
    sessionEpoch,
    handleGenerate,
    handleExportSTL,
  } = useEditableParams<TrayParams, ModeParamSnapshot<"grid">, undefined>({
    initialState: () => resetGridParamsState(),
    captureSnapshot: (params) => captureModeParamSnapshot("grid", params),
    captureExportContext: () => undefined,
    fingerprintSnapshot: createModelGeometryFingerprint,
    guard: () => trayWorkerService !== null,
    generatePreview: async (snapshot) =>
      generateGridPreview(snapshot.params, trayWorkerService!),
    exportModel: async (snapshot, geometry) => {
      return exportGridModelFiles(
        snapshot,
        geometry,
        trayWorkerService!,
        browserDownloadPort,
      );
    },
    validateSnapshot: (snapshot) => {
      const boxValidation = validateGridBox(snapshot.params);
      return boxValidation.valid
        ? getBaseHoleFitBlockingReason(
            getGridBaseHolePlan(snapshot.params).violations,
          )
        : (boxValidation.blockingReasons[0]?.message ?? "堆叠盒体参数无效");
    },
  });

  const boxValidation = useMemo(() => validateGridBox(params), [params]);
  const baseHolePlan = useMemo(
    () => boxValidation.valid ? getGridBaseHolePlan(params) : createGridBaseHoleConstructionPlan(params),
    [params, boxValidation.valid],
  );
  const baseHoleFitViolations = baseHolePlan.violations;
  const baseHoleFitBlockingReason = getBaseHoleFitBlockingReason(
    baseHoleFitViolations,
  );
  const blockingReason = boxValidation.valid
    ? baseHoleFitBlockingReason
    : (boxValidation.blockingReasons[0]?.message ?? "堆叠盒体参数无效");

  const updateParam = useCallback(
    <K extends keyof TrayParams>(key: K, value: TrayParams[K]) => {
      applyChange((prev) => updateGridParam(prev, key, value));
    },
    [applyChange],
  );
  const applyMagnetPostHoles = useCallback((session: MagnetHoleEditSession, request: ApplyFlatMagnetHoleRequest) => {
    if (!isCurrentMagnetHoleEditSession(session, { epoch: sessionEpoch, revision: transactionRevision })) {
      return "托盘参数已更新，请重新打开磁铁桩孔设计";
    }
    const previous = getParams();
    const result = prepareFlatMagnetHoleApplication({ mode: "grid", params: previous }, request);
    if (result.status === "invalid") return result.message;
    if (result.status === "confirm") return "请确认磁铁桩孔启用范围";
    const candidate = result.candidate;
    if (candidate.mode === "grid" && candidate.params !== previous &&
        applyChange(() => candidate.params).status === "rejected") return "请先结束当前编辑";
    return undefined;
  }, [applyChange, getParams, sessionEpoch, transactionRevision]);

  const replaceParams = useCallback(
    (next: TrayParams) => {
      setParams(replaceGridParamsState(next));
    },
    [setParams],
  );

  const resetParams = useCallback(() => {
    setParams(resetGridParamsState());
  }, [setParams]);

  return {
    params,
    updateParam,
    replaceParams,
    resetParams,
    threeGeometry,
    volume,
    bodyVolume,
    lidVolume,
    isGenerating,
    isPreviewStale,
    transactionRevision,
    magnetHoleSession: { epoch: sessionEpoch, revision: transactionRevision },
    applyMagnetPostHoles,
    canUndo,
    undo,
    canRedo,
    redo,
    baseHolePlan,
    baseHoleFitViolations,
    baseHoleFitBlockingReason,
    blockingReason,
    handleGenerate,
    handleExportSTL,
  };
}

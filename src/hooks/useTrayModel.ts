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
  canUndo: boolean;
  undo: () => void;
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
    canUndo,
    undo,
    threeGeometry,
    volume,
    bodyVolume,
    lidVolume,
    isGenerating,
    isPreviewStale,
    transactionRevision,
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
      await exportGridModelFiles(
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
    canUndo,
    undo,
    baseHolePlan,
    baseHoleFitViolations,
    baseHoleFitBlockingReason,
    blockingReason,
    handleGenerate,
    handleExportSTL,
  };
}

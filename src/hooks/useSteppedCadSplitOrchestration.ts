"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { browserDownloadPort } from "@/lib/download-port";
import { useToast } from "@/hooks/useToast";
import { SteppedSplitSlotError, type DownloadPort, type SteppedWorkerPort } from "@/lib/model-ports";
import type { SteppedSplitPreviewPart } from "@/lib/stepped-model-service";
import {
  captureModeParamSnapshot,
  type ModeParamSnapshot,
} from "@/lib/mode-param-snapshot";
import { trayWorkerService } from "@/lib/worker/worker-service";
import type { SteppedLayoutParams } from "@/types/custom-tray";
import type {
  SteppedContinuousEditIntent,
  SteppedEditIntent,
} from "@/lib/stepped-edit-intent";
import type { ContouredFootprintState } from "@/lib/contoured-footprint-state";
import type { ConstructedSteppedContouredFootprints } from "@/lib/stepped-contoured-footprint";
import { calculateSteppedEffectiveDimensions } from "@/lib/stepped-layout-math";

interface UseSteppedCadSplitOrchestrationOptions {
  params: SteppedLayoutParams;
  contouredFootprintState?: ContouredFootprintState<ConstructedSteppedContouredFootprints>;
  transactionRevision?: number;
  blockingReason: string | null;
  edit: (intent: SteppedEditIntent) => unknown;
  previewEdit: (intent: SteppedContinuousEditIntent) => unknown;
  generateSplitPreview: (
    params: SteppedLayoutParams,
    workerPort: SteppedWorkerPort,
    signal: AbortSignal,
  ) => Promise<SteppedSplitPreviewPart[]>;
  exportSplitParts: (
    snapshot: ModeParamSnapshot<"stepped">,
    workerPort: SteppedWorkerPort,
    downloadPort: DownloadPort,
    effectiveDimensions: ReturnType<typeof calculateSteppedEffectiveDimensions>,
  ) => Promise<string | void>;
}

export interface UseSteppedCadSplitOrchestrationReturn {
  splitPreviewParts: SteppedSplitPreviewPart[] | null;
  splitSlotIssue: SteppedSplitSlotError | null;
  isGeneratingSplitPreview: boolean;
  handleGenerateSplitPreview: () => Promise<void>;
  clearSplitPreview: () => void;
  handleExportSplitParts: () => Promise<void>;
  updateSplitParam: <K extends SteppedSplitParamKey>(
    key: K,
    value: SteppedLayoutParams[K],
  ) => void;
  previewSplitParam: <K extends SteppedSplitParamKey>(
    key: K,
    value: SteppedLayoutParams[K],
  ) => void;
  setSplitGrooveType: (type: SteppedLayoutParams["splitGrooveType"] | "off") => void;
  updateGroupSplitPartTarget: (groupId: string, targetGroupId: string | null) => void;
}

type SteppedSplitParamKey =
  | "enableSplitAssembly"
  | "splitGrooveDepth"
  | "enableSplitRecess"
  | "splitGrooveType"
  | "enableSplitLocators";

function disposeSplitPreviewParts(
  parts: SteppedSplitPreviewPart[] | null,
): void {
  parts?.forEach((part) => part.threeGeometry.dispose());
}

export function useSteppedCadSplitOrchestration(
  options: UseSteppedCadSplitOrchestrationOptions,
): UseSteppedCadSplitOrchestrationReturn {
  const {
    params,
    contouredFootprintState = { status: "inactive" },
    transactionRevision = 0,
    blockingReason,
    edit,
    previewEdit,
    generateSplitPreview,
    exportSplitParts,
  } = options;
  const { toast } = useToast();
  const revisionRef = useRef(transactionRevision);
  const [splitSlotIssue, setSplitSlotIssue] = useState<SteppedSplitSlotError | null>(null);
  const splitPreviewPartsRef =
    useRef<SteppedSplitPreviewPart[] | null>(null);
  const splitPreviewRequestRef = useRef<AbortController | null>(null);
  const [splitPreviewParts, setSplitPreviewParts] = useState<
    SteppedSplitPreviewPart[] | null
  >(null);
  const [isGeneratingSplitPreview, setIsGeneratingSplitPreview] =
    useState(false);
  const updateSplitParam = useCallback(<K extends SteppedSplitParamKey>(
    key: K,
    value: SteppedLayoutParams[K],
  ) => {
    edit({ type: "param.update", key, value } as SteppedEditIntent);
  }, [edit]);
  const previewSplitParam = useCallback(<K extends SteppedSplitParamKey>(
    key: K,
    value: SteppedLayoutParams[K],
  ) => {
    previewEdit({ type: "param.update", key, value } as SteppedContinuousEditIntent);
  }, [previewEdit]);
  const setSplitGrooveType = useCallback((
    type: SteppedLayoutParams["splitGrooveType"] | "off",
  ) => {
    edit({
      type: "params.patch",
      patch: type === "off"
        ? { enableSplitRecess: false }
        : { enableSplitRecess: true, splitGrooveType: type },
    });
  }, [edit]);
  const updateGroupSplitPartTarget = useCallback((
    groupId: string,
    targetGroupId: string | null,
  ) => {
    edit({ type: "group.split-target", groupId, targetGroupId });
  }, [edit]);

  const replaceSplitPreviewParts = useCallback(
    (next: SteppedSplitPreviewPart[] | null) => {
      disposeSplitPreviewParts(splitPreviewPartsRef.current);
      splitPreviewPartsRef.current = next;
      setSplitPreviewParts(next);
    },
    [],
  );

  const clearSplitPreview = useCallback(() => {
    splitPreviewRequestRef.current?.abort();
    setIsGeneratingSplitPreview(false);
    replaceSplitPreviewParts(null);
  }, [replaceSplitPreviewParts]);

  useEffect(
    () => () => {
      splitPreviewRequestRef.current?.abort();
      disposeSplitPreviewParts(splitPreviewPartsRef.current);
      splitPreviewPartsRef.current = null;
    },
    [],
  );

  useLayoutEffect(() => {
    if (revisionRef.current !== transactionRevision) {
      revisionRef.current = transactionRevision;
      setSplitSlotIssue(null);
      clearSplitPreview();
    }
  }, [clearSplitPreview, transactionRevision]);

  const handleGenerateSplitPreview = useCallback(async () => {
    if (!params.enableSplitAssembly) {
      toast("error", "请先启用分件与装配");
      return;
    }
    const workerPort = trayWorkerService as SteppedWorkerPort | null;
    if (!workerPort) {
      toast("error", "当前环境无法使用后台建模服务");
      return;
    }

    const currentParams = params;
    if (blockingReason) {
      toast("error", blockingReason);
      return;
    }
    if (currentParams.groups.length < 2) {
      toast("error", "至少需要两个分组才能预览拆件");
      return;
    }

    splitPreviewRequestRef.current?.abort();
    const controller = new AbortController();
    splitPreviewRequestRef.current = controller;
    setIsGeneratingSplitPreview(true);
    try {
      const parts = await generateSplitPreview(currentParams, workerPort, controller.signal);
      if (controller.signal.aborted || revisionRef.current !== transactionRevision) {
        disposeSplitPreviewParts(parts);
        return;
      }
      setSplitSlotIssue(null);
      replaceSplitPreviewParts(parts);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof SteppedSplitSlotError) setSplitSlotIssue(err);
      else console.error("拆件预览生成失败:", err);
      toast(
        "error",
        `拆件预览失败：${err instanceof Error ? err.message : "未知错误"}`,
      );
    } finally {
      if (!controller.signal.aborted) {
        splitPreviewRequestRef.current = null;
        setIsGeneratingSplitPreview(false);
      }
    }
  }, [
    blockingReason,
    generateSplitPreview,
    params,
    replaceSplitPreviewParts,
    toast,
    transactionRevision,
  ]);

  const handleExportSplitParts = useCallback(async () => {
    if (!params.enableSplitAssembly) {
      toast("error", "请先启用分件与装配");
      return;
    }
    const workerPort = trayWorkerService as SteppedWorkerPort | null;
    if (!workerPort) {
      toast("error", "当前环境无法使用后台建模服务");
      return;
    }

    const currentParams = params;
    if (blockingReason) {
      toast("error", blockingReason);
      return;
    }
    if (currentParams.groups.length < 2) {
      toast("error", "至少需要两个分组才能导出分件");
      return;
    }

    try {
      const warning = await exportSplitParts(
        captureModeParamSnapshot("stepped", currentParams),
        workerPort,
        browserDownloadPort,
        calculateSteppedEffectiveDimensions(currentParams, contouredFootprintState),
      );
      if (revisionRef.current === transactionRevision) setSplitSlotIssue(null);
      if (warning) toast("info", warning);
      else toast("success", "阶梯分件文件已导出");
    } catch (err) {
      const current = revisionRef.current === transactionRevision;
      if (err instanceof SteppedSplitSlotError) {
        if (current) setSplitSlotIssue(err);
      } else {
        console.error("分件导出失败:", err);
      }
      toast("error", `${current ? "" : "先前版本的"}分件导出失败：${err instanceof Error ? err.message : "未知错误"}`);
    }
  }, [
    blockingReason,
    contouredFootprintState,
    exportSplitParts,
    params,
    toast,
    transactionRevision,
  ]);

  return {
    splitPreviewParts,
    splitSlotIssue,
    isGeneratingSplitPreview,
    handleGenerateSplitPreview,
    clearSplitPreview,
    handleExportSplitParts,
    updateSplitParam,
    previewSplitParam,
    setSplitGrooveType,
    updateGroupSplitPartTarget,
  };
}

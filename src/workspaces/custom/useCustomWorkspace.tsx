"use client";

import { useCallback, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { PanelActionSection } from "@/components/PanelActionSection";
import type { MagnetHoleSource } from "@/lib/magnet-hole-summary";
import { useAutoPreview } from "@/hooks/useAutoPreview";
import { useWorkspaceDraftSupport, type WorkspaceDraftActions } from "@/workspaces/shared";
import { useStlExport, modelGenerationAvailability, type AutomaticDraftActionAreaAdapter, type DraftActionResult } from "@/workspaces/draft-action-area";
import { downloadParamFile } from "@/lib/param-download";
import { captureModeParamSnapshot } from "@/lib/mode-param-snapshot";
import type { ModeWorkspace } from "@/workspaces/types";
import { CUSTOM_LAYOUT_DEFAULTS } from "@/lib/custom-config";
import type { CustomLayoutParams } from "@/types/custom-tray";
import type { useCustomLayout } from "@/hooks/useCustomLayout";
import type { ModeInteractionState } from "@/hooks/useModeInteractionState";
import { MagnetPostHoleWorkspaceTool } from "@/workspaces/MagnetPostHoleWorkspaceTool";

const CustomPanel = dynamic(() => import("@/components/CustomPanel"), {
  ssr: false,
});
const MagnetPatternEditor = dynamic(() => import("@/components/MagnetPatternEditor"), {
  ssr: false,
});

interface UseCustomWorkspaceOptions {
  internalMagnetHoleTools?: boolean;
  model: ReturnType<typeof useCustomLayout>;
  interactionState: ModeInteractionState;
  onRequestParamImport: (file: File) => Promise<DraftActionResult>;
  onRequestReset: () => void;
  onRequestDraftLoad: Parameters<
    typeof useWorkspaceDraftSupport<"custom">
  >[0]["requestDraftLoad"];
}

interface CustomDraftActionAreaProps {
  magnetHoles: MagnetHoleSource;
  params: CustomLayoutParams;
  isGenerating: boolean;
  needsPreview: boolean;
  isPreviewStale: boolean;
  blockingReason: string | null;
  onGenerate: () => void;
  onCancelGeneration: () => void;
  stl: ReturnType<typeof useStlExport>;
  onReset: () => void;
  onRequestParamImport: (file: File) => Promise<DraftActionResult>;
  draftActions: WorkspaceDraftActions;
}

function CustomDraftActionArea({
  magnetHoles,
  params,
  isGenerating,
  needsPreview,
  isPreviewStale,
  blockingReason,
  onGenerate,
  onCancelGeneration,
  stl,
  onReset,
  onRequestParamImport,
  draftActions,
}: CustomDraftActionAreaProps) {
  const [autoPreview, setAutoPreview] = useState(false);

  useAutoPreview(params, {
    enabled: autoPreview && needsPreview,
    isGenerating,
    isBlocked: Boolean(blockingReason),
    onGenerate,
  });

  const adapter = useMemo<AutomaticDraftActionAreaAdapter>(() => ({
    kind: "automatic",
    state: {
      currentDraftId: draftActions.currentDraftId,
      hasUnsavedChanges: draftActions.hasUnsavedChanges,
      stale: isPreviewStale,
      generate: modelGenerationAvailability(isGenerating, blockingReason),
      exportWhole: stl.availability(blockingReason),
      preview: { kind: "automatic", enabled: autoPreview },
    },
    async perform(intent) {
      try {
        switch (intent.type) {
          case "generate": onGenerate(); break;
          case "cancel-generation": onCancelGeneration(); break;
          case "export-whole": await stl.run(); break;
          case "save-draft": draftActions.onSaveDraft(); break;
          case "open-drafts": draftActions.onOpenDraftDialog(); break;
          case "export-params": downloadParamFile(captureModeParamSnapshot("custom", params)); break;
          case "import-params": return onRequestParamImport(intent.file);
          case "reset": onReset(); break;
          case "set-auto-preview": setAutoPreview(intent.enabled); break;
        }
        return { status: "success" };
      } catch (error) {
        return { status: "error", message: `操作失败：${error instanceof Error ? error.message : "未知错误"}` };
      }
    },
  }), [autoPreview, blockingReason, draftActions, isGenerating, isPreviewStale, onCancelGeneration, stl, onGenerate, onRequestParamImport, onReset, params]);

  return <PanelActionSection adapter={adapter} stepSnapshot={{ mode: "custom", params }} magnetHoles={magnetHoles} />;
}

export function useCustomWorkspace({
  internalMagnetHoleTools,
  model,
  interactionState,
  onRequestParamImport,
  onRequestReset,
  onRequestDraftLoad,
}: UseCustomWorkspaceOptions): ModeWorkspace<"custom"> {
  const blockingReason = model.blockingReason ?? model.baseHoleFitBlockingReason ?? null;
  const persistedParams = model.persistedParams ?? model.params;
  const [patternTarget, setPatternTarget] = useState<string[] | null>(null);
  const closePatterns = useCallback(() => setPatternTarget(null), []);
  const cancelContinuousEdit = model.cancelContinuousEdit;
  const openPatterns = useCallback((fromSelection: boolean) => {
    cancelContinuousEdit();
    setPatternTarget(fromSelection ? [...interactionState.selectedSlotIds] : []);
  }, [interactionState.selectedSlotIds, cancelContinuousEdit]);
  const {
    draftActions,
    overlays,
    clearDraftBinding,
    prepareDraftLoad,
    commitLoadedDraftBinding,
  } =
    useWorkspaceDraftSupport({
      mode: "custom",
      params: persistedParams,
      requestDraftLoad: onRequestDraftLoad,
    });

  const resetWorkspace = useCallback(() => {
    closePatterns();
    model.setParams(CUSTOM_LAYOUT_DEFAULTS);
    clearDraftBinding();
  }, [clearDraftBinding, closePatterns, model]);

  const importIntoWorkspace = useCallback((params: CustomLayoutParams) => {
    closePatterns();
    model.setParams(params);
    clearDraftBinding();
  }, [clearDraftBinding, closePatterns, model]);

  const stl = useStlExport(model.transactionRevision, model.handleExportSTL);
  const needsPreview = !model.threeGeometry || model.isPreviewStale;
  const actions = useMemo(
    () => (
      <CustomDraftActionArea
        magnetHoles={{ mode: "custom", slotCount: persistedParams.slots.length,
          plan: model.baseHolePlan, hollowing: model.committedBottomHollowing }}
        params={persistedParams}
        isGenerating={model.isGenerating}
        needsPreview={needsPreview}
        isPreviewStale={model.isPreviewStale}
        blockingReason={blockingReason}
        onGenerate={model.handleGenerate}
        onCancelGeneration={model.cancelGeneration}
        stl={stl}
        onReset={onRequestReset}
        onRequestParamImport={onRequestParamImport}
        draftActions={draftActions}
      />
    ),
    [
      draftActions,
      model.baseHolePlan,
      model.committedBottomHollowing,
      stl,
      model.handleGenerate,
      model.cancelGeneration,
      blockingReason,
      model.isGenerating,
      needsPreview,
      model.isPreviewStale,
      persistedParams,
      onRequestParamImport,
      onRequestReset,
    ],
  );

  const panel = useMemo(
    () => (
      <CustomPanel
        params={model.params}
        effectiveDimensions={model.effectiveDimensions}
        cornerWarning={model.cornerIssues?.message}
        actions={actions}
        magnetPostHoleTool={internalMagnetHoleTools ?
          <MagnetPostHoleWorkspaceTool snapshot={{ mode: "custom", params: persistedParams }}
            session={model.magnetHoleSession} apply={model.applyMagnetPostHoles}
            selectedIds={interactionState.selectedSlotIds} endEditing={cancelContinuousEdit} />
          : undefined}
        hollowingMagnetPostHoleTool={internalMagnetHoleTools ?
          <MagnetPostHoleWorkspaceTool hollowing snapshot={{ mode: "custom", params: persistedParams }}
            session={model.magnetHoleSession} apply={model.applyMagnetPostHoles}
            selectedIds={interactionState.selectedSlotIds} endEditing={cancelContinuousEdit} />
          : undefined}
        updateParam={model.updateParam}
        onAddSlot={model.addSlot}
        isGenerating={model.isGenerating}
        isPreviewStale={model.isPreviewStale}
        volume={model.volume}
        bodyVolume={model.bodyVolume}
        lidVolume={model.lidVolume}
        contouredFootprintState={model.contouredFootprintState}
        baseHoleFitViolations={model.baseHoleFitViolations}
        baseHolePlan={model.baseHolePlan}
        selectedSlotIds={interactionState.selectedSlotIds}
        onExpandBoxToFit={model.expandBoxToFit}
        bottomHollowingLayout={model.bottomHollowingLayout}
        onOpenMagnetPatterns={openPatterns}
        onSetBottomHollowingEnabled={model.setBottomHollowingEnabled}
        onUpdateBottomHollowingParam={model.updateBottomHollowingParam}
        onUpdateBottomHollowingParamLive={model.updateBottomHollowingParamLive}
        onBeginContinuousEdit={model.beginContinuousEdit}
        onCommitContinuousEdit={model.commitContinuousEdit}
        onCancelContinuousEdit={model.cancelContinuousEdit}
        sessionEpoch={model.magnetHoleSession?.epoch}
      />
    ),
    [actions, cancelContinuousEdit, internalMagnetHoleTools, interactionState.selectedSlotIds, model, openPatterns, persistedParams],
  );

  return {
    mode: "custom",
    panel,
    overlays: <>
      {overlays}
      {patternTarget && <MagnetPatternEditor model={model} slotIds={patternTarget} onClose={closePatterns} />}
    </>,
    replacementTarget: {
      mode: "custom",
      currentDraftId: draftActions.currentDraftId,
      hasUnsavedChanges: draftActions.hasUnsavedChanges,
      paramsRevision: model.transactionRevision ?? 0,
      prepareDraftLoad,
      commitReset: resetWorkspace,
      commitImport: importIntoWorkspace,
      commitDraftLoad: (prepared) => {
        closePatterns();
        model.setParams(prepared.snapshot.params);
        interactionState.resetInteractionState();
        commitLoadedDraftBinding(prepared);
      },
    },
  };
}

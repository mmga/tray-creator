"use client";

import { useCallback, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { PanelActionSection } from "@/components/PanelActionSection";
import type { MagnetHoleSource } from "@/lib/magnet-hole-summary";
import { getGridSlotCount } from "@/lib/grid-layout-math";
import { useAutoPreview } from "@/hooks/useAutoPreview";
import { useWorkspaceDraftSupport, type WorkspaceDraftActions } from "@/workspaces/shared";
import { useStlExport, modelGenerationAvailability, type AutomaticDraftActionAreaAdapter, type DraftActionResult } from "@/workspaces/draft-action-area";
import { downloadParamFile } from "@/lib/param-download";
import { captureModeParamSnapshot } from "@/lib/mode-param-snapshot";
import type { ModeWorkspace } from "@/workspaces/types";
import type { TrayParams } from "@/types/tray";
import type { useTrayModel } from "@/hooks/useTrayModel";
import { MagnetPostHoleWorkspaceTool } from "@/workspaces/MagnetPostHoleWorkspaceTool";

const ParameterPanel = dynamic(() => import("@/components/ParameterPanel"), {
  ssr: false,
});

interface UseGridWorkspaceOptions {
  internalMagnetHoleTools?: boolean;
  model: ReturnType<typeof useTrayModel>;
  onRequestParamImport: (file: File) => Promise<DraftActionResult>;
  onRequestReset: () => void;
  onRequestDraftLoad: Parameters<
    typeof useWorkspaceDraftSupport<"grid">
  >[0]["requestDraftLoad"];
}

interface GridDraftActionAreaProps {
  magnetHoles: MagnetHoleSource;
  params: TrayParams;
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

function GridDraftActionArea({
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
}: GridDraftActionAreaProps) {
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
          case "export-params": downloadParamFile(captureModeParamSnapshot("grid", params)); break;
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

  return <PanelActionSection adapter={adapter} stepSnapshot={{ mode: "grid", params }} magnetHoles={magnetHoles} />;
}

export function useGridWorkspace({
  internalMagnetHoleTools,
  model,
  onRequestParamImport,
  onRequestReset,
  onRequestDraftLoad,
}: UseGridWorkspaceOptions): ModeWorkspace<"grid"> {
  const blockingReason = model.blockingReason ?? model.baseHoleFitBlockingReason ?? null;
  const {
    draftActions,
    overlays,
    clearDraftBinding,
    prepareDraftLoad,
    commitLoadedDraftBinding,
  } =
    useWorkspaceDraftSupport({
      mode: "grid",
      params: model.params,
      requestDraftLoad: onRequestDraftLoad,
    });

  const resetWorkspace = useCallback(() => {
    model.resetParams();
    clearDraftBinding();
  }, [clearDraftBinding, model]);

  const importIntoWorkspace = useCallback((params: TrayParams) => {
    model.replaceParams(params);
    clearDraftBinding();
  }, [clearDraftBinding, model]);

  const stl = useStlExport(model.transactionRevision, model.handleExportSTL);
  const needsPreview = !model.threeGeometry || model.isPreviewStale;
  const actions = useMemo(
    () => (
      <GridDraftActionArea
        magnetHoles={{ mode: "grid", plan: model.baseHolePlan, slotCount: getGridSlotCount(model.params) }}
        params={model.params}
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
      stl,
      model.handleGenerate,
      model.cancelGeneration,
      blockingReason,
      model.isGenerating,
      needsPreview,
      model.isPreviewStale,
      model.params,
      onRequestParamImport,
      onRequestReset,
    ],
  );

  const { params: viewParams, baseHolePlan: viewPlan } = model.working ?? model;
  const panel = useMemo(
    () => (
      <ParameterPanel
        params={viewParams}
        continuous={model.continuous}
        updateParam={model.updateParam}
        history={{ undo: model.undo, canUndo: model.canUndo, redo: model.redo, canRedo: model.canRedo }}
        actions={actions}
        magnetPostHoleTool={internalMagnetHoleTools ?
          <MagnetPostHoleWorkspaceTool snapshot={{ mode: "grid", params: model.params }}
            session={model.magnetHoleSession} apply={model.applyMagnetPostHoles} />
          : undefined}
        isGenerating={model.isGenerating}
        isPreviewStale={model.isPreviewStale}
        volume={model.volume}
        bodyVolume={model.bodyVolume}
        lidVolume={model.lidVolume}
        baseHoleFitViolations={viewPlan?.violations ?? model.baseHoleFitViolations}
        baseHolePlan={viewPlan}
        sessionEpoch={model.magnetHoleSession?.epoch}
      />
    ),
    [
      actions,
      internalMagnetHoleTools,
      model.magnetHoleSession,
      model.applyMagnetPostHoles,
      model.isGenerating,
      model.isPreviewStale,
      model.params,
      model.updateParam,
      model.undo,
      model.canUndo,
      model.redo,
      model.canRedo,
      model.volume,
      model.bodyVolume,
      model.lidVolume,
      viewParams,
      viewPlan,
      model.baseHoleFitViolations,
      model.continuous,
    ],
  );

  return {
    mode: "grid",
    panel,
    overlays,
    replacementTarget: {
      mode: "grid",
      currentDraftId: draftActions.currentDraftId,
      hasUnsavedChanges: draftActions.hasUnsavedChanges,
      paramsRevision: model.transactionRevision ?? 0,
      prepareDraftLoad,
      commitReset: resetWorkspace,
      commitImport: importIntoWorkspace,
      commitDraftLoad: (prepared) => {
        model.replaceParams(prepared.snapshot.params);
        commitLoadedDraftBinding(prepared);
      },
    },
  };
}

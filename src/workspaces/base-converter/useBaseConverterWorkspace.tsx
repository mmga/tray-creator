"use client";

import { useCallback, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { PanelActionSection } from "@/components/PanelActionSection";
import { useAutoPreview } from "@/hooks/useAutoPreview";
import type { useBaseConverter } from "@/hooks/useBaseConverter";
import { downloadParamFile } from "@/lib/param-download";
import { captureModeParamSnapshot } from "@/lib/mode-param-snapshot";
import type { BaseConverterParams } from "@/types/custom-tray";
import { normalizeBaseConverterParams, validateBaseConverterParams } from "@/lib/base-converter-config";
import {
  useStlExport,
  modelGenerationAvailability,
  type AutomaticDraftActionAreaAdapter,
  type DraftActionResult,
} from "@/workspaces/draft-action-area";
import {
  useWorkspaceDraftSupport,
  type WorkspaceDraftActions,
} from "@/workspaces/shared";
import type { ModeWorkspace } from "@/workspaces/types";
import { useToast } from "@/hooks/useToast";
import { MagnetHoleTargetTool } from "@/workspaces/MagnetPostHoleWorkspaceTool";
import { getBaseConverterMagnetTarget } from "@/lib/base-converter-model";
import {
  getBaseConverterBlockingReason, getBaseConverterMagnetHoleLayout, prepareBaseConverterMagnetHoleApplication,
} from "@/lib/base-converter-magnet-hole-application";
import { getMagnetPatternForTarget } from "@/lib/magnet-post-hole-layout";

const BaseConverterPanel = dynamic(
  () => import("@/components/BaseConverterPanel"),
  { ssr: false },
);

interface BaseConverterActionAreaProps {
  params: BaseConverterParams;
  isGenerating: boolean;
  needsPreview: boolean;
  onGenerate: () => void;
  onCancelGeneration: () => void;
  stl: ReturnType<typeof useStlExport>;
  onReset: () => void;
  onRequestParamImport: (file: File) => Promise<DraftActionResult>;
  draftActions: WorkspaceDraftActions;
}

function BaseConverterActionArea({
  params,
  isGenerating,
  needsPreview,
  onGenerate,
  onCancelGeneration,
  stl,
  onReset,
  onRequestParamImport,
  draftActions,
}: BaseConverterActionAreaProps) {
  const [autoPreview, setAutoPreview] = useState(true);
  const blockingReason = useMemo(() => getBaseConverterBlockingReason(params), [params]);
  useAutoPreview(params, {
    enabled: autoPreview && needsPreview,
    isGenerating,
    isBlocked: blockingReason !== null,
    onGenerate,
    delayMs: 300,
  });

  const adapter = useMemo<AutomaticDraftActionAreaAdapter>(() => ({
    kind: "automatic",
    state: {
      currentDraftId: draftActions.currentDraftId,
      hasUnsavedChanges: draftActions.hasUnsavedChanges,
      stale: false,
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
          case "export-params": downloadParamFile(captureModeParamSnapshot("base-converter", params)); break;
          case "import-params": return onRequestParamImport(intent.file);
          case "reset": onReset(); break;
          case "set-auto-preview": setAutoPreview(intent.enabled); break;
        }
        return { status: "success" };
      } catch (error) {
        return {
          status: "error",
          message: `操作失败：${error instanceof Error ? error.message : "未知错误"}`,
        };
      }
    },
  }), [autoPreview, blockingReason, draftActions, isGenerating, onCancelGeneration, stl, onGenerate, onRequestParamImport, onReset, params]);

  return <PanelActionSection adapter={adapter} magnetHoles={{ mode: "base-converter", params }} />;
}

function BaseConverterMagnetHoleTool({ model }: { model: ReturnType<typeof useBaseConverter> }) {
  const { toast } = useToast();
  const params = normalizeBaseConverterParams(model.params);
  const validationError = validateBaseConverterParams(params);
  const target = validationError ? null : getBaseConverterMagnetTarget(params);
  const layout = getBaseConverterMagnetHoleLayout(params);
  const pattern = target && getMagnetPatternForTarget(layout, target.id);

  return <section className="space-y-2 rounded-sm border p-3">
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={params.magnetPostHolesEnabled === true}
        disabled={!params.magnetPostHolesEnabled && !pattern?.holes.length}
        onChange={(event) => {
          model.cancelContinuousEdit();
          const error = model.setMagnetPostHolesEnabled(event.target.checked);
          if (error) toast("error", error);
        }} />
      启用磁铁桩孔
    </label>
    {target && pattern && <>
      <p className="text-xs text-muted-foreground">当前底盘已设计 {pattern.holes.length} 个孔</p>
    <MagnetHoleTargetTool key={target.id} singlePart
      targets={[{ id: target.id, label: "当前底盘", pattern, defaultPattern: layout.defaultPattern, reference: target }]}
      session={model.magnetHoleSession} endEditing={model.cancelContinuousEdit}
      apply={model.applyMagnetPostHoles}
      preview={(request) => prepareBaseConverterMagnetHoleApplication(params, request)}
      />
    </>}
  </section>;
}

interface UseBaseConverterWorkspaceOptions {
  model: ReturnType<typeof useBaseConverter>;
  onRequestParamImport: (file: File) => Promise<DraftActionResult>;
  onRequestReset: () => void;
  onRequestDraftLoad: Parameters<
    typeof useWorkspaceDraftSupport<"base-converter">
  >[0]["requestDraftLoad"];
}

export function useBaseConverterWorkspace({
  model,
  onRequestParamImport,
  onRequestReset,
  onRequestDraftLoad,
}: UseBaseConverterWorkspaceOptions): ModeWorkspace<"base-converter"> {
  const {
    draftActions,
    overlays,
    clearDraftBinding,
    prepareDraftLoad,
    commitLoadedDraftBinding,
  } =
    useWorkspaceDraftSupport({
      mode: "base-converter",
      params: model.params,
      requestDraftLoad: onRequestDraftLoad,
    });
  const resetWorkspace = useCallback(() => {
    model.resetParams();
    clearDraftBinding();
  }, [clearDraftBinding, model]);
  const importIntoWorkspace = useCallback((params: BaseConverterParams) => {
    model.replaceParams(params);
    clearDraftBinding();
  }, [clearDraftBinding, model]);

  const stl = useStlExport(model.transactionRevision, model.handleExportSTL);
  const needsPreview = !model.threeGeometry || model.isPreviewStale;
  const actions = useMemo(() => (
    <BaseConverterActionArea
      params={model.params}
      isGenerating={model.isGenerating}
      needsPreview={needsPreview}
      onGenerate={model.handleGenerate}
      onCancelGeneration={model.cancelGeneration}
      stl={stl}
      onReset={onRequestReset}
      onRequestParamImport={onRequestParamImport}
      draftActions={draftActions}
    />
  ), [draftActions, model.cancelGeneration, stl, model.handleGenerate, model.isGenerating, model.params, needsPreview, onRequestParamImport, onRequestReset]);

  const panel = (
    <BaseConverterPanel
      params={model.viewParams}
      updateParam={model.updateParam}
      updateParams={model.updateParams}
      beginContinuousEdit={model.beginContinuousEdit}
      previewParam={model.previewParam}
      commitContinuousEdit={model.commitContinuousEdit}
      cancelContinuousEdit={model.cancelContinuousEdit}
      undo={model.undo}
      canUndo={model.canUndo}
      actions={actions}
      magnetPostHoleTool={<BaseConverterMagnetHoleTool model={model} />}
      isGenerating={model.isGenerating}
      isPreviewStale={model.isPreviewStale}
      volume={model.volume}
      sessionEpoch={model.magnetHoleSession?.epoch}
    />
  );

  return {
    mode: "base-converter",
    panel,
    overlays,
    replacementTarget: {
      mode: "base-converter",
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

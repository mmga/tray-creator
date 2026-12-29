"use client";

import { useCallback, useMemo } from "react";
import dynamic from "next/dynamic";
import { PanelActionSection } from "@/components/PanelActionSection";
import type { ModeInteractionState } from "@/hooks/useModeInteractionState";
import type { UseStorageSteppedReturn } from "@/hooks/useStorageStepped";
import { useWorkspaceDraftSupport } from "@/workspaces/shared";
import type { ModeWorkspace } from "@/workspaces/types";
import {
  useStlExport,
  modelGenerationAvailability,
  type StorageSteppedDraftActionAreaAdapter,
  type DraftActionResult,
} from "@/workspaces/draft-action-area";
import {
  createDefaultStorageSteppedParams,
  storageSteppedTrayPartId,
} from "@/lib/storage-stepped-config";
import { downloadParamFile } from "@/lib/param-download";
import { captureModeParamSnapshot } from "@/lib/mode-param-snapshot";
import type { StorageSteppedParams } from "@/types/storage-stepped";
import { MagnetHoleTargetTool, magnetTargetsForFreeSlots } from "@/workspaces/MagnetPostHoleWorkspaceTool";
import { migrateLegacyMagnetPostHoles } from "@/lib/magnet-post-hole-migration";
import { prepareStorageMagnetHoleApplication } from "@/lib/stepped-magnet-hole-application";

const StorageSteppedPanel = dynamic(
  () => import("@/components/StorageSteppedPanel").then((mod) => mod.StorageSteppedPanel),
  { ssr: false },
);

export type StorageSteppedWorkspaceModel = UseStorageSteppedReturn;

interface UseStorageSteppedWorkspaceOptions {
  internalMagnetHoleTools?: boolean;
  model: StorageSteppedWorkspaceModel;
  interactionState: ModeInteractionState;
  onRequestParamImport: (file: File) => Promise<DraftActionResult>;
  onRequestReset: () => void;
  onRequestDraftLoad: Parameters<
    typeof useWorkspaceDraftSupport<"storage-stepped">
  >[0]["requestDraftLoad"];
}

export function useStorageSteppedWorkspace({
  internalMagnetHoleTools,
  model,
  interactionState,
  onRequestParamImport,
  onRequestReset,
  onRequestDraftLoad,
}: UseStorageSteppedWorkspaceOptions): ModeWorkspace<"storage-stepped"> {
  const { selectedSlotIds, resetInteractionState } = interactionState;
  const {
    draftActions,
    overlays,
    clearDraftBinding,
    prepareDraftLoad,
    commitLoadedDraftBinding,
  } = useWorkspaceDraftSupport({
    mode: "storage-stepped",
    params: model.persistedParams,
    requestDraftLoad: onRequestDraftLoad,
  });

  const resetWorkspace = useCallback(() => {
    model.setParams(createDefaultStorageSteppedParams());
    resetInteractionState();
    clearDraftBinding();
  }, [clearDraftBinding, model, resetInteractionState]);

  const importIntoWorkspace = useCallback((params: StorageSteppedParams) => {
    model.setParams(params);
    resetInteractionState();
    clearDraftBinding();
  }, [clearDraftBinding, model, resetInteractionState]);

  const currentTrayPartId = storageSteppedTrayPartId(model.currentStepIndex);
  const body = useStlExport(model.transactionRevision, model.handleExportBody);
  const tray = useStlExport(model.transactionRevision, model.handleExportCurrentTray, currentTrayPartId);
  const all = useStlExport(model.transactionRevision, model.handleExportAll);
  const actions = useMemo(() => {
    const adapter: StorageSteppedDraftActionAreaAdapter = {
      kind: "storage-stepped",
      state: {
        currentDraftId: draftActions.currentDraftId,
        hasUnsavedChanges: draftActions.hasUnsavedChanges,
        stale: model.isPreviewStale,
        // 单个托盘非法不阻断主体与其他托盘的生成；参数级错误通过主体阻断原因体现。
        generate: modelGenerationAvailability(
          model.isGenerating,
          model.getPartBlockingReason("body"),
        ),
        exportWhole: all.availability(model.blockingReason),
        exportBody: body.availability(model.getPartBlockingReason("body")),
        exportTray: tray.availability(model.getPartBlockingReason(currentTrayPartId)),
        exportAll: all.availability(model.blockingReason),
        preview: { kind: "manual" },
      },
      async perform(intent) {
        try {
          switch (intent.type) {
            case "generate":
              await model.handleGenerate();
              break;
            case "cancel-generation":
              model.cancelGeneration();
              break;
            case "export-whole":
            case "export-all":
              await all.run();
              break;
            case "export-body":
              await body.run();
              break;
            case "export-tray":
              await tray.run();
              break;
            case "save-draft":
              draftActions.onSaveDraft();
              break;
            case "open-drafts":
              draftActions.onOpenDraftDialog();
              break;
            case "export-params":
              downloadParamFile(
                captureModeParamSnapshot("storage-stepped", model.persistedParams),
                "storage-stepped-params.json",
              );
              break;
            case "import-params":
              return onRequestParamImport(intent.file);
            case "reset":
              onRequestReset();
              break;
          }
          return { status: "success" };
        } catch (error) {
          return {
            status: "error",
            message: `操作失败：${error instanceof Error ? error.message : "未知错误"}`,
          };
        }
      },
    };
    return <PanelActionSection adapter={adapter} magnetHoles={{ mode: "storage-stepped", params: model.persistedParams }} />;
  }, [body, tray, all, currentTrayPartId, draftActions, model, onRequestParamImport, onRequestReset]);

  const panel = useMemo(
    () => (
      <StorageSteppedPanel
        magnetPostHoleTool={internalMagnetHoleTools ? <MagnetHoleTargetTool key={model.currentStepIndex}
          targets={magnetTargetsForFreeSlots(model.currentTray.slots,
            model.currentTray.magnetPostHoles ?? migrateLegacyMagnetPostHoles(model.currentTray))}
          session={model.magnetHoleSession} selectedIds={selectedSlotIds} endEditing={model.cancelContinuousEdit}
          apply={(session, request) => model.applyMagnetPostHoles(model.currentStepIndex, session, request)}
          preview={(request) => prepareStorageMagnetHoleApplication(model.persistedParams, model.currentStepIndex, request)}
        /> : undefined}
        model={model}
        selectedSlotIds={selectedSlotIds}
        actions={actions}
        sessionEpoch={model.magnetHoleSession?.epoch}
      />
    ),
    [actions, internalMagnetHoleTools, model, selectedSlotIds],
  );

  return {
    mode: "storage-stepped",
    panel,
    overlays,
    replacementTarget: {
      mode: "storage-stepped",
      currentDraftId: draftActions.currentDraftId,
      hasUnsavedChanges: draftActions.hasUnsavedChanges,
      paramsRevision: model.transactionRevision,
      prepareDraftLoad,
      commitReset: resetWorkspace,
      commitImport: importIntoWorkspace,
      commitDraftLoad: (prepared) => {
        model.setParams(prepared.snapshot.params);
        resetInteractionState();
        commitLoadedDraftBinding(prepared);
      },
    },
  };
}

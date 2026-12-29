"use client";

import { useCallback, useEffect, useMemo } from "react";
import dynamic from "next/dynamic";
import { PanelActionSection } from "@/components/PanelActionSection";
import { Button } from "@/components/ui/button";
import { findCoveredSteppedSlots } from "@/lib/stepped-cad-feature-graph";
import type { ModeInteractionState } from "@/hooks/useModeInteractionState";
import { useWorkspaceDraftSupport } from "@/workspaces/shared";
import type { ModeWorkspace } from "@/workspaces/types";
import { STEPPED_LAYOUT_DEFAULTS } from "@/lib/stepped-config";
import type { SteppedLayoutParams } from "@/types/custom-tray";
import type { SteppedWorkspaceModel } from "@/hooks/useSteppedLayout";
import { MagnetHoleTargetTool, magnetTargetsForFreeSlots } from "@/workspaces/MagnetPostHoleWorkspaceTool";
import { migrateLegacyMagnetPostHoles } from "@/lib/magnet-post-hole-migration";
import { prepareSteppedMagnetHoleApplication } from "@/lib/stepped-magnet-hole-application";
import { downloadParamFile } from "@/lib/param-download";
import { captureModeParamSnapshot } from "@/lib/mode-param-snapshot";
import { useStlExport, modelGenerationAvailability, type DraftActionResult, type SteppedDraftActionAreaAdapter } from "@/workspaces/draft-action-area";

const SteppedLayoutPanel = dynamic(() =>
  import("@/components/SteppedPanel").then((mod) => mod.SteppedLayoutPanel), {
  ssr: false,
});

interface UseSteppedWorkspaceOptions {
  internalMagnetHoleTools?: boolean;
  model: SteppedWorkspaceModel;
  interactionState: ModeInteractionState;
  onRequestParamImport: (file: File) => Promise<DraftActionResult>;
  onRequestReset: () => void;
  onLocateSlots: (ids: string[]) => void;
  onRequestDraftLoad: Parameters<
    typeof useWorkspaceDraftSupport<"stepped">
  >[0]["requestDraftLoad"];
}

export function useSteppedWorkspace({
  internalMagnetHoleTools,
  model,
  interactionState,
  onRequestParamImport,
  onRequestReset,
  onLocateSlots,
  onRequestDraftLoad,
}: UseSteppedWorkspaceOptions): ModeWorkspace<"stepped"> {
  const {
    selectedSlotIds,
    previewGroupId,
    setPreviewGroupId,
    activeSteppedGroupId,
    setActiveSteppedGroupId,
    resetInteractionState,
  } = interactionState;
  const persistedParams = model.persistedParams ?? model.params;
  const covered = useMemo(
    () => findCoveredSteppedSlots(persistedParams, model.contouredFootprintState),
    [persistedParams, model.contouredFootprintState],
  );
  useEffect(() => {
    if (
      activeSteppedGroupId === null ||
      !persistedParams.groups.some((group) => group.id === activeSteppedGroupId)
    ) {
      setActiveSteppedGroupId(persistedParams.groups[0]?.id ?? null);
    }
  }, [activeSteppedGroupId, persistedParams.groups, setActiveSteppedGroupId]);
  const {
    draftActions,
    overlays,
    clearDraftBinding,
    prepareDraftLoad,
    commitLoadedDraftBinding,
  } =
    useWorkspaceDraftSupport({
      mode: "stepped",
      params: persistedParams,
      requestDraftLoad: onRequestDraftLoad,
    });

  const resetWorkspace = useCallback(() => {
    model.setParams(STEPPED_LAYOUT_DEFAULTS);
    resetInteractionState();
    clearDraftBinding();
  }, [clearDraftBinding, model, resetInteractionState]);

  const importIntoWorkspace = useCallback((params: SteppedLayoutParams) => {
    model.setParams(params);
    resetInteractionState();
    clearDraftBinding();
  }, [clearDraftBinding, model, resetInteractionState]);

  const whole = useStlExport(model.transactionRevision, model.handleExportSTL);
  const split = useStlExport(model.transactionRevision, model.handleExportSplitParts);
  const actions = useMemo(
    () => {
      const canExportSplit = persistedParams.enableSplitAssembly && persistedParams.groups.length >= 2 && persistedParams.slots.length > 0;
      const adapter: SteppedDraftActionAreaAdapter = {
        kind: "stepped",
        state: {
          currentDraftId: draftActions.currentDraftId,
          hasUnsavedChanges: draftActions.hasUnsavedChanges,
          stale: model.isPreviewStale,
          generate: modelGenerationAvailability(model.isGenerating, model.blockingReason),
          exportWhole: whole.availability(model.blockingReason),
          exportSplit: split.availability(model.blockingReason ?? (canExportSplit
            ? null
            : persistedParams.enableSplitAssembly ? "至少需要两个分组且存在凹槽" : "请先启用分件与装配")),
          preview: { kind: "manual" },
        },
        async perform(intent) {
          try {
            switch (intent.type) {
              case "generate": model.handleGenerate(); break;
              case "cancel-generation": model.cancelGeneration(); break;
              case "export-whole": await whole.run(); break;
              case "export-split": await split.run(); break;
              case "save-draft": draftActions.onSaveDraft(); break;
              case "open-drafts": draftActions.onOpenDraftDialog(); break;
              case "export-params": downloadParamFile(captureModeParamSnapshot("stepped", persistedParams)); break;
              case "import-params": return onRequestParamImport(intent.file);
              case "reset": onRequestReset(); break;
            }
            return { status: "success" };
          } catch (error) {
            return { status: "error", message: `操作失败：${error instanceof Error ? error.message : "未知错误"}` };
          }
        },
      };
      const full = covered.filter(slot => slot.fullyCovered).length;
      const issues = model.slotIssues;
      const splitIssue = model.splitSlotIssue;
      const slotIndex = splitIssue ? persistedParams.slots.findIndex(slot => slot.id === splitIssue.slotId) : -1;
      return <>
        {splitIssue && slotIndex >= 0 && (
          <div className="mb-2 flex items-center justify-between gap-1 text-xs text-red-400">
            <span>{splitIssue.message}</span>
            <Button type="button" size="xs" variant="link" className="shrink-0 underline"
              onClick={() => onLocateSlots([splitIssue.slotId])}>选中槽位 {slotIndex + 1}</Button>
          </div>
        )}
        {issues && (issues.missing.length > 0 || issues.clipped.length > 0) && (
          <div className="mb-2 flex items-center justify-between gap-1 text-xs">
            <span>{issues.clipped.length > 0 ? `${issues.clipped.length} 个凹槽切穿侧边，请检查` : "凹槽在所属层以外"}</span>
            <Button type="button" size="xs" variant="link" className="shrink-0 underline"
              onClick={() => onLocateSlots([...issues.missing, ...issues.clipped])}>选中越界槽</Button>
          </div>
        )}
        {issues && issues.floating.length > 0 && (
          <Button type="button" size="xs" variant="link" className="underline"
            onClick={() => onLocateSlots(issues.floating)}>选中悬空槽</Button>
        )}
        {covered.length > 0 && (
          <div role="status" className="mb-2 rounded-md bg-amber-50 px-2 py-1.5 text-xs text-amber-950 dark:bg-amber-950 dark:text-amber-100">
            <div>上层完全遮挡 {full} 个槽口，部分遮挡 {covered.length - full} 个</div>
            <div className="flex items-center justify-between gap-1">
              请检查上层分组或槽位
              <Button type="button" size="xs" variant="link" className="text-inherit underline"
                onClick={() => onLocateSlots(covered.map(slot => slot.id))}>选中被挡槽</Button>
            </div>
          </div>
        )}
        <PanelActionSection adapter={adapter} magnetHoles={{
          mode: "stepped", slotCount: persistedParams.slots.length, plan: model.baseHolePlan,
        }} />
      </>;
    },
    [whole, split, covered, draftActions, model, onRequestParamImport, onRequestReset, persistedParams, onLocateSlots],
  );

  const panel = useMemo(
    () => (
      <SteppedLayoutPanel
        magnetPostHoleTool={internalMagnetHoleTools ? <MagnetHoleTargetTool
          targets={magnetTargetsForFreeSlots(persistedParams.slots,
            persistedParams.magnetPostHoles ?? migrateLegacyMagnetPostHoles(persistedParams))}
          session={model.magnetHoleSession} apply={model.applyMagnetPostHoles}
          endEditing={model.cancelContinuousEdit} selectedIds={selectedSlotIds}
          preview={(request) => prepareSteppedMagnetHoleApplication(persistedParams, request, model.contouredFootprintState)}
        /> : undefined}
        params={model.params}
        effectiveDimensions={model.effectiveDimensions}
        isPreviewStale={model.isPreviewStale}
        setParams={model.setParams}
        actions={actions}
        updateParam={model.updateParam}
        onAddSlot={(width, height, ellipseConfig) =>
          model.addSlot(
            width,
            height,
            ellipseConfig,
            activeSteppedGroupId ?? persistedParams.groups[0]?.id,
          )
        }
        isGenerating={model.isGenerating}
        blocked={Boolean(model.blockingReason)}
        volume={model.volume}
        contouredFootprintState={model.contouredFootprintState}
        baseHoleFitViolations={model.baseHoleFitViolations}
        baseHolePlan={model.baseHolePlan}
        selectedSlotIds={selectedSlotIds}
        activeGroupId={activeSteppedGroupId}
        previewParam={model.previewParam}
        updateSplitParam={model.updateSplitParam}
        previewSplitParam={model.previewSplitParam}
        onSetSplitGrooveType={model.setSplitGrooveType}
        onPreviewGroupHeight={model.previewGroupHeight}
        onPreviewGroupSmoothingRadius={model.previewGroupSmoothingRadius}
        onPreviewGroupDisconnectDistance={model.previewGroupDisconnectDistance}
        onBeginContinuousEdit={model.beginContinuousEdit}
        onCommitContinuousEdit={model.commitContinuousEdit}
        onCancelContinuousEdit={model.cancelContinuousEdit}
        onAddGroup={() => {
          const groupId = model.addGroup();
          if (groupId) setActiveSteppedGroupId(groupId);
        }}
        onRemoveGroup={model.removeGroup}
        onUpdateGroupHeight={model.updateGroupHeight}
        onUpdateGroupSmoothingOverride={model.updateGroupSmoothingOverride}
        onUpdateGroupSmoothingRadius={model.updateGroupSmoothingRadius}
        onUpdateGroupDisconnectOverride={model.updateGroupDisconnectOverride}
        onUpdateGroupDisconnectDistance={model.updateGroupDisconnectDistance}
        onSetActiveGroup={setActiveSteppedGroupId}
        onMoveSelectedSlotsToGroup={model.moveSelectedSlotsToGroup}
        onReorderGroups={model.reorderGroups}
        onUpdateGroupSplitPartTarget={model.updateGroupSplitPartTarget}
        previewGroupId={previewGroupId}
        onPreviewGroupChange={setPreviewGroupId}
        bridgeWarning={model.bridgeWarning}
        optimizationProposals={model.optimizationProposals}
        isOptimizingLayout={model.isOptimizingLayout}
        onGenerateOptimizationProposals={model.generateOptimizationProposals}
        onApplyOptimizationProposal={model.applyOptimizationProposal}
        onClearOptimizationProposals={model.clearOptimizationProposals}
        sessionEpoch={model.magnetHoleSession?.epoch}
      />
    ),
    [
      actions,
      activeSteppedGroupId,
      internalMagnetHoleTools,
      model,
      persistedParams,
      previewGroupId,
      selectedSlotIds,
      setActiveSteppedGroupId,
      setPreviewGroupId,
    ],
  );

  return {
    mode: "stepped",
    panel,
    overlays,
    replacementTarget: {
      mode: "stepped",
      currentDraftId: draftActions.currentDraftId,
      hasUnsavedChanges: draftActions.hasUnsavedChanges,
      paramsRevision: model.transactionRevision ?? 0,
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

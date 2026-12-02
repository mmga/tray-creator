"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import type { useCustomLayout } from "@/hooks/useCustomLayout";
import type { ModeInteractionState } from "@/hooks/useModeInteractionState";
import { buildCustomLayoutEditorViewportModel } from "@/viewports/layout-editor/customViewportModel";
import { ViewportTabs } from "@/viewports/shared/ViewportTabs";
import type { ModeViewportWorkspace } from "@/viewports/types";
import { useManualSplitViewport } from "@/viewports/shared/useManualSplitViewport";

const LayoutCanvas = dynamic(() => import("@/components/LayoutCanvas"), {
  ssr: false,
});

interface UseCustomViewportWorkspaceOptions {
  model: ReturnType<typeof useCustomLayout>;
  interactionState: ModeInteractionState;
}

export function useCustomViewportWorkspace({
  model,
  interactionState,
}: UseCustomViewportWorkspaceOptions): ModeViewportWorkspace<"custom"> {
  const [rightView, setRightView] = useState<"2d" | "3d">("2d");
  const { reset, action, canvas: splitCanvas, editing, parts, preferSplit, isGeneratingPreview, generatePreview } = useManualSplitViewport({
    snapshot: { mode: "custom", params: model.persistedParams ?? model.params },
    onChange: (settings) => model.updateParam("manualSplit", settings),
    onUndo: model.undo,
    canUndo: model.canUndo,
    blockingReason: model.blockingReason,
    onOpen: () => {
      model.cancelContinuousEdit();
      interactionState.resetInteractionState();
      setRightView("2d");
    },
    onOpenPreview: () => setRightView("3d"),
  });
  const setContouredWorkingPreviewEnabled =
    model.setContouredWorkingPreviewEnabled;
  useEffect(() => {
    setContouredWorkingPreviewEnabled?.(rightView === "2d" && !editing);
  }, [rightView, editing, setContouredWorkingPreviewEnabled]);
  const deactivate = useCallback(() => {
    model.cancelContinuousEdit();
    interactionState.resetInteractionState();
    reset();
  }, [interactionState, model, reset]);
  const resetForSessionReplacement = useCallback(() => {
    interactionState.resetInteractionState();
    reset();
    setRightView("2d");
  }, [interactionState, reset]);

  const viewportModel = useMemo(() => {
    const hollowing = model.bottomHollowingLayout;
    const domed = buildCustomLayoutEditorViewportModel(
      model.params,
      model.workingContouredFootprintState?.status !== "inactive"
        ? (model.workingContouredFootprintState ?? { status: "inactive" })
        : (model.contouredFootprintState ?? { status: "inactive" }),
    );
    if (!hollowing?.enabled || !domed.overlays.bottomHollowing) return domed;
    // 校验错误来自已提交快照，叠层几何来自工作态参数。
    const errorSlotIds = [...new Set(hollowing.violations.flatMap((violation) => violation.slotIds))];
    const errorMagnetIds = [...new Set(hollowing.violations.flatMap((violation) => violation.magnetIds ?? []))];
    return {
      ...domed,
      overlays: {
        ...domed.overlays,
        bottomHollowing: {
          ...domed.overlays.bottomHollowing,
          errorSlotIds,
          errorMagnetIds,
        },
      },
      interactions: {
        ...domed.interactions,
        magnetEditing: {
          selected: model.selectedMagnet,
          selectMagnet: model.selectMagnet,
          removeMagnet: model.removeMagnet,
          updateOffset: model.updateMagnetOffsetLive,
          commitOffset: model.updateMagnetOffset,
        },
      },
    };
  }, [model]);

  const canvas = useMemo(
    () => (
      <LayoutCanvas
        key="custom"
        isActive={rightView === "2d"}
        model={viewportModel}
        commands={{
          updateSlotPosition: model.updateSlotPosition,
          removeSlot: model.removeSlot,
          updateSlotRotation: model.updateSlotRotation,
          updateMultipleSlots: model.updateMultipleSlots,
          liveUpdateMultipleSlots: model.updateMultipleSlotsLive,
          insertSlots: model.insertSlots,
          duplicateSlots: model.duplicateSlots,
          undo: model.undo,
          beginContinuousEdit: model.beginContinuousEdit,
          commitContinuousEdit: model.commitContinuousEdit,
          cancelContinuousEdit: model.cancelContinuousEdit,
          selectionChanged: interactionState.setSelectedSlotIds,
        }}
      />
    ),
    [interactionState.setSelectedSlotIds, model, rightView, viewportModel],
  );

  const viewport = useMemo(
    () => (
      <ViewportTabs
        rightView={rightView}
        onRightViewChange={setRightView}
        canvas={splitCanvas ?? canvas}
        canvasActions={action}
        splitParts={parts}
        defaultToSplit={preferSplit}
        manualSplitControls={Boolean(generatePreview)}
        isGeneratingSplitPreview={isGeneratingPreview}
        onGenerateSplitPreview={generatePreview}
        threeGeometry={model.threeGeometry}
        isPreviewStale={model.isPreviewStale}
        isGenerating={model.isGenerating}
        onGenerate={model.handleGenerate}
      />
    ),
    [
      canvas,
      action,
      splitCanvas,
      parts,
      preferSplit,
      isGeneratingPreview,
      generatePreview,
      model.handleGenerate,
      model.isGenerating,
      model.isPreviewStale,
      model.threeGeometry,
      rightView,
    ],
  );

  return {
    mode: "custom",
    viewport,
    deactivate,
    resetForSessionReplacement,
  };
}

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import type { ModeInteractionState } from "@/hooks/useModeInteractionState";
import type { SteppedViewportModel } from "@/hooks/useSteppedLayout";
import type { TrayViewerSplitPart } from "@/components/TrayViewer";
import { buildSteppedLayoutEditorViewportModel } from "@/viewports/layout-editor/steppedViewportModel";
import { ViewportTabs } from "@/viewports/shared/ViewportTabs";
import type { ModeViewportWorkspace } from "@/viewports/types";

const LayoutCanvas = dynamic(() => import("@/components/LayoutCanvas"), {
  ssr: false,
});

interface SteppedSplitPreview {
  parts: TrayViewerSplitPart[] | null;
  isGenerating: boolean;
  generate: () => void;
}

interface UseSteppedViewportWorkspaceOptions {
  model: SteppedViewportModel;
  interactionState: ModeInteractionState;
  splitPreview?: SteppedSplitPreview;
}

interface UseSteppedViewportWorkspaceReturn {
  workspace: ModeViewportWorkspace<"stepped">;
  locateSlots: (ids: string[]) => void;
}

export function useSteppedViewportWorkspace({
  model,
  interactionState,
  splitPreview,
}: UseSteppedViewportWorkspaceOptions): UseSteppedViewportWorkspaceReturn {
  const [rightView, setRightView] = useState<"2d" | "3d">("2d");
  const [locateSlotIds, setLocateSlotIds] = useState<string[]>();
  const locateSlots = useCallback((ids: string[]) => {
    setRightView("2d");
    setLocateSlotIds(ids);
  }, []);
  const setContouredWorkingPreviewEnabled =
    model.setContouredWorkingPreviewEnabled;
  useEffect(() => {
    setContouredWorkingPreviewEnabled?.(rightView === "2d");
  }, [rightView, setContouredWorkingPreviewEnabled]);
  const {
    selectedSlotIds,
    previewGroupId,
    setSelectedSlotIds,
    activeSteppedGroupId,
    setActiveSteppedGroupId,
    resetInteractionState,
  } = interactionState;
  const persistedParams = model.persistedParams ?? model.params;
  const editInteractionChanged = useCallback((isInteracting: boolean) => {
    // 拖动时轮廓已冻结，只更新槽位、吸附和碰撞，避免逐帧重建隐藏的几何。
    model.setContouredWorkingPreviewEnabled?.(rightView === "2d" && !isInteracting);
    if (isInteracting) model.pauseOutlinePreview();
    else model.resumeOutlinePreview();
  }, [model, rightView]);
  const deactivate = useCallback(() => {
    model.cancelContinuousEdit();
    editInteractionChanged(false);
    setLocateSlotIds(undefined);
    resetInteractionState();
  }, [editInteractionChanged, model, resetInteractionState]);
  const resetForSessionReplacement = useCallback(() => {
    editInteractionChanged(false);
    setLocateSlotIds(undefined);
    resetInteractionState();
    setRightView("2d");
  }, [editInteractionChanged, resetInteractionState]);

  useEffect(() => {
    if (selectedSlotIds.length === 0) {
      return;
    }

    const firstSlotId = selectedSlotIds[0];
    const slot = model.params.slots.find((candidate) => candidate.id === firstSlotId);
    if (slot && "groupId" in slot && slot.groupId !== activeSteppedGroupId) {
      setActiveSteppedGroupId(slot.groupId);
    }
  }, [activeSteppedGroupId, model.params.slots, selectedSlotIds, setActiveSteppedGroupId]);

  const canvas = useMemo(
    () => (
      <LayoutCanvas
        key="stepped"
        locateSlotIds={locateSlotIds}
        isActive={rightView === "2d"}
        canUndo={model.canUndo}
        model={buildSteppedLayoutEditorViewportModel({
          params: model.params,
          focusedGroupId: previewGroupId,
          groupOutlines: model.outlinePreview,
          contouredState:
            model.workingContouredFootprintState?.status !== "inactive"
              ? (model.workingContouredFootprintState ?? { status: "inactive" })
              : (model.contouredFootprintState ?? { status: "inactive" }),
        })}
        commands={{
          updateSlotPosition: model.updateSlotPosition,
          removeSlot: model.removeSlot,
          removeSlots: model.removeSlots,
          updateSlotRotation: model.updateSlotRotation,
          updateMultipleSlots: model.updateMultipleSlots,
          liveUpdateMultipleSlots: model.updateMultipleSlotsLive,
          insertSlots: (slots) =>
            model.insertSlots(
              slots,
              activeSteppedGroupId ?? persistedParams.groups[0]?.id,
            ),
          duplicateSlots: model.duplicateSlots,
          undo: model.undo,
          beginContinuousEdit: model.beginContinuousEdit,
          commitContinuousEdit: model.commitContinuousEdit,
          cancelContinuousEdit: model.cancelContinuousEdit,
          selectionChanged: setSelectedSlotIds,
          editInteractionChanged,
        }}
      />
    ),
    [activeSteppedGroupId, editInteractionChanged, locateSlotIds, model, persistedParams, previewGroupId, rightView, setSelectedSlotIds],
  );

  const viewport = useMemo(
    () => (
      <ViewportTabs
        rightView={rightView}
        onRightViewChange={setRightView}
        canvas={canvas}
        threeGeometry={model.threeGeometry}
        splitParts={splitPreview?.parts}
        isGeneratingSplitPreview={splitPreview?.isGenerating}
        isPreviewStale={model.isPreviewStale}
        isGenerating={model.isGenerating}
        onGenerate={model.handleGenerate}
        onGenerateSplitPreview={splitPreview?.generate}
      />
    ),
    [
      canvas,
      model.handleGenerate,
      model.isGenerating,
      model.isPreviewStale,
      model.threeGeometry,
      rightView,
      splitPreview?.generate,
      splitPreview?.isGenerating,
      splitPreview?.parts,
    ],
  );

  return {
    locateSlots,
    workspace: {
      mode: "stepped",
      viewport,
      deactivate,
      resetForSessionReplacement,
    },
  };
}

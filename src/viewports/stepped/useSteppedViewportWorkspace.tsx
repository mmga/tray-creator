"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import type { ModeInteractionState } from "@/hooks/useModeInteractionState";
import type { SteppedViewportModel } from "@/hooks/useSteppedLayout";
import type { TrayViewerSplitPart } from "@/components/TrayViewer";
import { getSteppedOutputSize } from "@/lib/stepped-layout-math";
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
  // 和摘要共用已提交尺寸，拖动时不逐帧重建固定阶梯上层。
  const outputSize = useMemo(
    () => getSteppedOutputSize(persistedParams, model.effectiveDimensions),
    [persistedParams, model.effectiveDimensions],
  );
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

  const boundaryLabels = useMemo(() => {
    const issues = model.slotIssues;
    if (!issues) return;
    const labels = new Map<string, string>();
    for (const id of issues.clipped) labels.set(id, "槽口切边");
    for (const id of issues.floating) labels.set(id, "上层悬空");
    for (const id of issues.missing) labels.set(id, "凹槽越界");
    return labels.size ? labels : undefined;
  }, [model.slotIssues]);

  const canvas = useMemo(
    () => (
      <LayoutCanvas
        key={`stepped-${model.magnetHoleSession.epoch}`}
        locateSlotIds={locateSlotIds}
        isActive={rightView === "2d"}
        canUndo={model.canUndo}
        canRedo={model.canRedo}
        model={buildSteppedLayoutEditorViewportModel({
          params: model.params,
          outputSize,
          focusedGroupId: previewGroupId,
          groupOutlines: model.outlinePreview,
          // 拖动中不把上次提交的材料检查结果套用到新位置。
          boundaryLabels: model.params === persistedParams ? boundaryLabels : undefined,
          contouredState:
            model.workingContouredFootprintState?.status !== "inactive"
              ? (model.workingContouredFootprintState ?? { status: "inactive" })
              : (model.contouredFootprintState ?? { status: "inactive" }),
        })}
        commands={{
          updateSlotPosition: model.updateSlotPosition,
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
          redo: model.redo,
          beginContinuousEdit: model.beginContinuousEdit,
          commitContinuousEdit: model.commitContinuousEdit,
          cancelContinuousEdit: model.cancelContinuousEdit,
          selectionChanged: setSelectedSlotIds,
          editInteractionChanged,
        }}
      />
    ),
    [activeSteppedGroupId, boundaryLabels, editInteractionChanged, locateSlotIds, model, outputSize, persistedParams, previewGroupId, rightView, setSelectedSlotIds],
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

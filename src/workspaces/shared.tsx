"use client";

import {
  lazy,
  Suspense,
  useCallback,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { DraftManagerDialogProps } from "@/components/DraftManagerDialog";
import { useModeDrafts } from "@/hooks/useModeDrafts";
import type { UseModeDraftsOptions } from "@/hooks/useModeDrafts";
import type { PreparedDraftLoad } from "@/hooks/useModeDrafts";
import type { AnyDraftListItem, DraftMode } from "@/lib/local-drafts";
import { formatGridLayout } from "@/lib/grid-layout-math";

const DraftManagerDialog = lazy(async () => {
  const importedModule = await import("@/components/DraftManagerDialog");
  return { default: importedModule.DraftManagerDialog<AnyDraftListItem> };
});

const gridTrayLabels = {
  full: "托盘",
  "half-circle": "半圆槽托盘",
  "base-plate-only": "仅底板",
};

function renderDraftSummary(item: AnyDraftListItem): ReactNode {
  switch (item.mode) {
    case "grid":
      return (
        <>
          <span>{item.kind === "box"
            ? item.structureMode === "base-plate-only" ? "盒体 · 仅底板" : "盒体"
            : gridTrayLabels[item.structureMode]}</span>
          <span>{formatGridLayout(item)}</span>
          <span>{item.baseSizeLabel}</span>
          <span>
            {item.trayWidth.toFixed(0)}×{item.trayDepth.toFixed(0)}
            {item.trayHeight !== undefined ? `×${item.trayHeight.toFixed(0)}` : ""}mm
          </span>
        </>
      );
    case "custom":
      return (
        <>
          <span>{item.kind === "box" ? "盒体" : "托盘"}</span>
          <span>{item.slotCount} 槽</span>
          <span>
            {item.summary.footprintStyle === "polygonal" && item.slotCount > 0
              && (item.trayWidth <= 0 || item.trayDepth <= 0) ? "尺寸待修复" : <>
              {item.trayWidth.toFixed(0)}×{item.trayDepth.toFixed(0)}
              {item.trayHeight !== undefined ? `×${item.trayHeight.toFixed(0)}` : ""}mm
            </>}
          </span>
        </>
      );
    case "base-converter":
      return (
        <>
          <span>{item.sourceLabel} → {item.targetLabel}</span>
          <span>{item.trayWidth.toFixed(0)}×{item.trayDepth.toFixed(0)}mm</span>
        </>
      );
    case "stepped":
      return (
        <>
          <span>{item.groupCount} 组</span>
          <span>{item.slotCount} 槽</span>
          <span>{item.trayWidth.toFixed(0)}×{item.trayDepth.toFixed(0)}mm</span>
        </>
      );
    case "storage-stepped":
      return (
        <>
          <span>{item.heightSpecId === "storage" ? "收纳高度" : "标准高度"}</span>
          <span>{item.slotCounts.join("/")} 槽</span>
          <span>接口 v{item.interfaceVersion}</span>
          <span>{item.trayWidth.toFixed(1)}×{item.summary.trayDepths?.map((depth) => depth.toFixed(1)).join("/") ?? item.trayDepth.toFixed(1)}mm</span>
        </>
      );
    default:
      return null;
  }
}

export interface WorkspaceDraftActions {
  currentDraftId: string | null;
  hasUnsavedChanges: boolean;
  onSaveDraft: () => void;
  onOpenDraftDialog: () => void;
}

interface WorkspaceDraftSupport<M extends DraftMode> {
  draftActions: WorkspaceDraftActions;
  overlays: ReactNode;
  clearDraftBinding: () => void;
  prepareDraftLoad: (
    draftId: string,
  ) => PreparedDraftLoad<M> | null;
  commitLoadedDraftBinding: (
    prepared: PreparedDraftLoad<M>,
  ) => void;
}

type WorkspaceDraftSupportOptions<M extends DraftMode> = UseModeDraftsOptions<M> & {
  requestDraftLoad: (draftId: string) => void;
};

export function useWorkspaceDraftSupport<M extends DraftMode>(
  options: WorkspaceDraftSupportOptions<M>,
): WorkspaceDraftSupport<M> {
  const { mode, requestDraftLoad } = options;
  const {
    currentDraftId,
    isDialogOpen,
    draftNameInput,
    hasUnsavedChanges,
    setDraftNameInput,
    openDialog,
    closeDialog,
    clearDraftBinding,
    getDraftList,
    saveCurrentDraft,
    saveAsNewDraft,
    prepareDraftLoad,
    commitLoadedDraftBinding,
    renameDraftItem,
    deleteDraftItem,
    exportDraftItem,
  } = useModeDrafts(options);

  const [draftList, setDraftList] = useState<AnyDraftListItem[]>([]);
  const refreshDraftList = useCallback(() => {
    setDraftList(getDraftList() as unknown as AnyDraftListItem[]);
  }, [getDraftList]);

  const openDraftDialog = useCallback(() => {
    refreshDraftList();
    openDialog();
  }, [openDialog, refreshDraftList]);

  const draftActions = useMemo<WorkspaceDraftActions>(
    () => ({
      currentDraftId,
      hasUnsavedChanges,
      onSaveDraft: saveCurrentDraft,
      onOpenDraftDialog: openDraftDialog,
    }),
    [currentDraftId, hasUnsavedChanges, openDraftDialog, saveCurrentDraft],
  );

  const draftDialogProps = useMemo<DraftManagerDialogProps<AnyDraftListItem>>(
    () => ({
      mode,
      open: isDialogOpen,
      onOpenChange: (open) => {
        if (!open) {
          closeDialog();
          return;
        }
        openDraftDialog();
      },
      drafts: draftList,
      onDraftsRestored: refreshDraftList,
      currentDraftId,
      hasUnsavedChanges,
      draftNameInput,
      onDraftNameInputChange: setDraftNameInput,
      onSaveAsNew: () => {
        saveAsNewDraft();
        refreshDraftList();
      },
      onSaveCurrent: () => {
        saveCurrentDraft();
        refreshDraftList();
      },
      onLoad: (id) => {
        requestDraftLoad(id);
      },
      onRename: (item, title) => {
        renameDraftItem(item, title);
        refreshDraftList();
      },
      onDelete: (item) => {
        deleteDraftItem(item);
        refreshDraftList();
      },
      onExport: (id) => exportDraftItem(id),
      renderSummary: renderDraftSummary,
    }),
    [
      closeDialog,
      currentDraftId,
      deleteDraftItem,
      draftList,
      draftNameInput,
      exportDraftItem,
      hasUnsavedChanges,
      isDialogOpen,
      openDraftDialog,
      refreshDraftList,
      renameDraftItem,
      saveAsNewDraft,
      saveCurrentDraft,
      setDraftNameInput,
      mode,
      requestDraftLoad,
    ],
  );

  const overlays = useMemo(
    () => isDialogOpen ? (
      <Suspense fallback={null}>
        <DraftManagerDialog {...draftDialogProps} />
      </Suspense>
    ) : null,
    [draftDialogProps, isDialogOpen],
  );

  return {
    draftActions,
    overlays,
    clearDraftBinding,
    prepareDraftLoad,
    commitLoadedDraftBinding,
  };
}

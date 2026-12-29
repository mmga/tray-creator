import { useMemo, useRef, useState } from "react";

export type Availability =
  | { state: "available" }
  | { state: "busy"; label: string }
  | { state: "blocked"; reason: string };

export type DraftActionResult =
  | { status: "success" }
  | { status: "error"; message: string };

interface DraftActionAreaStateBase {
  currentDraftId: string | null;
  hasUnsavedChanges: boolean;
  stale: boolean;
  generate: Availability;
  exportWhole: Availability;
}

export type StandardDraftActionIntent =
  | { type: "generate" }
  | { type: "cancel-generation" }
  | { type: "export-whole" }
  | { type: "save-draft" }
  | { type: "open-drafts" }
  | { type: "export-params" }
  | { type: "import-params"; file: File }
  | { type: "reset" };

export interface ManualDraftActionAreaAdapter {
  kind: "manual";
  state: DraftActionAreaStateBase & { preview: { kind: "manual" } };
  perform(intent: StandardDraftActionIntent): Promise<DraftActionResult>;
}

export interface AutomaticDraftActionAreaAdapter {
  kind: "automatic";
  state: DraftActionAreaStateBase & {
    preview: { kind: "automatic"; enabled: boolean };
  };
  perform(
    intent:
      | StandardDraftActionIntent
      | { type: "set-auto-preview"; enabled: boolean },
  ): Promise<DraftActionResult>;
}

export interface SteppedDraftActionAreaAdapter {
  kind: "stepped";
  state: DraftActionAreaStateBase & {
    preview: { kind: "manual" };
    exportSplit: Availability;
  };
  perform(
    intent: StandardDraftActionIntent | { type: "export-split" },
  ): Promise<DraftActionResult>;
}

export type StorageSteppedDraftActionIntent =
  | StandardDraftActionIntent
  | { type: "export-body" }
  | { type: "export-tray" }
  | { type: "export-all" };

export interface StorageSteppedDraftActionAreaAdapter {
  kind: "storage-stepped";
  state: DraftActionAreaStateBase & {
    preview: { kind: "manual" };
    exportBody: Availability;
    exportTray: Availability;
    exportAll: Availability;
  };
  perform(intent: StorageSteppedDraftActionIntent): Promise<DraftActionResult>;
}

export type DraftActionAreaAdapter =
  | ManualDraftActionAreaAdapter
  | AutomaticDraftActionAreaAdapter
  | SteppedDraftActionAreaAdapter
  | StorageSteppedDraftActionAreaAdapter;

export const available: Availability = { state: "available" };

export function generatingAvailability(isGenerating: boolean): Availability {
  return isGenerating
    ? { state: "busy", label: "取消锻造" }
    : available;
}

export function modelGenerationAvailability(
  isGenerating: boolean,
  blockingReason: string | null,
): Availability {
  return blockingReason
    ? { state: "blocked", reason: blockingReason }
    : generatingAvailability(isGenerating);
}

/** 导出跟随工作区。切换面板后仍防重复，不影响其他版本和零件。 */
export function useStlExport(revision: number, exportFiles: () => Promise<void>, partId = "whole") {
  const key = `${revision}/${partId}`;
  const active = useRef(new Set<string>());
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const busy = pending.has(key);

  return useMemo(() => ({
    availability(blockingReason: string | null): Availability {
      if (blockingReason) return { state: "blocked", reason: blockingReason };
      return busy ? { state: "busy", label: "导出中" } : available;
    },
    async run() {
      if (active.current.has(key)) return;
      active.current.add(key);
      setPending(new Set(active.current));
      try {
        await exportFiles();
      } finally {
        active.current.delete(key);
        setPending(new Set(active.current));
      }
    },
  }), [busy, exportFiles, key]);
}

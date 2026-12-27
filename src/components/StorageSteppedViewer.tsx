"use client";

import { useCallback, useMemo } from "react";
import { Boxes, Layers, Loader2 } from "lucide-react";
import { ModelPreviewCanvas, type PreviewPart } from "@/components/ModelPreviewCanvas";
import type { StorageSteppedViewPart } from "@/hooks/useStorageStepped";

const LIFT_HEIGHT = 40;

interface StorageSteppedViewerProps {
  parts: StorageSteppedViewPart[];
  viewMode: "assembly" | "single";
  onViewModeChange: (mode: "assembly" | "single") => void;
  selectedPartId: string;
  onSelectPart: (partId: string) => void;
  liftedStepIndex: number | null;
  onLiftChange: (stepIndex: number | null) => void;
  isStale: boolean;
  isGenerating: boolean;
  onGenerate: () => void;
  missingPartLabels: string[];
}

/** 模型坐标 (X,Y,Z) 平移对应的 Three 世界位移（几何体先绕 X 轴 -90°）。 */
function modelOffsetToWorld(
  offset: [number, number, number],
  lift: number,
): [number, number, number] {
  return [offset[0], offset[2] + lift, -offset[1]];
}

export default function StorageSteppedViewer({
  parts,
  viewMode,
  onViewModeChange,
  selectedPartId,
  onSelectPart,
  liftedStepIndex,
  onLiftChange,
  isStale,
  isGenerating,
  onGenerate,
  missingPartLabels,
}: StorageSteppedViewerProps) {
  const selectedPart = parts.find((part) => part.partId === selectedPartId);
  const selectedTrayStep = selectedPart?.kind === "tray"
    ? selectedPart.stepIndex
    : null;
  const canLift = viewMode === "assembly" && selectedTrayStep !== null;
  const selectedTrayLifted =
    selectedTrayStep !== null && liftedStepIndex === selectedTrayStep;

  const visibleParts = useMemo<PreviewPart[]>(() => {
    const visible = viewMode === "assembly" ? parts : selectedPart ? [selectedPart] : [];
    return visible.map((part) => ({
      id: part.partId,
      color: part.color,
      geometry: part.threeGeometry,
      position: viewMode === "single"
        ? [0, 0, 0]
        : modelOffsetToWorld(
            part.assemblyOffset,
            liftedStepIndex !== null && part.stepIndex === liftedStepIndex ? LIFT_HEIGHT : 0,
          ),
    }));
  }, [parts, selectedPart, viewMode, liftedStepIndex]);

  const noParts = visibleParts.length === 0;
  const selectedBlocking = selectedPart?.blockingReason ?? null;

  const renderPartList = useCallback(
    (part: StorageSteppedViewPart) => {
      const active = part.partId === selectedPartId;
      return (
        <button
          key={part.partId}
          type="button"
          onClick={() => onSelectPart(part.partId)}
          aria-pressed={active}
          className={`relative flex min-w-0 flex-1 flex-col items-center rounded-sm py-1 text-left text-[10px] transition-colors @min-[620px]:w-full @min-[620px]:flex-row @min-[620px]:gap-2 @min-[620px]:px-1.5 ${
            active
              ? "bg-[#2a3528] text-[#d8e6cf]"
              : "text-muted-foreground hover:bg-[#1c1a16] hover:text-foreground"
          }`}
        >
          <span
            aria-hidden="true"
            className="absolute inset-x-1 top-0 h-0.5 shrink-0 rounded-sm @min-[620px]:static @min-[620px]:size-2"
            style={{ background: part.color }}
          />
          <span className="min-w-0 max-w-full flex-1 truncate">{part.label}</span>
          {part.stale ? (
            <span className="text-[9px] text-[#d7b95d]">待更新</span>
          ) : part.blockingReason ? (
            <span className="text-[9px] text-[#d06464]">冲突</span>
          ) : null}
          <span className="font-mono text-[9px] text-foreground/70 @min-[620px]:text-[10px]">
            {(part.volume / 1000).toFixed(1)}cm³
          </span>
        </button>
      );
    },
    [onSelectPart, selectedPartId],
  );

  return (
    <div
      className="relative h-full min-h-0 w-full overflow-hidden forged-viewport"
      style={{ backgroundColor: "#3d3b38" }}
    >
      {isGenerating ? (
        <div
          role="progressbar"
          aria-label="正在生成收纳阶梯模型"
          className="absolute inset-x-0 top-0 z-30 h-0.5 bg-[#2a2518]"
        >
          <div className="h-full w-1/2 animate-pulse bg-[#c8a84e]" />
        </div>
      ) : null}

      <div className="absolute top-3 right-2 z-20 flex items-center gap-1 rounded border border-[#2e2a24] bg-[#12110e]/95 p-1 shadow-lg shadow-black/30 @min-[400px]:right-4 @min-[400px]:gap-1.5 @min-[400px]:px-2">
        <button
          type="button"
          aria-pressed={viewMode === "assembly"}
          onClick={() => onViewModeChange("assembly")}
          className={`inline-flex h-7 items-center gap-1 rounded-sm px-2 text-[11px] transition-colors ${
            viewMode === "assembly"
              ? "bg-[#2a3528] text-[#a8d39a]"
              : "text-muted-foreground hover:bg-[#1c1a16] hover:text-foreground"
          }`}
        >
          <Layers aria-hidden="true" className="hidden size-3 @min-[400px]:block" />
          装配
        </button>
        <button
          type="button"
          aria-pressed={viewMode === "single"}
          onClick={() => onViewModeChange("single")}
          className={`inline-flex h-7 items-center gap-1 rounded-sm px-2 text-[11px] transition-colors ${
            viewMode === "single"
              ? "bg-[#2a3528] text-[#a8d39a]"
              : "text-muted-foreground hover:bg-[#1c1a16] hover:text-foreground"
          }`}
        >
          <Boxes aria-hidden="true" className="hidden size-3 @min-[400px]:block" />
          单件
        </button>
        {canLift ? (
          <button
            type="button"
            onClick={() =>
              onLiftChange(selectedTrayLifted ? null : selectedTrayStep)
            }
            aria-pressed={selectedTrayLifted}
            className={`h-7 rounded-sm px-2 text-[11px] transition-colors ${
              selectedTrayLifted
                ? "bg-[#3a3320] text-[#e3c774]"
                : "text-muted-foreground hover:bg-[#1c1a16] hover:text-foreground"
            }`}
          >
            {selectedTrayLifted ? "放下托盘" : "提起托盘"}
          </button>
        ) : null}
      </div>

      <div className="absolute left-1/2 top-3 z-10 hidden -translate-x-1/2 border border-[#2e2a24] bg-[#12110e] px-3 py-0.5 pointer-events-none @min-[660px]:block">
        <span className="font-mono text-[9px] uppercase tracking-[0.4em] text-primary/40">
          STORAGE STEP
        </span>
      </div>

      {isStale && !isGenerating ? (
        <div className="pointer-events-none absolute inset-x-0 top-14 z-20 flex justify-center px-4">
          <button
            type="button"
            onClick={onGenerate}
            className="pointer-events-auto rounded-sm border border-[#8d7432] bg-[#1b1710]/95 px-3 py-2 text-xs font-semibold text-[#e8d7a8] shadow-lg shadow-black/30 transition-colors hover:bg-[#2a2115] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c8a84e]"
          >
            预览待更新，重新锻造
          </button>
        </div>
      ) : null}

      {selectedBlocking ? (
        <div
          role="status"
          className="absolute inset-x-4 bottom-18 z-30 rounded-sm border border-[#633737] bg-[#281717]/95 px-3 py-1.5 text-[11px] text-[#e0a0a0] @min-[620px]:left-66 @min-[620px]:bottom-5"
        >
          当前零件不可导出：{selectedBlocking}
        </div>
      ) : null}

      <div className="absolute inset-x-2 bottom-1.5 z-20 max-h-[45%] overflow-auto rounded border border-[#2e2a24] bg-[#12110e]/95 p-1 shadow-lg shadow-black/30 @min-[620px]:right-auto @min-[620px]:bottom-5 @min-[620px]:left-5 @min-[620px]:w-[230px] @min-[620px]:p-2">
        <div className="mb-1 hidden items-center gap-1.5 text-[10px] font-semibold tracking-wide text-[#f3dfb6] @min-[620px]:flex">
          <Layers className="h-3 w-3 text-[#c8a84e]" />
          {viewMode === "assembly" ? "装配视图" : "单件打印视图"}
        </div>
        {parts.length > 0 ? (
          <div className="flex gap-0.5 @min-[620px]:flex-col">{parts.map(renderPartList)}</div>
        ) : (
          <p className="px-1 py-2 text-[10px] leading-4 text-muted-foreground">
            还没有生成零件。点击「开始锻造」后查看主体与托盘。
          </p>
        )}
        {missingPartLabels.length > 0 ? (
          <p className="mt-1 border-t border-[#2e2a24] pt-1 text-[9px] text-[#d7b95d]">
            待生成：{missingPartLabels.join("、")}
          </p>
        ) : null}
        {isGenerating ? (
          <div className="mt-1 flex items-center gap-1.5 text-[9px] text-[#c8a84e]">
            <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin" />
            正在生成……
          </div>
        ) : null}
      </div>

      <div className="absolute inset-x-0 top-10 bottom-11 @min-[620px]:inset-0">
        <ModelPreviewCanvas
          parts={visibleParts}
          viewKey={`${viewMode}-${liftedStepIndex ?? "none"}`}
          storage
        />
      </div>

      {noParts && !isGenerating ? (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
          <div className="rounded border border-[#2e2a24] bg-[#12110e]/90 px-4 py-3 text-center">
            <p className="text-xs text-muted-foreground">
              调整主体高度或托盘布局后开始锻造
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

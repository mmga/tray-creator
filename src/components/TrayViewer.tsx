"use client";

import { useEffect, useMemo, useState } from "react";
import { Layers, Loader2 } from "lucide-react";
import type * as THREE from "three";
import { VIEW_PALETTE } from "@/lib/config";
import { ModelPreviewCanvas, type PreviewPart } from "@/components/ModelPreviewCanvas";

export interface TrayViewerSplitPart {
  index: number;
  label: string;
  toHeight: number;
  threeGeometry: THREE.BufferGeometry;
}

interface TrayViewerProps {
  geometry: THREE.BufferGeometry | null;
  isStale?: boolean;
  isGenerating?: boolean;
  onRegenerate?: () => void;
  splitParts?: TrayViewerSplitPart[] | null;
  defaultToSplit?: boolean;
  manualSplitControls?: boolean;
  isGeneratingSplitPreview?: boolean;
  onGenerateSplitPreview?: () => void;
  /** 小尺寸模型自动适配时使用的最小观察距离。 */
  minimumCameraDistance?: number;
}

// 拆件预览零件配色与阶梯模式分组色共用同一调色板，保持视图颜色一致
const SPLIT_PART_COLORS = VIEW_PALETTE;

function getSplitPartOffset(
  index: number,
  count: number,
  explosionDistance: number,
): [number, number, number] {
  if (count <= 1) return [0, 0, 0];
  const centeredIndex = index - (count - 1) / 2;
  return [0, centeredIndex * explosionDistance, 0];
}

function ViewerLoadingBar({ kind }: { kind: "model" | "split" }) {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const startTime = Date.now();
    const expectedDuration = kind === "split" ? 9000 : 15000;
    let intervalId: number | null = null;
    const frameId = window.requestAnimationFrame(() => {
      setProgress(0);

      const updateProgress = () => {
        const elapsed = Date.now() - startTime;
        setProgress(Math.min(elapsed / expectedDuration, 0.85));
      };

      updateProgress();
      intervalId = window.setInterval(updateProgress, 100);
    });

    return () => {
      window.cancelAnimationFrame(frameId);
      if (intervalId !== null) window.clearInterval(intervalId);
    };
  }, [kind]);

  return (
    <div
      role="progressbar"
      aria-label={kind === "split" ? "正在生成拆件预览" : "正在生成模型预览"}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress * 100)}
      className="absolute top-0 left-0 right-0 z-30 h-0.5 bg-[#2a2518]"
    >
      <div
        className="h-full transition-[width] duration-200 ease-out"
        style={{
          width: `${progress * 100}%`,
          backgroundColor: kind === "split" ? "#8cb880" : "#c8a84e",
        }}
      />
    </div>
  );
}

export default function TrayViewer({
  geometry,
  isStale,
  isGenerating,
  onRegenerate,
  splitParts,
  defaultToSplit,
  manualSplitControls,
  isGeneratingSplitPreview,
  onGenerateSplitPreview,
  minimumCameraDistance,
}: TrayViewerProps) {
  const [viewerMode, setViewerMode] = useState<"solid" | "split">(defaultToSplit ? "split" : "solid");
  const [explosionDistance, setExplosionDistance] = useState(manualSplitControls ? 0 : 42);
  const [focusedPart, setFocusedPart] = useState<string>();
  const isLoadingPreview = Boolean(isGenerating || isGeneratingSplitPreview);
  const canShowSplitPreview = Boolean(splitParts && splitParts.length > 0);
  const hasSplitMode = Boolean(onGenerateSplitPreview || canShowSplitPreview);
  const showSplitPreview = viewerMode === "split" && canShowSplitPreview;
  const parts = useMemo<PreviewPart[]>(() => {
    if (!showSplitPreview || !splitParts) return geometry ? [{ id: "solid", geometry }] : [];
    const focused = manualSplitControls && splitParts.some((part) => part.label === focusedPart);
    return splitParts.flatMap((part, index) => !focused || part.label === focusedPart ? [{
      id: `${part.index}-${part.label}`,
      geometry: part.threeGeometry,
      color: SPLIT_PART_COLORS[index % SPLIT_PART_COLORS.length],
      position: getSplitPartOffset(index, splitParts.length, focused ? 0 : explosionDistance),
    }] : []);
  }, [showSplitPreview, splitParts, geometry, manualSplitControls, focusedPart, explosionDistance]);

  return (
    <div
      className="relative w-full h-full min-h-0 overflow-hidden forged-viewport"
      style={{ backgroundColor: '#3d3b38' }}
    >
      {/* Loading bar */}
      {isLoadingPreview ? (
        <ViewerLoadingBar kind={isGeneratingSplitPreview && !isGenerating ? "split" : "model"} />
      ) : null}
      {/* Corner rivets */}
      <div className="absolute top-3 left-3 rivet z-10" />
      <div className="absolute top-3 right-3 rivet z-10" />
      <div className="absolute bottom-3 left-3 rivet z-10" />
      <div className="absolute bottom-3 right-3 rivet z-10" />

      {/* Top edge trim */}
      <div className="absolute top-0 left-6 right-6 h-px gold-trim opacity-20 z-10" />
      <div className="absolute bottom-0 left-6 right-6 h-px gold-trim opacity-20 z-10" />

      {/* Viewport label */}
      <div className="absolute top-3 left-1/2 hidden -translate-x-1/2 px-3 py-0.5 bg-[#12110e] border border-[#2e2a24] pointer-events-none z-10 @min-[760px]:block">
        <span className="text-[9px] font-mono text-primary/40 tracking-[0.4em] uppercase">FORGE VIEW</span>
      </div>

      <div className={`absolute right-5 z-20 flex items-center gap-2 rounded border border-[#2e2a24] bg-[#12110e]/95 px-2 py-1 shadow-lg shadow-black/30 ${hasSplitMode ? "top-14 @min-[560px]:top-3" : "top-3"}`}>
        <button
          type="button"
          aria-pressed={viewerMode === "solid"}
          onClick={(event) => {
            event.stopPropagation();
            setViewerMode("solid");
          }}
          className={`h-7 rounded-sm px-2 text-[11px] transition-colors ${
            viewerMode === "solid"
              ? "bg-[#2a3528] text-[#a8d39a]"
              : "text-muted-foreground hover:bg-[#1c1a16] hover:text-foreground"
          }`}
        >
          整件
        </button>
        {hasSplitMode ? (
          <button
            type="button"
            aria-pressed={viewerMode === "split"}
            onClick={(event) => {
              event.stopPropagation();
              setViewerMode("split");
              if (!canShowSplitPreview && !isGeneratingSplitPreview) {
                onGenerateSplitPreview?.();
              }
            }}
            disabled={!onGenerateSplitPreview && !canShowSplitPreview}
            className={`inline-flex h-7 items-center gap-1 rounded-sm px-2 text-[11px] transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              viewerMode === "split"
                ? "bg-[#2a3528] text-[#a8d39a]"
                : "text-muted-foreground hover:bg-[#1c1a16] hover:text-foreground"
            }`}
          >
            {isGeneratingSplitPreview ? (
              <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin" />
            ) : (
              <Layers aria-hidden="true" className="h-3 w-3" />
            )}
            拆件
          </button>
        ) : null}
        {viewerMode === "split" && hasSplitMode ? (
          <label className="flex h-7 items-center gap-2 border-l border-[#2e2a24] pl-2 text-[10px] text-muted-foreground">
            <span>间距</span>
            <input
              aria-label="爆炸视图间距"
              type="range"
              min={manualSplitControls ? 0 : -10}
              max={96}
              step={1}
              value={explosionDistance}
              onClick={(event) => event.stopPropagation()}
              onPointerDown={(event) => event.stopPropagation()}
              onChange={(event) =>
                setExplosionDistance(Number(event.currentTarget.value))
              }
              className="h-1 w-16 accent-[#8cb880] @min-[360px]:w-24"
            />
            <span className="w-6 text-right font-mono text-[#8cb880]">
              {explosionDistance}
            </span>
          </label>
        ) : null}
      </div>

      {isStale && onRegenerate && !isGenerating && !(manualSplitControls && viewerMode === "split") ? (
        <div className={`pointer-events-none absolute inset-x-0 z-20 flex justify-center px-4 ${hasSplitMode ? "top-25 @min-[560px]:top-14" : "top-14"}`}>
          <button
            type="button"
            onClick={onRegenerate}
            className="pointer-events-auto rounded-sm border border-[#8d7432] bg-[#1b1710]/95 px-3 py-2 text-xs font-semibold text-[#e8d7a8] shadow-lg shadow-black/30 transition-colors hover:bg-[#2a2115] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c8a84e]"
          >
            预览待更新，重新锻造
          </button>
        </div>
      ) : null}

      {showSplitPreview ? (
        <div className="absolute bottom-5 left-5 z-20 max-h-[45%] max-w-[260px] overflow-auto rounded border border-[#2e2a24] bg-[#12110e]/95 p-2 shadow-lg shadow-black/30">
          <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold tracking-wide text-[#f3dfb6]">
            <Layers className="h-3 w-3 text-[#c8a84e]" />
            拆件预览
          </div>
          {manualSplitControls && <label className="my-1 flex items-center gap-2 text-xs">
            显示零件
            <select className="rounded bg-[#211d17] px-1" value={splitParts!.some((part) => part.label === focusedPart) ? focusedPart : ""}
              onChange={(event) => setFocusedPart(event.target.value || undefined)}>
              <option value="">全部</option>
              {splitParts!.map((part) => <option key={part.index} value={part.label}>{part.label}</option>)}
            </select>
          </label>}
          <div className="space-y-1">
            {splitParts!.map((part, index) => (
              <div
                key={`${part.index}-${part.label}`}
                className="flex items-center gap-2 text-[10px] text-muted-foreground"
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-sm"
                  style={{
                    background:
                      SPLIT_PART_COLORS[index % SPLIT_PART_COLORS.length],
                  }}
                />
                <span className="min-w-0 flex-1 truncate">{part.label}</span>
                <span className="font-mono text-foreground/80">
                  {part.toHeight}mm
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <ModelPreviewCanvas
        parts={parts}
        viewKey={showSplitPreview ? "split" : "solid"}
        minimumDistance={minimumCameraDistance}
      />
    </div>
  );
}

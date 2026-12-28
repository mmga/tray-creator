"use client";

import { Focus, RotateCcw, SquareDashedMousePointer } from "lucide-react";

interface CanvasZoomControlsProps {
    onSelectAll?: () => void;
    onFocusSelection?: () => void;
    onResetZoom: () => void;
    onShowHints: () => void;
}

export function CanvasZoomControls({ onSelectAll, onFocusSelection, onResetZoom, onShowHints }: CanvasZoomControlsProps) {
    const buttonClass = "flex size-11 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-[#2e2a24] hover:text-primary focus-visible:outline-2 focus-visible:outline-primary disabled:pointer-events-none disabled:opacity-35 lg:size-8";
    return (
        <div role="group" aria-label="画布工具" className="pointer-events-auto flex shrink-0 items-center gap-0.5 rounded border border-[#3d372e] bg-[#1c1a16]/95 shadow-lg sm:p-1">
            <button type="button" aria-label="全选凹槽" title="全选凹槽（Ctrl/⌘ + A）"
                className={buttonClass} disabled={!onSelectAll} onClick={onSelectAll}>
                <SquareDashedMousePointer aria-hidden="true" className="size-4" />
            </button>
            <button type="button" aria-label="聚焦选区" title={onFocusSelection ? "聚焦选区（F）" : "请先选择凹槽"}
                className={buttonClass} disabled={!onFocusSelection} onClick={onFocusSelection}>
                <Focus aria-hidden="true" className="size-4" />
            </button>
            <button
                type="button"
                aria-label="快捷键帮助"
                className={buttonClass}
                onClick={onShowHints}
                title="快捷键帮助"
            >
                <span className="w-4 h-4 text-[13px] font-mono leading-none flex items-center justify-center font-bold">
                    ?
                </span>
            </button>
            <button
                type="button"
                aria-label="复原缩放"
                className={`${buttonClass} gap-1.5 lg:w-auto lg:px-2`}
                onClick={onResetZoom}
                title="复原缩放（恢复至 100%）"
            >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
                <span className="hidden text-xs font-medium whitespace-nowrap lg:inline">复原缩放</span>
            </button>
        </div>
    );
}

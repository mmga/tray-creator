"use client";

import { useSyncExternalStore } from "react";
import type { FreeSlot } from "@/types/custom-tray";
import { getSlotBounds } from "@/lib/canvas-slot-geometry";
import { getSlotClearance } from "@/lib/collision";
import {
    getPerfMetricsSnapshot,
    subscribePerfMetrics,
    type PerfMetricName,
} from "@/lib/perf";

interface CanvasStatusBarProps {
    trayWidth: number;
    trayDepth: number;
    zoom: number;
    selectedSlots: FreeSlot[];
    requiredSpacing: number;
    collisionErrorCount?: number;
    footprintWarnings?: readonly string[];
}

const PERF_LABELS: Record<PerfMetricName, string> = {
    "canvas.pointermove": "MOVE",
    "canvas.collision": "COLL",
    "stepped.outline": "OUTL",
};

function formatPerfMs(value: number) {
    return value >= 10 ? value.toFixed(1) : value.toFixed(2);
}

function getTwoSlotBoundaryDistance(slots: FreeSlot[]) {
    if (slots.length !== 2) return null;
    const [a, b] = slots;
    const first = getSlotBounds(a);
    const second = getSlotBounds(b);
    const gapX = Math.max(0, Math.abs(a.x - b.x) - first.halfW - second.halfW);
    const gapY = Math.max(0, Math.abs(a.y - b.y) - first.halfH - second.halfH);
    const clearance = getSlotClearance(a, b);
    return {
        gapX, gapY,
        distance: clearance ?? Math.hypot(gapX, gapY),
        label: clearance === null ? "包围盒间距"
            : a.shape === "circle" && b.shape === "circle" ? "圆槽净距" : "轮廓净距",
    };
}

export function CanvasStatusBar({
    trayWidth,
    trayDepth,
    zoom,
    selectedSlots,
    requiredSpacing,
    collisionErrorCount = 0,
    footprintWarnings = [],
}: CanvasStatusBarProps) {
    const perfState = useSyncExternalStore(
        subscribePerfMetrics,
        getPerfMetricsSnapshot,
        getPerfMetricsSnapshot,
    );
    const selectedSlot = selectedSlots.length === 1 ? selectedSlots[0] : null;
    const boundaryDistance = getTwoSlotBoundaryDistance(selectedSlots);

    return (
        <div className="flex min-w-0 flex-1 flex-wrap items-end justify-between gap-2 pb-1 lg:gap-4">
            <div className="flex min-w-0 flex-1 flex-wrap gap-x-2 gap-y-1 font-mono text-[10px] text-muted-foreground lg:gap-x-4">
                <span className="hidden sm:inline @max-lg/canvas:hidden">
                    CANVAS: {trayWidth}mm × {trayDepth}mm
                </span>
                <span>ZOOM: {Math.round(zoom * 100)}%</span>
                <span
                    role="status"
                    aria-live="polite"
                    aria-label={`布局碰撞错误：${collisionErrorCount}`}
                    className={collisionErrorCount > 0 ? "text-red-400" : "text-emerald-400"}
                >
                    ERRORS: {collisionErrorCount}
                </span>
                {footprintWarnings.length > 0 ? (
                    <span role="status" aria-live="polite" className="contents">
                        {footprintWarnings.map((warning, index) => (
                            <span key={`${warning}-${index}`} className="text-amber-300">
                                贴合轮廓警告：{warning}
                            </span>
                        ))}
                    </span>
                ) : null}

                {selectedSlot && (
                    <span className="max-w-full truncate text-orange-400">
                        X:{Number(selectedSlot.x.toFixed(3))} Y:{Number(selectedSlot.y.toFixed(3))} | R:{Number(selectedSlot.rotation.toFixed(3))}°
                        <span className="@max-lg/canvas:hidden"> | W:{selectedSlot.width} H:{selectedSlot.height} | ID:{selectedSlot.id.slice(0, 4)}</span>
                    </span>
                )}

                {selectedSlots.length > 1 && (
                    <span className={`max-w-full truncate text-orange-400 ${boundaryDistance ? "hidden sm:inline" : ""}`}>
                        已选 {selectedSlots.length} 槽
                    </span>
                )}
                {boundaryDistance && (
                    <span className="flex flex-wrap gap-x-2 rounded-sm bg-[#12110e]/90 px-1 text-orange-300">
                        <span>{typeof boundaryDistance.distance === "number"
                            ? `${boundaryDistance.label} ${Number(boundaryDistance.distance.toFixed(3))} mm`
                            : "槽位轮廓重叠"}</span>
                        <span>要求 ≥ {Number(requiredSpacing.toFixed(3))} mm</span>
                        <span className="hidden sm:inline">投影 X:{boundaryDistance.gapX.toFixed(1)} Y:{boundaryDistance.gapY.toFixed(1)}</span>
                    </span>
                )}
            </div>

            {perfState.enabled && perfState.metrics.length > 0 && (
                <div className="hidden max-w-full flex-wrap justify-end gap-x-3 gap-y-1 font-mono text-[10px] text-slate-300/80 md:flex">
                    <span className="text-slate-500">PERF last/avg/max</span>
                    {perfState.metrics.map((metric) => (
                        <span key={metric.name} className="text-sky-300/90">
                            {PERF_LABELS[metric.name]} {formatPerfMs(metric.last)}/{formatPerfMs(metric.avg)}/{formatPerfMs(metric.max)}ms
                        </span>
                    ))}
                </div>
            )}
        </div>
    );
}

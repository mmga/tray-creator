"use client";

import { memo } from "react";
import type {
  CustomBottomHollowingDisplay,
  HollowingPoint,
} from "@/lib/custom-bottom-hollowing";
import type { LayoutEditorViewportModel } from "@/viewports/layout-editor/types";

const DEG_TO_RAD = Math.PI / 180;
const PRESERVED_FILL = "#4a3f30";
const PRESERVED_STROKE = "#8b7355";
const HOLLOW_FILL = "#0b0907";
const HOLE_STROKE = "#cba84e";
const SELECTED_STROKE = "#f97316";
const ERROR_STROKE = "#ef4444";

type MagnetEditing = NonNullable<
  LayoutEditorViewportModel["interactions"]["magnetEditing"]
>;

interface CanvasHollowingLayerProps {
  /** visual 层画在槽位下方，hits 层画在槽位上方保证孔位命中优先。 */
  part?: "visual" | "hits";
  trayDepth: number;
  hollowing: CustomBottomHollowingDisplay;
  selected?: MagnetEditing["selected"];
  onMagnetPointerDown?: (
    event: React.PointerEvent,
    slotId: string,
    magnetId: string,
  ) => void;
  errorSlotIds?: ReadonlySet<string>;
  errorMagnetIds?: ReadonlySet<string>;
}

function polygonPath(points: readonly HollowingPoint[]): string {
  if (points.length < 3) return "";
  return points
    .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`)
    .join(" ") + " Z";
}

export const CanvasHollowingLayer = memo(function CanvasHollowingLayer({
  part = "visual",
  trayDepth,
  hollowing,
  selected,
  onMagnetPointerDown,
  errorSlotIds,
  errorMagnetIds,
}: CanvasHollowingLayerProps) {
  if (!hollowing.enabled) return null;

  /** 用户坐标 → 画布坐标（SVG 的 y 轴向下，用户坐标的 y 轴向上）。 */
  const toCanvas = (point: HollowingPoint): HollowingPoint => ({
    x: point.x,
    y: trayDepth - point.y,
  });

  if (part === "hits") {
    return (
      <g aria-label="底部镂空孔位命中">
        {hollowing.slots.map((slot) => {
          const radians = slot.rotation * DEG_TO_RAD;
          const cos = Math.cos(radians);
          const sin = Math.sin(radians);
          const toSlotCanvas = (point: HollowingPoint) => toCanvas({
            x: slot.centerX + point.x * cos - point.y * sin,
            y: slot.centerY + point.x * sin + point.y * cos,
          });
          return (
            <g key={`hit-${slot.slotId}`}>
              {slot.seats.map((seat) => {
                const center = toSlotCanvas({ x: seat.x, y: seat.y });
                return (
                  <circle
                    key={seat.magnetId}
                    cx={center.x}
                    cy={center.y}
                    r={seat.radius + 1.5}
                    fill="transparent"
                    stroke="none"
                    className="cursor-move"
                    pointerEvents="all"
                    data-magnet-id={seat.magnetId}
                    data-slot-id={slot.slotId}
                    onPointerDown={(event) =>
                      onMagnetPointerDown?.(event, slot.slotId, seat.magnetId)}
                  />
                );
              })}
            </g>
          );
        })}
      </g>
    );
  }

  return (
    <g aria-label="底部镂空结构" pointerEvents="none">
      {hollowing.slots.map((slot) => {
        const radians = slot.rotation * DEG_TO_RAD;
        const cos = Math.cos(radians);
        const sin = Math.sin(radians);
        const toSlotCanvas = (point: HollowingPoint) => toCanvas({
          x: slot.centerX + point.x * cos - point.y * sin,
          y: slot.centerY + point.x * sin + point.y * cos,
        });
        const outlinePath = polygonPath(slot.outline.map(toSlotCanvas));
        const insetPath = slot.inset ? polygonPath(slot.inset.map(toSlotCanvas)) : "";
        const slotHasError = errorSlotIds?.has(slot.slotId) ?? false;
        return (
          <g key={slot.slotId} pointerEvents="none">
            {/* 槽内保留材料 */}
            <path
              d={outlinePath}
              fill={PRESERVED_FILL}
              fillOpacity={0.45}
              stroke={slotHasError ? ERROR_STROKE : PRESERVED_STROKE}
              strokeWidth={slotHasError ? 0.5 : 0.2}
            />
            {/* 贯通镂空区域 */}
            {insetPath ? (
              <path d={insetPath} fill={HOLLOW_FILL} fillOpacity={0.9} stroke="none" />
            ) : null}
            {slot.ribs.map((rib, index) => (
              <path
                key={`rib-${index}`}
                d={polygonPath(rib.map(toSlotCanvas))}
                fill={PRESERVED_FILL}
                fillOpacity={0.85}
                stroke="none"
              />
            ))}
            {slot.seats.map((seat) => {
              const center = toSlotCanvas({ x: seat.x, y: seat.y });
              const isSelected = selected?.slotId === slot.slotId &&
                selected.magnetId === seat.magnetId;
              const isError = errorMagnetIds?.has(seat.magnetId) ?? false;
              return (
                <g key={`seat-${seat.magnetId}`}>
                  <circle
                    cx={center.x}
                    cy={center.y}
                    r={seat.radius}
                    fill={PRESERVED_FILL}
                    fillOpacity={0.9}
                    stroke="none"
                  />
                  <circle
                    cx={center.x}
                    cy={center.y}
                    r={seat.holeRadius ?? hollowing.magnetHoleRadius ?? Math.max(0.5, seat.radius - 1)}
                    fill={HOLLOW_FILL}
                    stroke={isError ? ERROR_STROKE : isSelected ? SELECTED_STROKE : HOLE_STROKE}
                    strokeWidth={isSelected || isError ? 0.5 : 0.25}
                    strokeDasharray={isSelected ? undefined : "1 0.6"}
                    pointerEvents="none"
                  />
                </g>
              );
            })}
          </g>
        );
      })}
    </g>
  );
});

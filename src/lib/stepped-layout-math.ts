import { getSelectionBounds } from "@/lib/canvas-slot-geometry";
import { measurements } from "@jscad/modeling";
import { buildSteppedCadFootprintPlan } from "@/lib/stepped-cad-feature-graph";
import {
  calculateLayoutExtents,
  type LayoutExtents,
} from "@/lib/custom-layout-math";
import type { ContouredFootprintState } from "@/lib/contoured-footprint-state";
import type { ConstructedSteppedContouredFootprints } from "@/lib/stepped-contoured-footprint";
import type { SteppedLayoutParams } from "@/types/custom-tray";

// SteppedLayoutExtents has the same shape as LayoutExtents — re-export to
// avoid duplicating the interface definition.
export type { LayoutExtents as SteppedLayoutExtents } from "@/lib/custom-layout-math";

export function steppedBoundarySpacing(params: SteppedLayoutParams) {
  return params.boundarySpacingIndependent ? params.boundarySpacing ?? params.spacing : params.spacing;
}

// 排布需要槽位包围尺寸，成品尺寸还包括固定底板和伸出底板的上层。
export function getSteppedOutputSize(
  params: SteppedLayoutParams,
  effective: Pick<LayoutExtents, "width" | "depth">,
) {
  if (params.footprintStyle !== "rectangular" || params.traySizingMode !== "fixed" || !params.slots.length) {
    return effective;
  }
  const base = { width: params.trayWidth, depth: params.trayDepth };
  if (params.groups.length < 2) return base;
  const bounds = getSelectionBounds(params.slots);
  const edge = steppedBoundarySpacing(params);
  if (bounds && bounds.minX >= edge && bounds.minY >= edge &&
      bounds.maxX + edge <= base.width && bounds.maxY + edge <= base.depth &&
      !params.groups.some(group => group.legacyRectangularFootprint)) return base;

  // 最低层之上的第一层包含其余所有更高分组，坐标原点在底板中心。
  const upper = buildSteppedCadFootprintPlan(params).layers[1];
  if (!upper) return base;
  const [min, max] = measurements.measureBoundingBox(upper.footprint);
  const span = (length: number, low: number, high: number) =>
    Number((Math.max(length / 2, -low) + Math.max(length / 2, high)).toFixed(3));
  return { width: span(base.width, min[0], max[0]), depth: span(base.depth, min[1], max[1]) };
}

export function calculateSteppedEffectiveDimensions(
  params: SteppedLayoutParams,
  contouredState: ContouredFootprintState<ConstructedSteppedContouredFootprints> = {
    status: "inactive",
  },
): LayoutExtents {
  if (params.footprintStyle === "rectangular") {
    return calculateLayoutExtents(getSelectionBounds(params.slots), steppedBoundarySpacing(params));
  }
  const bounds = params.slots.length > 0 && contouredState.status === "ready"
    ? contouredState.value.bounds
    : null;
  return calculateLayoutExtents(bounds, 0);
}

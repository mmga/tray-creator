import { getSelectionBounds } from "@/lib/canvas-slot-geometry";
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

export function calculateSteppedEffectiveDimensions(
  params: SteppedLayoutParams,
  contouredState: ContouredFootprintState<ConstructedSteppedContouredFootprints> = {
    status: "inactive",
  },
): LayoutExtents {
  const boundarySpacing = params.boundarySpacingIndependent
    ? (params.boundarySpacing ?? params.spacing)
    : params.spacing;
  if (params.footprintStyle === "rectangular") {
    return calculateLayoutExtents(getSelectionBounds(params.slots), boundarySpacing);
  }
  const bounds = params.slots.length > 0 && contouredState.status === "ready"
    ? contouredState.value.bounds
    : null;
  return calculateLayoutExtents(bounds, 0);
}

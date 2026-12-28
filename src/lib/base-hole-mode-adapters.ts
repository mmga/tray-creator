import { BASE_HOLE_CONFIG } from "@/lib/config";
import { calculateCustomTrayFootprint, resolveCustomConstructionCenter } from "@/lib/custom-layout-math";
import type { ConstructedContouredFootprint } from "@/lib/contoured-footprint";
import type { ContouredFootprintState } from "@/lib/contoured-footprint-state";
import {
  getGridBoundarySpacingAxes,
  getGridCutGeometry,
  getGridSlotPitchAxes,
} from "@/lib/grid-layout-math";
import { getFreeSlotProfileGeometry } from "@/lib/slot-definitions";
import type { BaseHoleProjectedSlot } from "@/lib/base-hole-construction-plan";
import type { CustomLayoutParams } from "@/types/custom-tray";
import type { StackableBoxParams, TrayParams } from "@/types/tray";
import { isPointWithinRoundedRectangle, resolveStackableBoxParams } from "@/lib/stackable-box";
import { planTrayBodyProfiles } from "./tray-body-profiles";
import { planStackableBoxEnvelope } from "./stackable-box-construction";
import { profileMaterial } from "./flat-magnet-hole-plan";

export interface CustomBaseHoleAdapterOptions {
  readonly contouredState?: ContouredFootprintState<ConstructedContouredFootprint>;
}

function trayHoleCheck(
  width: number,
  depth: number,
  height: number,
  params: TrayParams | CustomLayoutParams,
): BaseHoleProjectedSlot["containsExpandedHole"] {
  // 平底外壁仅向上收窄，磁吸腔顶面是整个孔深内最紧的截面。
  const [bottom, top] = planTrayBodyProfiles(width, depth, height, params.cornerRadius, params.sideBevelWidth);
  const t = Math.max(0, Math.min(1, (params.baseThickness - BASE_HOLE_CONFIG.topWall) / height));
  const w = bottom.width + (top.width - bottom.width) * t;
  const d = bottom.depth + (top.depth - bottom.depth) * t;
  const area = {
    x: -w / 2, y: -d / 2, width: w, depth: d,
    cornerRadius: bottom.radius + (top.radius - bottom.radius) * t,
  };
  return (radius, { x, y }) => isPointWithinRoundedRectangle(x, y, area, radius);
}

function boxHoleCheck(box: StackableBoxParams): BaseHoleProjectedSlot["containsExpandedHole"] {
  const contains = profileMaterial(planStackableBoxEnvelope(box).envelope);
  return (radius, { x, y, bottom, top }) => contains(x, y, radius, bottom, top);
}

export const gridBaseHoleAdapter = {
  project(params: TrayParams): BaseHoleProjectedSlot[] {
    const slot = getGridCutGeometry(params);
    const dual = params.dualMagneticBaseHoles === true &&
      slot.shape === "rectangle" && slot.baseWidth !== slot.baseHeight;
    const dx = slot.baseWidth > slot.baseHeight ? slot.baseWidth / 4 : 0;
    const dy = slot.baseHeight > slot.baseWidth ? slot.baseHeight / 4 : 0;
    const { pitchX, pitchY } = getGridSlotPitchAxes(params);
    const { boundarySpacingX, boundarySpacingY } = getGridBoundarySpacingAxes(params);
    const topWidth = 2 * boundarySpacingX +
      slot.slotWidth + (params.columns - 1) * pitchX;
    const topDepth = 2 * boundarySpacingY +
      slot.slotHeight + (params.rows - 1) * pitchY;
    const bevel = Math.max(0, params.sideBevelWidth);
    const box = resolveStackableBoxParams(params.stackableBox);
    const containsExpandedHole = box.enabled
      ? boxHoleCheck(box)
      : trayHoleCheck(topWidth + 2 * bevel, topDepth + 2 * bevel,
        params.basePlateOnly ? params.baseThickness : params.baseThickness + params.holeDepth, params);
    const slots: BaseHoleProjectedSlot[] = [];
    for (let row = 0; row < params.rows; row += 1) {
      for (let column = 0; column < params.columns; column += 1) {
        const x = (column - (params.columns - 1) / 2) * pitchX;
        const y = (row - (params.rows - 1) / 2) * pitchY;
        slots.push({
          id: `grid-${row}-${column}`,
          shape: slot.shape,
          nominalWidth: slot.baseWidth,
          nominalHeight: slot.baseHeight,
          finalWidth: slot.slotWidth,
          finalHeight: slot.slotHeight,
          x,
          y,
          magneticHoleCenters: dual
            ? [{ x: x - dx, y: y - dy }, { x: x + dx, y: y + dy }]
            : undefined,
          floorHeight: params.baseThickness,
          containsExpandedHole,
        });
      }
    }
    return slots;
  },
};

export const customBaseHoleAdapter = {
  project(
    params: CustomLayoutParams,
    options: CustomBaseHoleAdapterOptions = {},
  ): BaseHoleProjectedSlot[] {
    const contouredState = options.contouredState ?? { status: "inactive" };
    const contoured = contouredState.status === "ready" ? contouredState.value : undefined;
    const footprint = calculateCustomTrayFootprint(params, contouredState);
    const box = resolveStackableBoxParams(params.stackableBox);
    if (footprint.footprintStyle !== "rectangular") {
      if (!contoured) return [];
      return params.slots.map((slot) => {
        const profile = getFreeSlotProfileGeometry(slot);
        return {
          id: slot.id,
          shape: slot.shape,
          nominalWidth: slot.width,
          nominalHeight: slot.height,
          finalWidth: profile.width,
          finalHeight: profile.height,
          rotation: slot.rotation,
          x: slot.x - ((contoured.bounds?.minX ?? 0) + (contoured.bounds?.maxX ?? 0)) / 2,
          y: slot.y - ((contoured.bounds?.minY ?? 0) + (contoured.bounds?.maxY ?? 0)) / 2,
          floorHeight: params.baseThickness,
          containsExpandedHole: (radius: number) =>
            contoured.containsExpandedCircle(slot.x, slot.y, radius),
        };
      });
    }

    const { centerX, centerY } = resolveCustomConstructionCenter(footprint, box);
    const containsExpandedHole = box.enabled
      ? boxHoleCheck(box)
      : trayHoleCheck(footprint.width, footprint.depth, params.baseThickness + params.holeDepth, params);
    return params.slots.map((slot) => {
      const profile = getFreeSlotProfileGeometry(slot);
      return {
        id: slot.id,
        shape: slot.shape,
        nominalWidth: slot.width,
        nominalHeight: slot.height,
        finalWidth: profile.width,
        finalHeight: profile.height,
        rotation: slot.rotation,
        x: slot.x - centerX,
        y: slot.y - centerY,
        floorHeight: params.baseThickness,
        containsExpandedHole,
      };
    });
  },
};

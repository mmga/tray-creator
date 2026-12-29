import { geometries, primitives, transforms } from "@jscad/modeling";
import type { TrayParams } from "@/types/tray";
import type { CustomLayoutParams, FreeSlot } from "@/types/custom-tray";
import {
  isBottomHollowingEnabled,
  planCustomBottomHollowing,
  type CustomBottomHollowingLayout,
} from "./custom-bottom-hollowing";
import type { ConstructedContouredFootprint } from "./contoured-footprint";
import type { ContouredFootprintState } from "./contoured-footprint-state";
import { createGridBaseHoleConstructionPlan, createCustomBaseHoleConstructionPlan } from "./base-hole-planning";
import { calculateCustomTrayFootprint, resolveCustomBoundarySpacing, resolveCustomConstructionCenter,
  resolveCustomFootprintStyle } from "./custom-layout-math";
import { isGridCount, PARAM_CONFIG } from "./grid-config";
import { getGridBoundarySpacingAxes, getGridBoxContentSize, getGridCutGeometry, getGridSlotPitchAxes, shouldRemoveGridIslands } from "./grid-layout-math";
import { getFreeSlotProfileGeometry } from "./slot-definitions";
import { resolveStackableBoxParams } from "./stackable-box";
import { planHalfTraySections, planTrayBodyProfiles } from "./tray-body-profiles";
import { RENDER_CONFIG, TRAY_CORNER_WARNING } from "./config";
import { createOffsetSlotShape, createTrayCornerCheck } from "./model-utils";
import { planStackableBoxEnvelope } from "./stackable-box-construction";
import { planFlatMagnetPostHoles } from "./flat-magnet-hole-plan";
import { createMagnetHoleKey } from "./magnet-post-hole-layout";
import type { ProjectedMagnetPostHole } from "./base-hole-construction-plan";
import { MAGNET_POST_HOLE_BOTTOM_WALL } from "./base-hole-config";

export interface FlatTrayGroove {
  shape: "circle" | "rectangle" | "ellipse";
  width: number;
  height: number;
  cx: number;
  cy: number;
  bottom: number;
  length: number;
  rotation: number;
  outerOffset: number;
  profileExponent?: number;
}

export function planGridTrayConstruction(params: TrayParams) {
  const { rows, columns, baseThickness, holeDepth } = params;
  if (!isGridCount(rows) || !isGridCount(columns)) {
    throw new Error(`网格行列必须是 ${PARAM_CONFIG.rows.min} 至 ${PARAM_CONFIG.rows.max} 的整数`);
  }
  const box = resolveStackableBoxParams(params.stackableBox);
  const slot = getGridCutGeometry(params);
  const { pitchX, pitchY } = getGridSlotPitchAxes(params);
  const { contentWidth, contentDepth } = getGridBoxContentSize(params);
  const { boundarySpacingX, boundarySpacingY } = getGridBoundarySpacingAxes(params);
  const bevel = Math.max(0, params.sideBevelWidth);
  const width = box.enabled ? box.outerWidth : 2 * boundarySpacingX + slot.slotWidth + (columns - 1) * pitchX + 2 * bevel;
  const depth = box.enabled ? box.outerDepth : 2 * boundarySpacingY + slot.slotHeight + (rows - 1) * pitchY + 2 * bevel;
  const height = params.basePlateOnly ? baseThickness : baseThickness + holeDepth;
  const halfAxis: "x" | "y" | null = !box.enabled && !params.basePlateOnly && params.halfCircleSlots &&
    slot.shape === "circle" && (rows === 1 || columns === 1)
    ? (rows === 1 ? "y" : "x")
    : null;
  const removeIslands = shouldRemoveGridIslands(params);
  const layout = params.baseHoleStructure === "magnet-post-hole" ? params.magnetPostHoles : undefined;
  const openings: { id: string; groove: FlatTrayGroove }[] = [];
  const grooves: FlatTrayGroove[] = [];
  if (!params.basePlateOnly) {
    const positionX = box.enabled
      ? -contentWidth / 2 + slot.slotWidth / 2
      : -width / 2 + bevel + boundarySpacingX + slot.slotWidth / 2;
    const positionY = box.enabled
      ? -contentDepth / 2 + slot.slotHeight / 2
      : -depth / 2 + bevel + boundarySpacingY + slot.slotHeight / 2;
    // 切削余量只留在槽口，避免削薄磁吸腔顶壁。
    const placement = { bottom: baseThickness, length: holeDepth + 0.02, rotation: 0, outerOffset: 0 };
    if (removeIslands) {
      grooves.push({ ...placement, shape: "rectangle", cx: 0, cy: 0,
        width: (columns - 1) * pitchX, height: (rows - 1) * pitchY });
    }
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < columns; col++) {
      const groove = { ...placement, shape: slot.shape, width: slot.slotWidth, height: slot.slotHeight,
        cx: positionX + col * pitchX, cy: positionY + row * pitchY };
      if (layout) openings.push({ id: `grid-${row}-${col}`, groove });
      if (!removeIslands || row === 0 || row === rows - 1 || col === 0 || col === columns - 1) grooves.push(groove);
      }
    }
  }
  const baseHoles = layout && params.basePlateOnly ? {
    structure: "magnet-post-hole" as const, supportingThickness: 0, instructions: [],
    resolvedMagneticPresets: [], blocked: true,
    violations: [{ kind: "magnet-post-hole-fit" as const, slotIds: [], message: "磁吸底板不能应用磁铁桩孔" }],
  } : layout ? planFlatMagnetPostHoles({
    layout, owner: "grid", openings,
    profiles: box.enabled ? planStackableBoxEnvelope(box).envelope
      : halfAxis ? planTrayBodyProfiles(...planHalfTraySections(
        width, depth, baseThickness, holeDepth, params.cornerRadius, params.sideBevelWidth, halfAxis,
      ).base) : planTrayBodyProfiles(width, depth, height, params.cornerRadius, params.sideBevelWidth),
  }) : createGridBaseHoleConstructionPlan(params);
  return { width, depth, height, halfAxis, box, grooves, baseHoles };
}

function planCustomGroove(slot: FreeSlot, centerX: number, centerY: number, bottom: number, length: number): FlatTrayGroove {
  return { ...getFreeSlotProfileGeometry(slot), shape: slot.shape,
    cx: slot.x - centerX, cy: slot.y - centerY, rotation: slot.rotation || 0, bottom, length };
}

export function getCustomCornerIssues(params: CustomLayoutParams) {
  if (!params.slots.length || params.traySizingMode === "fixed" || params.stackableBox?.enabled ||
      resolveCustomFootprintStyle(params) !== "rectangular") return;
  const margin = resolveCustomBoundarySpacing(params);
  if (margin <= 0 || params.cornerRadius <= margin + params.sideBevelWidth) return;

  const tray = calculateCustomTrayFootprint(params);
  const { centerX, centerY } = resolveCustomConstructionCenter(tray, resolveStackableBoxParams(params.stackableBox));
  const [, top] = planTrayBodyProfiles(tray.width, tray.depth, params.baseThickness + params.holeDepth,
    params.cornerRadius, params.sideBevelWidth);
  const check = createTrayCornerCheck(top);
  const labels = new Map<string, string>();
  let crossing = false;
  for (const slot of params.slots) {
    const { width, height, outerOffset, profileExponent } = getFreeSlotProfileGeometry(slot);
    const x = slot.x - centerX, y = slot.y - centerY;
    let risk = slot.shape === "circle" ? check(x, y, width / 2) : null;
    if (slot.shape === "ellipse") {
      // 外接框半对角线覆盖任意转角，仅对可能触及圆角的椭圆构造切削轮廓。
      const reach = Math.hypot(width, height) / 2 + Math.max(0, outerOffset);
      if (Math.abs(x) + reach <= top.width / 2 - top.radius ||
          Math.abs(y) + reach <= top.depth / 2 - top.radius) continue;
      const shape = createOffsetSlotShape(width, height, slot.shape, outerOffset, profileExponent);
      const rotated = transforms.rotateZ(slot.rotation * Math.PI / 180, shape);
      for (const [[dx, dy]] of geometries.geom2.toSides(rotated)) {
        risk = check(x + dx, y + dy) ?? risk;
        if (risk === "crossing") break;
      }
    }
    if (!risk) continue;
    crossing ||= risk === "crossing";
    labels.set(slot.id, risk === "crossing" ? "槽口切边" : "圆角薄壁");
  }
  if (labels.size) return { labels, message: TRAY_CORNER_WARNING[crossing ? "crossing" : "thin"] };
}

export interface CustomTrayConstructionPlan {
  width: number;
  depth: number;
  height: number;
  /** 模型坐标原点到用户坐标的平移量（用户坐标 = 模型坐标 + center）。 */
  centerX: number;
  centerY: number;
  footprintStyle: CustomLayoutParams["footprintStyle"];
  box: ReturnType<typeof resolveStackableBoxParams>;
  grooves: FlatTrayGroove[];
  baseHoles: ReturnType<typeof createCustomBaseHoleConstructionPlan>;
  bottomHollowing: CustomBottomHollowingLayout;
}

function planRectangularHollowingBaseOutline(
  params: CustomLayoutParams, width: number, depth: number, height: number,
) {
  const [bottom, top] = planTrayBodyProfiles(
    width, depth, height, params.cornerRadius, params.sideBevelWidth,
  );
  // 斜面在两端轮廓之间线性放样。底板顶面是底板厚度范围内最窄的截面。
  const progress = params.baseThickness / height;
  const atFloor = (lower: number, upper: number) => lower + (upper - lower) * progress;
  const section = primitives.roundedRectangle({
    size: [atFloor(bottom.width, top.width), atFloor(bottom.depth, top.depth)],
    roundRadius: atFloor(bottom.radius, top.radius),
    segments: RENDER_CONFIG.cornerSegments,
  });
  return geometries.geom2.toOutlines(section)[0].map(([x, y]) => ({ x, y }));
}

export function planCustomTrayConstruction(
  params: CustomLayoutParams,
  contouredState: ContouredFootprintState<ConstructedContouredFootprint>,
): CustomTrayConstructionPlan {
  const footprint = calculateCustomTrayFootprint(params, contouredState);
  const box = resolveStackableBoxParams(params.stackableBox);
  const { width, depth } = footprint;
  const height = params.baseThickness + params.holeDepth;
  const { centerX, centerY } = resolveCustomConstructionCenter(footprint, box);
  const grooves = params.slots.map((slot) => planCustomGroove(slot, centerX, centerY, params.baseThickness, params.holeDepth + 0.02));
  const baseOutline = footprint.footprintStyle === "rectangular" && !box.enabled &&
    footprint.hasSlots && isBottomHollowingEnabled(params)
    ? planRectangularHollowingBaseOutline(params, width, depth, height)
    : undefined;
  const layout = params.baseHoleStructure === "magnet-post-hole" && !isBottomHollowingEnabled(params)
    ? params.magnetPostHoles : undefined;
  const bottomHollowing = planCustomBottomHollowing({ params, centerX, centerY, baseOutline });
  const sharedHollowing = bottomHollowing.enabled && bottomHollowing.config.magnetPostHoles;
  const hollowingInstructions: ProjectedMagnetPostHole[] = sharedHollowing
    ? bottomHollowing.holes.map(({ slotId, magnetId, x, y, radius, bottom, top }) => ({
      kind: "magnet-post-hole", ownerId: "custom-hollowing", targetId: slotId, slotId,
      holeId: createMagnetHoleKey("custom-hollowing", slotId, magnetId),
      x, y, floorHeight: top, diameter: radius * 2, depth: top - bottom, bottom, top,
    }))
    : [];
  return { width, depth, height, footprintStyle: footprint.footprintStyle, box,
    centerX, centerY, grooves,
    baseHoles: sharedHollowing ? {
      structure: "magnet-post-hole", instructions: hollowingInstructions,
      supportingThickness: hollowingInstructions.length ? bottomHollowing.magnetDepth + MAGNET_POST_HOLE_BOTTOM_WALL : 0,
      resolvedMagneticPresets: [], violations: [], blocked: false,
    } : layout ? planFlatMagnetPostHoles({
      layout, owner: "custom",
      openings: grooves.map((groove, index) => ({ id: params.slots[index].id, groove })),
      profiles: box.enabled ? planStackableBoxEnvelope(box).envelope
        : planTrayBodyProfiles(width, depth, height, params.cornerRadius, params.sideBevelWidth),
      contoured: contouredState.status === "ready" ? contouredState.value : undefined,
    }) : createCustomBaseHoleConstructionPlan(params, { contouredState }),
    bottomHollowing };
}

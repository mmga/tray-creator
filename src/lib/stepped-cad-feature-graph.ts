import {
  geometries,
  primitives,
  transforms,
} from "@jscad/modeling";
import type { Geom2 } from "@jscad/modeling/src/geometries/types";
import type { SteppedLayoutParams, SteppedSlot } from "@/types/custom-tray";
import { RENDER_CONFIG } from "@/lib/config";
import { roundLayoutDimensionToTenth } from "@/lib/custom-layout-math";
import { sampleSlotProfilePoints } from "@/lib/slot-profile-geometry";
import { getFreeSlotProfileGeometry } from "@/lib/slot-definitions";
import type { ContouredFootprintState } from "@/lib/contoured-footprint-state";
import type { ConstructedSteppedContouredFootprints } from "@/lib/stepped-contoured-footprint";
import { getConnectivityRadius } from "@/lib/stepped-connectivity";
import type { ContouredFootprintBounds } from "@/lib/contoured-footprint";
import {
  getSteppedColumnHeights,
  resolveMagnetPostHoleDepth,
  resolveMagnetPostHoleDiameter,
  resolveSteppedBaseHoleStructure,
} from "@/lib/stepped-base-hole";
import type { BaseHolePresetKey } from "@/types/tray";
import {
  createBaseHoleConstructionPlan, createProjectedMagnetPostHolePlan, type BaseHoleConstructionPlan,
} from "@/lib/base-hole-construction-plan";
import { circleFitsMaterialEdges } from "@/lib/flat-magnet-hole-plan";
import { footprintPaths, unionGeom2Parts } from "@/lib/footprint-boolean";
import {
  areaPaths, booleanOpWithPolyTree, ClipType, difference, FillRule, intersect, PolyTree64,
  type Paths64, type PolyPath64,
} from "clipper2-ts";

const { geom2 } = geometries;
const { circle } = primitives;
const { translate } = transforms;

function getSlotBoundingHalfSize(
  width: number,
  height: number,
  rotation: number,
  shape: SteppedSlot["shape"],
  offset: number,
  profileExponent?: number,
) {
  const rad = (rotation * Math.PI) / 180;
  const points = sampleSlotProfilePoints(
    width,
    height,
    shape,
    offset,
    RENDER_CONFIG.cylinderSegments,
    profileExponent,
  );
  let halfW = 0;
  let halfH = 0;

  for (const point of points) {
    const x = point.x * Math.cos(rad) - point.y * Math.sin(rad);
    const y = point.x * Math.sin(rad) + point.y * Math.cos(rad);
    halfW = Math.max(halfW, Math.abs(x));
    halfH = Math.max(halfH, Math.abs(y));
  }

  return { halfW, halfH };
}

function createOffsetSlotShape(
  width: number,
  height: number,
  shape: SteppedSlot["shape"],
  offset: number,
  profileExponent?: number,
): Geom2 {
  if (shape === "circle" && offset <= 0) {
    return circle({
      radius: width / 2,
      segments: RENDER_CONFIG.cylinderSegments,
    });
  }

  const points = sampleSlotProfilePoints(
    width,
    height,
    shape,
    offset,
    RENDER_CONFIG.cylinderSegments,
    profileExponent,
  ).map((point): [number, number] => [point.x, point.y]);

  return geom2.fromPoints(points);
}

function calculateEffectiveBaseplate(params: SteppedLayoutParams) {
  // boundary spacing 缺失时跟随 spacing（CONTEXT:613）；rectangular 与 contoured 共用此规则
  const boundarySpacingIndependent = params.boundarySpacingIndependent === true;
  const boundarySpacing = boundarySpacingIndependent
    ? (params.boundarySpacing ?? params.spacing)
    : params.spacing;

  if (params.slots.length === 0) {
    return {
      hasSlots: false,
      width: 0,
      depth: 0,
      minX: 0,
      maxX: 0,
      minY: 0,
      maxY: 0,
    };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  params.slots.forEach((slot) => {
    const profile = getFreeSlotProfileGeometry(slot);
    const { halfW, halfH } = getSlotBoundingHalfSize(
      profile.width,
      profile.height,
      slot.rotation,
      slot.shape,
      profile.outerOffset,
      profile.profileExponent,
    );
    minX = Math.min(minX, slot.x - halfW);
    maxX = Math.max(maxX, slot.x + halfW);
    minY = Math.min(minY, slot.y - halfH);
    maxY = Math.max(maxY, slot.y + halfH);
  });

  return {
    hasSlots: true,
    width: roundLayoutDimensionToTenth(maxX - minX + boundarySpacing * 2),
    depth: roundLayoutDimensionToTenth(maxY - minY + boundarySpacing * 2),
    minX,
    maxX,
    minY,
    maxY,
  };
}

type NormalizedSlotData = ReturnType<typeof buildNormalizedSlotData>["slots"][number];

export interface SteppedCadLayerFeature {
  id: string;
  fromHeight: number;
  toHeight: number;
  groupIds: string[];
  footprint: Geom2;
}

export interface SteppedCadGroupFeature {
  groupId: string;
  columnHeight: number;
  footprint: Geom2;
}

export interface SteppedCadSlotHoleFeature {
  id: string;
  groupId: string;
  cx: number;
  cy: number;
  rotation: number;
  topHeight: number;
  depth: number;
  connectorRadius: number;
  profile: Geom2;
}

export interface SteppedCadBaseHoleFeature {
  groupId: string;
  cx: number;
  cy: number;
  baseHoleSize: BaseHolePresetKey;
  baseThickness: number;
}

export interface SteppedCadMagnetPostHoleFeature {
  id: string;
  slotId?: string;
  groupId: string;
  cx: number;
  cy: number;
  topHeight: number;
  diameter: number;
  depth: number;
}

export interface SteppedCadFeatureGraph extends SteppedCadFootprintPlan {
  slotHoles: SteppedCadSlotHoleFeature[];
  baseHoles: SteppedCadBaseHoleFeature[];
  magnetPostHoles: SteppedCadMagnetPostHoleFeature[];
  baseHolePlan?: BaseHoleConstructionPlan;
}

export interface SteppedCadFootprintPlan {
  /** 模型原点对应的画布坐标，自动外接时不一定在画布中心。 */
  sourceCenterX: number;
  sourceCenterY: number;
  trayWidth: number;
  trayDepth: number;
  maxHeight: number;
  groups: SteppedCadGroupFeature[];
  layers: SteppedCadLayerFeature[];
}

interface ConstructedSteppedCadFootprintPlan extends SteppedCadFootprintPlan {
  slots: NormalizedSlotData[];
}

function buildNormalizedSlotData(
  params: SteppedLayoutParams,
  contouredBounds: ContouredFootprintBounds | null = null,
) {
  const effective = contouredBounds
    ? {
        hasSlots: true,
        width: roundLayoutDimensionToTenth(contouredBounds.maxX - contouredBounds.minX),
        depth: roundLayoutDimensionToTenth(contouredBounds.maxY - contouredBounds.minY),
        ...contouredBounds,
      }
    : calculateEffectiveBaseplate(params);
  const usesFixedRectangularFootprint =
    params.footprintStyle === "rectangular" && params.traySizingMode === "fixed";
  const trayWidth = usesFixedRectangularFootprint
    ? params.trayWidth
    : effective.hasSlots ? effective.width : params.trayWidth;
  const trayDepth = usesFixedRectangularFootprint
    ? params.trayDepth
    : effective.hasSlots ? effective.depth : params.trayDepth;
  const sourceCenterX = usesFixedRectangularFootprint
    ? params.trayWidth / 2
    : effective.hasSlots
    ? (effective.minX + effective.maxX) / 2
    : trayWidth / 2;
  const sourceCenterY = usesFixedRectangularFootprint
    ? params.trayDepth / 2
    : effective.hasSlots
    ? (effective.minY + effective.maxY) / 2
    : trayDepth / 2;

  const heights = getSteppedColumnHeights(params);
  const slots = params.slots.map((slot) => {
    const normalizedX = slot.x - sourceCenterX + trayWidth / 2;
    const normalizedY = slot.y - sourceCenterY + trayDepth / 2;
    const cx = normalizedX - trayWidth / 2;
    const cy = normalizedY - trayDepth / 2;
    const profile = getFreeSlotProfileGeometry(slot);
    const columnHeight = heights.get(slot.groupId) ?? 10;
    return {
      slot,
      groupId: slot.groupId,
      cx,
      cy,
      rotation: slot.rotation || 0,
      profile,
      columnHeight,
    };
  });

  return {
    trayWidth,
    trayDepth,
    sourceCenterX,
    sourceCenterY,
    slots,
  };
}

/**
 * 解析阶梯模式的底座轮廓样式；缺失时默认 contoured 以兼容旧阶梯文件（CONTEXT:592）。
 */
function resolveSteppedFootprintStyle(
  params: Pick<SteppedLayoutParams, "footprintStyle">,
): "rectangular" | "contoured" {
  return params.footprintStyle === "rectangular" ? "rectangular" : "contoured";
}

/**
 * 计算一组 slot 的轴对齐矩形包络（含 boundary spacing 外扩）。
 * 包络在托盘坐标系中保持轴对齐，并包含旋转后的最终槽位几何（CONTEXT:243-245）。
 */
function calculateAxisAlignedEnvelope(
  slotData: NormalizedSlotData[],
  boundarySpacing: number,
): { minX: number; maxX: number; minY: number; maxY: number } | null {
  if (slotData.length === 0) {
    return null;
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const item of slotData) {
    const { halfW, halfH } = getSlotBoundingHalfSize(
      item.profile.width,
      item.profile.height,
      item.rotation,
      item.slot.shape,
      item.profile.outerOffset,
      item.profile.profileExponent,
    );
    minX = Math.min(minX, item.cx - halfW);
    maxX = Math.max(maxX, item.cx + halfW);
    minY = Math.min(minY, item.cy - halfH);
    maxY = Math.max(maxY, item.cy + halfH);
  }
  return {
    minX: minX - boundarySpacing,
    maxX: maxX + boundarySpacing,
    minY: minY - boundarySpacing,
    maxY: maxY + boundarySpacing,
  };
}

function buildRectangleFootprint(
  bounds: { minX: number; maxX: number; minY: number; maxY: number },
  cornerRadius = 0,
): Geom2 {
  const width = bounds.maxX - bounds.minX;
  const depth = bounds.maxY - bounds.minY;
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;
  const safeRadius = Math.max(0, Math.min(cornerRadius, width / 2 - 0.01, depth / 2 - 0.01));

  return primitives.roundedRectangle({
    center: [cx, cy], size: [width, depth],
    roundRadius: safeRadius, segments: RENDER_CONFIG.cornerSegments,
  });
}

/**
 * 为阶梯模式构造 Rectangular Stepped Footprint（CONTEXT:235-237,601-603）。
 *
 * - 最低连续层：所有槽位的整体轴对齐包络 + boundary spacing；应用模型级 cornerRadius。
 *   若 traySizingMode=fixed，使用配置的 trayWidth/trayDepth 作为最低层尺寸。
 * - 更高高度带：每个高度组各自的轴对齐包络 + boundary spacing，直角（不应用 cornerRadius）。
 * - fixed sizing 仅决定最低层；不传播到更高分组（CONTEXT:603）。
 */
function buildRectangularGroupFootprint(
  ownSlotData: NormalizedSlotData[],
  boundarySpacing: number,
  legacyFootprint?: SteppedLayoutParams["groups"][number]["legacyRectangularFootprint"],
  trayWidth?: number,
  trayDepth?: number,
): Geom2 | null {
  if (
    legacyFootprint &&
    Number.isFinite(legacyFootprint.centerX) &&
    Number.isFinite(legacyFootprint.centerY) &&
    Number.isFinite(legacyFootprint.width) &&
    Number.isFinite(legacyFootprint.depth) &&
    legacyFootprint.width > 0 &&
    legacyFootprint.depth > 0 &&
    typeof trayWidth === "number" &&
    typeof trayDepth === "number"
  ) {
    const centerX = legacyFootprint.centerX - trayWidth / 2;
    const centerY = legacyFootprint.centerY - trayDepth / 2;
    return buildRectangleFootprint({
      minX: centerX - legacyFootprint.width / 2,
      maxX: centerX + legacyFootprint.width / 2,
      minY: centerY - legacyFootprint.depth / 2,
      maxY: centerY + legacyFootprint.depth / 2,
    }, 0);
  }

  const bounds = calculateAxisAlignedEnvelope(ownSlotData, boundarySpacing);
  if (!bounds) {
    return null;
  }
  return buildRectangleFootprint(bounds, 0);
}

function constructSteppedCadFootprintPlan(
  params: SteppedLayoutParams,
  contouredState: ContouredFootprintState<ConstructedSteppedContouredFootprints> = {
    status: "inactive",
  },
): ConstructedSteppedCadFootprintPlan {
  const footprintStyle = resolveSteppedFootprintStyle(params);
  if (footprintStyle === "contoured" && contouredState.status !== "ready") {
    throw new Error(
      contouredState.status === "failed"
        ? contouredState.error.message
        : "Stepped Contoured Footprint Construction 结果未激活",
    );
  }
  const contouredConstruction = footprintStyle === "contoured" &&
      contouredState.status === "ready"
    ? contouredState.value
    : null;
  const {
    trayWidth,
    trayDepth,
    sourceCenterX,
    sourceCenterY,
    slots,
  } = buildNormalizedSlotData(params, contouredConstruction?.bounds ?? null);
  if (slots.length === 0 || params.groups.length === 0) {
    return {
      trayWidth,
      trayDepth,
      sourceCenterX,
      sourceCenterY,
      maxHeight: 0,
      groups: [],
      layers: [],
      slots,
    };
  }

  const contouredGroupById = new Map(
    contouredConstruction?.groups.map((group) => [group.groupId, group]) ?? [],
  );
  const boundarySpacingIndependent = params.boundarySpacingIndependent === true;
  const boundarySpacing = boundarySpacingIndependent
    ? (params.boundarySpacing ?? params.spacing)
    : params.spacing;

  const automaticLowestLayerBounds = footprintStyle === "rectangular"
    ? calculateAxisAlignedEnvelope(slots, boundarySpacing)
    : null;
  const rectangularLowestLayerFootprint = footprintStyle !== "rectangular"
    ? null
    : params.traySizingMode === "fixed"
      ? buildRectangleFootprint({
          minX: -params.trayWidth / 2,
          maxX: params.trayWidth / 2,
          minY: -params.trayDepth / 2,
          maxY: params.trayDepth / 2,
        }, params.cornerRadius ?? 0)
      : automaticLowestLayerBounds
        ? buildRectangleFootprint(automaticLowestLayerBounds, params.cornerRadius ?? 0)
        : null;

  const groups = params.groups
    .map<SteppedCadGroupFeature | null>((group) => {
      const ownSlots = slots.filter((slot) => slot.groupId === group.id);
      if (ownSlots.length === 0) {
        return null;
      }

      const columnHeight = ownSlots[0].columnHeight;
      let footprint: Geom2 | null = null;
      if (footprintStyle === "rectangular") {
        footprint = buildRectangularGroupFootprint(
          ownSlots,
          boundarySpacing,
          group.legacyRectangularFootprint,
          trayWidth,
          trayDepth,
        );
      } else {
        const constructed = contouredGroupById.get(group.id)?.footprint;
        const centeredBodies = constructed?.bodies.map((body) =>
          translate(
            [-sourceCenterX, -sourceCenterY],
            body.geometry,
          ) as Geom2
        ) ?? [];
        footprint = centeredBodies.length ? unionGeom2Parts(centeredBodies) : null;
      }

      if (!footprint) {
        return null;
      }

      return {
        groupId: group.id,
        columnHeight,
        footprint,
      };
    })
    .filter((item): item is SteppedCadGroupFeature => item !== null);

  const heights = [...new Set(groups.map((item) => item.columnHeight))]
    .filter((height) => height > 0)
    .sort((left, right) => left - right);

  let previousHeight = 0;
  const layers: SteppedCadLayerFeature[] = [];

  for (const height of heights) {
    const activeFootprints = groups.filter(
      (item) => item.columnHeight >= height,
    );
    if (activeFootprints.length === 0 || height <= previousHeight) {
      previousHeight = height;
      continue;
    }

    const footprint = footprintStyle === "rectangular" && previousHeight === 0
      ? rectangularLowestLayerFootprint
      : unionGeom2Parts(activeFootprints.map((item) => item.footprint));

    if (!footprint) {
      previousHeight = height;
      continue;
    }

    layers.push({
      id: `layer-${previousHeight}-${height}`,
      fromHeight: previousHeight,
      toHeight: height,
      groupIds: activeFootprints.map((item) => item.groupId),
      footprint,
    });
    previousHeight = height;
  }

  const maxHeight = heights.length > 0 ? heights[heights.length - 1] : 0;

  return {
    trayWidth,
    trayDepth,
    sourceCenterX,
    sourceCenterY,
    maxHeight,
    groups,
    layers,
    slots,
  };
}

export function buildSteppedCadFootprintPlan(
  params: SteppedLayoutParams,
  contouredState: ContouredFootprintState<ConstructedSteppedContouredFootprints> = {
    status: "inactive",
  },
): SteppedCadFootprintPlan {
  const plan = constructSteppedCadFootprintPlan(
    params,
    contouredState,
  );
  return {
    trayWidth: plan.trayWidth,
    trayDepth: plan.trayDepth,
    sourceCenterX: plan.sourceCenterX,
    sourceCenterY: plan.sourceCenterY,
    maxHeight: plan.maxHeight,
    groups: plan.groups,
    layers: plan.layers,
  };
}

function toEdges(shape: Geom2) {
  return geom2.toSides(shape).map(([[ax, ay], [bx, by]]) =>
    [{ x: ax, y: ay }, { x: bx, y: by }] as const);
}

/** 孔腔经过的每个高度带都要有足够材料，二维预览的分组标签不能代表实体。 */
export function steppedLayerMaterial(
  layers: readonly Pick<SteppedCadLayerFeature, "fromHeight" | "toHeight" | "footprint">[],
) {
  const sections = layers.map(({ fromHeight, toHeight, footprint }) => ({
    fromHeight, toHeight, edges: toEdges(footprint),
  }));
  return (x: number, y: number, radius: number, bottom: number, top: number) => {
    let covered = bottom;
    for (const layer of sections) {
      if (layer.toHeight <= bottom + 1e-6 || layer.fromHeight >= top - 1e-6) continue;
      if (layer.fromHeight > covered + 1e-6 || !circleFitsMaterialEdges(layer.edges, x, y, radius)) return false;
      covered = Math.max(covered, layer.toHeight);
    }
    return covered >= top - 1e-6;
  };
}

export function createSteppedBaseHoleConstructionPlan(
  params: SteppedLayoutParams,
  options: {
    contouredState?: ContouredFootprintState<ConstructedSteppedContouredFootprints>;
    footprint?: ConstructedSteppedCadFootprintPlan;
  } = {},
): BaseHoleConstructionPlan {
  const resolvedBaseHoleParams = {
    baseHoleStructure: resolveSteppedBaseHoleStructure(params),
    magnetPostHoleDiameter: resolveMagnetPostHoleDiameter(params),
    magnetPostHoleDepth: resolveMagnetPostHoleDepth(params),
    baseHoleSize: params.baseHoleSize,
    smallBaseHoleSize: params.smallBaseHoleSize,
  };
  if (resolvedBaseHoleParams.baseHoleStructure === "none") {
    return createBaseHoleConstructionPlan(resolvedBaseHoleParams, []);
  }
  const rectangular = params.footprintStyle === "rectangular"
    ? options.footprint ?? constructSteppedCadFootprintPlan(params)
    : undefined;
  const contoured = options.contouredState?.status === "ready" ? options.contouredState.value : undefined;
  const slots = rectangular?.slots ?? options.footprint?.slots ??
    buildNormalizedSlotData(params, contoured?.bounds).slots;
  const material = rectangular && steppedLayerMaterial(rectangular.layers);
  const byGroup = new Map(contoured?.groups.map((group) => [group.groupId, group.footprint]));
  return createBaseHoleConstructionPlan(resolvedBaseHoleParams, slots.map(({ slot, profile, cx, cy, columnHeight }) => ({
    id: slot.id, shape: slot.shape, rotation: slot.rotation,
    nominalWidth: slot.width, nominalHeight: slot.height,
    finalWidth: profile.width, finalHeight: profile.height,
    x: cx, y: cy, floorHeight: Math.max(columnHeight - params.holeDepth, 0),
    containsExpandedHole: (radius, hole) => material
      ? material(cx, cy, radius, hole.bottom, hole.top)
      : byGroup.get(slot.groupId)?.containsExpandedCircle(slot.x, slot.y, radius) ?? false,
  })));
}

function buildSlotHoles(slots: NormalizedSlotData[], params: SteppedLayoutParams): SteppedCadSlotHoleFeature[] {
  return slots.map((slot) => {
    const clampedDepth = Math.min(params.holeDepth, slot.columnHeight);
    return {
      id: slot.slot.id,
      groupId: slot.groupId,
      cx: slot.cx,
      cy: slot.cy,
      rotation: slot.rotation,
      topHeight: slot.columnHeight,
      depth: clampedDepth,
      connectorRadius: getConnectivityRadius(
        slot.slot.width,
        slot.slot.height,
        params.spacing,
        slot.profile.outerOffset * 2,
        slot.profile.outerOffset * 2,
      ),
      profile: createOffsetSlotShape(
        slot.profile.width,
        slot.profile.height,
        slot.slot.shape,
        slot.profile.outerOffset,
        slot.profile.profileExponent,
      ),
    };
  });
}

export function positionSlotProfile(slot: SteppedCadSlotHoleFeature) {
  return translate([slot.cx, slot.cy], transforms.rotateZ(slot.rotation * (Math.PI / 180), slot.profile));
}

type SteppedSlotSections = Pick<SteppedCadFeatureGraph, "layers" | "groups" | "slotHoles">;

// 第一层以上是各分组包络的并集。逐个连通区域检查接触，允许相邻分组共同伸出底板。
function floatingUpperSlots(
  { layers, groups, slotHoles }: SteppedSlotSections,
  sections: Map<number, Paths64>,
  openings: Paths64[],
) {
  if (layers.length < 2) return [];
  const z = layers[0].toHeight;
  const lowCuts = slotHoles.flatMap((hole, i) => hole.topHeight === z ? openings[i] : []);
  const through = slotHoles.flatMap((hole, i) =>
    hole.topHeight > z && hole.topHeight - hole.depth <= z + 1e-8 ? openings[i] : []);
  const support = difference(sections.get(z)!, lowCuts, FillRule.NonZero);
  const upper = new PolyTree64();
  booleanOpWithPolyTree(ClipType.Difference, sections.get(layers[1].toHeight)!, through, upper, FillRule.NonZero);

  const detached = new Set<string>();
  function visit(node: PolyPath64) {
    const children = Array.from({ length: node.count }, (_, i) => node.child(i));
    if (node.poly && !node.isHole) {
      const material = [node.poly, ...children.map(child => child.poly!)];
      if (!intersect(material, support, FillRule.NonZero).length) {
        for (const group of groups) {
          if (group.columnHeight > z && intersect(material, footprintPaths(group.footprint), FillRule.NonZero).length) {
            detached.add(group.groupId);
          }
        }
      }
    }
    children.forEach(visit);
  }
  visit(upper);
  return slotHoles.filter(hole => detached.has(hole.groupId)).map(hole => hole.id);
}

/** 槽必须切到自身开口高度的材料。只检查底板外框会误伤高层伸出部分，也会漏掉圆角。 */
export function inspectRectangularSteppedSlots(
  params: SteppedLayoutParams,
  graph?: SteppedSlotSections,
) {
  if (params.footprintStyle !== "rectangular" || !params.slots.length) return null;
  if (!graph) {
    const { slots, layers, groups } = constructSteppedCadFootprintPlan(params);
    graph = { layers, groups, slotHoles: buildSlotHoles(slots, params) };
  }
  const sections = new Map(graph.layers.map(layer => [layer.toHeight, footprintPaths(layer.footprint)]));
  const missing: string[] = [];
  const clipped: string[] = [];
  const openings = graph.slotHoles.map(hole => footprintPaths(positionSlotProfile(hole)));
  for (const [index, hole] of graph.slotHoles.entries()) {
    const paths = openings[index];
    const section = sections.get(hole.topHeight);
    if (!section) missing.push(hole.id);
    else if (difference(paths, section, FillRule.NonZero).length) {
      if (intersect(paths, section, FillRule.NonZero).length) clipped.push(hole.id);
      else missing.push(hole.id);
    }
  }
  const floating = floatingUpperSlots(graph, sections, openings);
  const blockingReason = missing.length
    ? `${missing.length} 个凹槽没有切入所属层，请调整槽位或底板尺寸`
    : floating.length ? "上层悬空，与底板没有接触面，请调整槽位或底板尺寸" : null;
  return { missing, clipped, floating, blockingReason };
}

export function findCoveredSteppedSlots(
  params: SteppedLayoutParams,
  state: ContouredFootprintState<ConstructedSteppedContouredFootprints> = { status: "inactive" },
) {
  if (params.slots.length < 2 || params.groups.length < 2 ||
      (resolveSteppedFootprintStyle(params) === "contoured" && state.status !== "ready")) return [];
  const { slots, layers } = constructSteppedCadFootprintPlan(params, state);
  return layers.length < 2 ? [] : coveredSlotOpenings({ layers, slotHoles: buildSlotHoles(slots, params) });
}

export function coveredSlotOpenings({ layers, slotHoles }: Pick<SteppedCadFeatureGraph, "layers" | "slotHoles">) {
  const covered: { id: string; fullyCovered: boolean }[] = [];
  if (layers.length < 2) return covered;
  const openings = slotHoles.map(slot => ({
    ...slot, paths: footprintPaths(positionSlotProfile(slot)),
  }));
  const tolerance = 0.0001 * RENDER_CONFIG.steppedGridScale ** 2;
  let above: Paths64 = [];
  for (let i = layers.length - 1; i > 0; i--) {
    const z = layers[i].fromHeight;
    const section = footprintPaths(layers[i].footprint);
    // 每个高度带的下端材料最多。若有贯通槽，还要保留更高处挡住通道的材料。
    const through = openings.filter(h => h.topHeight > z && h.topHeight - h.depth <= z + 1e-8);
    above = through.length
      ? [...above, ...difference(section, through.flatMap(h => h.paths), FillRule.NonZero)]
      : section;
    for (const hole of openings) {
      if (hole.topHeight !== z) continue;
      const blocked = areaPaths(intersect(hole.paths, above, FillRule.NonZero));
      if (blocked > tolerance) {
        covered.push({ id: hole.id, fullyCovered: Math.abs(areaPaths(hole.paths)) - blocked <= tolerance });
      }
    }
  }
  return covered;
}

export function buildSteppedCadFeatureGraph(
  params: SteppedLayoutParams,
  contouredState: ContouredFootprintState<ConstructedSteppedContouredFootprints> = {
    status: "inactive",
  },
): SteppedCadFeatureGraph {
  const footprint = constructSteppedCadFootprintPlan(params, contouredState);
  const { slots, ...footprintPlan } = footprint;

  const slotHoles = buildSlotHoles(slots, params);

  const layout = params.baseHoleStructure === "magnet-post-hole" ? params.magnetPostHoles : undefined;
  const containsMaterial = layout && steppedLayerMaterial(footprintPlan.layers);
  const baseHolePlan = layout && containsMaterial ? createProjectedMagnetPostHolePlan(layout, "stepped", slotHoles.map((slot) => {
    const edges = toEdges(slot.profile);
    const angle = slot.rotation * Math.PI / 180;
    const sin = Math.sin(angle);
    const cos = Math.cos(angle);
    return {
      id: slot.id, x: slot.cx, y: slot.cy, rotation: slot.rotation,
      floorHeight: slot.topHeight - slot.depth, partId: "stepped",
      containsOpening: (x, y, radius) => circleFitsMaterialEdges(edges,
        (x - slot.cx) * cos + (y - slot.cy) * sin, -(x - slot.cx) * sin + (y - slot.cy) * cos, radius),
      containsMaterial,
    };
  })) : createSteppedBaseHoleConstructionPlan(params, { contouredState, footprint });
  if (baseHolePlan.blocked && !layout) {
    throw new Error(
      baseHolePlan.violations[0]?.message ?? "底板孔位不适配",
    );
  }
  const instructionBySlotId = new Map(
    baseHolePlan.instructions.map((instruction) => [instruction.slotId, instruction]),
  );
  const baseHoles: SteppedCadBaseHoleFeature[] = slots.flatMap((slot) => {
    const instruction = instructionBySlotId.get(slot.slot.id);
    return instruction?.kind === "magnetic-base-hole"
      ? [{
          groupId: slot.groupId,
          cx: slot.cx,
          cy: slot.cy,
          baseHoleSize: instruction.preset,
          baseThickness: instruction.floorHeight,
        }]
      : [];
  });
  const magnetPostHoles: SteppedCadMagnetPostHoleFeature[] = slots.flatMap((slot) => {
    const instruction = instructionBySlotId.get(slot.slot.id);
    return instruction?.kind === "magnet-post-hole"
      ? [{
          id: slot.slot.id,
          groupId: slot.groupId,
          cx: slot.cx,
          cy: slot.cy,
          topHeight: instruction.top,
          diameter: instruction.diameter,
          depth: instruction.depth,
        }]
      : [];
  });

  const slotGroupById = new Map(slots.map((slot) => [slot.slot.id, slot.groupId]));
  return {
    ...footprintPlan,
    slotHoles,
    baseHoles,
    magnetPostHoles: layout ? baseHolePlan.instructions.flatMap((hole) => {
      if (!("holeId" in hole)) return [];
      return [{ id: hole.holeId, slotId: hole.slotId, groupId: slotGroupById.get(hole.slotId)!,
        cx: hole.x, cy: hole.y, topHeight: hole.top, diameter: hole.diameter, depth: hole.depth }];
    }) : magnetPostHoles,
    ...(layout ? { baseHolePlan } : {}),
  };
}

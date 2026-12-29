import { measurements, primitives, transforms } from "@jscad/modeling";
import { areaPaths, FillRule, intersect, type Paths64 } from "clipper2-ts";
import type { Geom2, Geom3 } from "@jscad/modeling/src/geometries/types";
import { SteppedSplitSlotError, type SteppedSplitPartResult } from "@/lib/model-ports";
import { BASE_HOLE_CONFIG, RENDER_CONFIG } from "@/lib/config";
import { MAGNETIC_BASE_HOLE_MIN_SIDE_WALL } from "@/lib/base-hole-construction-plan";
import { positionSlotProfile, steppedLayerMaterial } from "@/lib/stepped-cad-feature-graph";
import { footprintPaths, intersectFootprints, unionGeom2Parts } from "@/lib/footprint-boolean";
import { buildLayerMesh, type CadLayer } from "@/lib/stepped-cad-layer-mesh";
import type {
  SteppedCadBaseHoleFeature,
  SteppedCadFeatureGraph,
  SteppedCadGroupFeature,
  SteppedCadSlotHoleFeature,
} from "@/lib/stepped-cad-feature-graph";
import { profileEdges } from "@/lib/model-utils";
import { circleFitsMaterialEdges } from "@/lib/slot-profile-geometry";
import {
  resolveAssemblyMode,
  type SteppedCadLayerProfilePlan,
  type SteppedCadSplitProfilePlan,
} from "@/lib/stepped-cad-split-profiles";
import {
  LOCATOR_CLEARANCE,
  type LocatorPoint,
  type SteppedCadSplitPartitionPlan,
  type SteppedCadSplitPartitionUnit,
} from "@/lib/stepped-cad-split-partition-plan";
import type { SteppedLayoutParams } from "@/types/custom-tray";
import { resolveSteppedBaseHoleStructure } from "@/lib/stepped-base-hole";
import { EMPTY_STEPPED_MESSAGE, MAGNET_POST_HOLE_BOTTOM_WALL } from "@/lib/stepped-config";

const { measureVolume } = measurements;
const { circle } = primitives;
const { translate } = transforms;
const FEATURE_EPSILON = 0.02;
const INTERFACE_FOOTPRINT_SEGMENTS = 24;
const LOCATOR_MAX_HEIGHT = 1.8;
const LOCATOR_TAPER_STEPS = 6;
const MIN_VALID_VOLUME = 0.001;

export function realizeSteppedCadWhole(
  graph: SteppedCadFeatureGraph,
  params: Readonly<SteppedLayoutParams>,
): Geom3 {
  if (graph.groups.length === 0) {
    throw new Error(EMPTY_STEPPED_MESSAGE);
  }
  // 贴合轮廓按当前高度仍有材料的分组求并集，矩形最低层则来自整板。
  const layers = params.footprintStyle === "rectangular"
    ? graph.layers
    : graph.groups.map(group => ({
        fromHeight: 0, toHeight: group.columnHeight, footprint: group.footprint,
      }));
  const body = buildLayerMesh(layers, [...graph.slotHoles.map(slotCut), ...baseHoleCuts(graph, params)]);
  if (!body) throw new Error("阶梯底座没有可导出的实体");
  return body;
}

function slotLayer(slot: SteppedCadSlotHoleFeature, fromHeight: number, toHeight: number): CadLayer {
  return {
    fromHeight, toHeight,
    footprint: positionSlotProfile(slot),
  };
}

function slotCut(slot: SteppedCadSlotHoleFeature) {
  return slotLayer(slot, slot.topHeight - slot.depth, slot.topHeight);
}

function baseHoleCuts(
  features: Pick<SteppedCadSplitPartitionUnit, "baseHoles" | "magnetPostHoles">,
  params: Readonly<SteppedLayoutParams>,
): CadLayer[] {
  const cuts: CadLayer[] = [];
  const structure = resolveSteppedBaseHoleStructure(params);
  if (structure === "magnetic-base-hole") {
    for (const hole of features.baseHoles) {
      const size = hole.baseHoleSize ?? params.baseHoleSize ?? BASE_HOLE_CONFIG.defaultPreset;
      const { diameter, depth, minBottomWall } = BASE_HOLE_CONFIG.presets[size];
      const bottom = hole.baseThickness - BASE_HOLE_CONFIG.topWall - depth;
      if (!Number.isFinite(bottom) || bottom < minBottomWall - 1e-6) {
        throw new Error(`磁吸孔需要至少 ${minBottomWall} mm 底壁`);
      }
      const fromHeight = Math.max(minBottomWall, bottom);
      cuts.push({
        fromHeight, toHeight: fromHeight + depth,
        footprint: circle({ center: [hole.cx, hole.cy], radius: diameter / 2, segments: RENDER_CONFIG.cylinderSegments }),
      });
    }
  } else if (structure === "magnet-post-hole") {
    for (const hole of features.magnetPostHoles) {
      cuts.push({
        fromHeight: hole.topHeight - hole.depth, toHeight: hole.topHeight,
        footprint: circle({ center: [hole.cx, hole.cy], radius: hole.diameter / 2, segments: RENDER_CONFIG.cylinderSegments }),
      });
    }
  }
  return cuts;
}

type LocatorLayer = CadLayer & { point: LocatorPoint };

interface CadSplitPartRealizationPlan {
  body: readonly CadLayer[];
  assemblyAdditions: LocatorLayer[];
  assemblyCuts: LocatorLayer[];
  manufacturingAdditions: (CadLayer & { slotId: string })[];
  cuts: CadLayer[];
  metadata: Omit<SteppedSplitPartResult, "geometry">;
}

function buildSplitPartLabel(
  groups: readonly SteppedCadGroupFeature[],
  params: SteppedLayoutParams,
) {
  const nameById = new Map(params.groups.map((group) => [group.id, group.name]));
  return groups.map((group) => nameById.get(group.groupId) ?? group.groupId).join(" + ");
}

function buildSplitPartIdLabel(groups: readonly SteppedCadGroupFeature[]) {
  return groups
    .map((group) => group.groupId.replace(/[^a-zA-Z0-9_-]+/g, "_"))
    .join("_");
}

function isEmptyGeom2(geometry: Geom2 | null | undefined) {
  const sides = (geometry as Geom2 & { sides?: unknown[] } | null | undefined)
    ?.sides;
  return !geometry || !Array.isArray(sides) || sides.length === 0;
}

function buildLocatorFootprint(point: LocatorPoint) {
  return translate(
    [point.cx, point.cy],
    circle({
      radius: point.radius,
      segments: INTERFACE_FOOTPRINT_SEGMENTS,
    }),
  ) as Geom2;
}

function locatorLayers(point: LocatorPoint, base: number, depth: number, clearance = 0): LocatorLayer[] {
  const { radius } = point;
  const taperDepth = Math.min(depth, radius * 0.4);
  const straightDepth = depth - taperDepth;
  const tipRadius = Math.max(1, radius - taperDepth);
  const layers: LocatorLayer[] = [];

  // 分层网格共用上下截面，重叠会把整件外壁切出多余的高度带。
  function addLayer(height: number, layerRadius: number) {
    const center = { ...point, radius: layerRadius + clearance };
    layers.push({
      point: center,
      fromHeight: layers.at(-1)?.toHeight ?? base,
      toHeight: base + height,
      footprint: buildLocatorFootprint(center),
    });
  }

  if (straightDepth > FEATURE_EPSILON) addLayer(straightDepth, radius);
  // 孔沿用销的收尖高度，每层只增加径向间隙，避免两个台阶错位。
  if (taperDepth / LOCATOR_TAPER_STEPS > FEATURE_EPSILON) {
    for (let i = 1; i <= LOCATOR_TAPER_STEPS; i++) {
      const t = i / LOCATOR_TAPER_STEPS;
      addLayer(straightDepth + taperDepth * t, radius + (tipRadius - radius) * t);
    }
  }
  return layers;
}

function buildLocatorLayers(
  units: readonly SteppedCadSplitPartitionUnit[],
  profiles: SteppedCadSplitProfilePlan,
  recess: boolean,
) {
  const layers = new Map(units.map(unit => [unit.unitKey, {
    assemblyAdditions: [] as LocatorLayer[],
    assemblyCuts: [] as LocatorLayer[],
  }]));
  for (const upper of units) {
    if (!upper.locatorPoints.length) continue;
    const height = upper.externalBaseHeight;
    const depth = profiles.depthByHeight.get(height) ?? 0;
    if (depth <= 0) continue;
    const active = profiles.interfaces.filter(item => item.upperUnitKey === upper.unitKey && item.state === "active");
    if (recess && !active.length) continue;
    const base = recess ? height - depth : height;
    const length = Math.min(depth, LOCATOR_MAX_HEIGHT);
    const supports = units.flatMap(lower => {
      if (recess && !active.some(item => item.lowerUnitKey === lower.unitKey)) return [];
      const surface = lower.supportFootprintsByHeight.find(entry => entry.topHeight === height);
      return surface ? [{ unitKey: lower.unitKey, edges: profileEdges(surface.footprint) }] : [];
    });

    // 每对销孔只规划一次。相交不足以证明一件能承托整根销。
    for (const point of upper.locatorPoints) {
      const owners = supports.filter(({ edges }) => circleFitsMaterialEdges(edges, point.cx, point.cy, point.radius));
      if (owners.length !== 1) {
        throw new SteppedSplitSlotError(point.slot.id, `高度 ${height} mm 的定位柱无法由一个下件完整承托，请调整排布、关闭定位柱或归并分组`);
      }
      layers.get(owners[0].unitKey)!.assemblyAdditions.push(...locatorLayers(point, base, length));
      layers.get(upper.unitKey)!.assemblyCuts.push(...locatorLayers(point, base, length, LOCATOR_CLEARANCE));
    }
  }
  return layers;
}

function requireSplitMagneticSupport(
  label: string,
  holes: readonly SteppedCadBaseHoleFeature[],
  layers: readonly SteppedCadLayerProfilePlan[],
  sockets: readonly LocatorLayer[],
) {
  if (!holes.length) return;
  // 合并分组可能在相同高度叠放多个轮廓，按实际高度带求并集，包含榫头和装配槽。
  const heights = [...new Set(layers.flatMap((layer) => [layer.fromHeight, layer.toHeight]))].sort((a, b) => a - b);
  const material = steppedLayerMaterial(heights.slice(1).flatMap((toHeight, i) => {
    const fromHeight = heights[i];
    const shapes = layers.filter((layer) => layer.fromHeight <= fromHeight && layer.toHeight >= toHeight)
      .map((layer) => layer.footprint);
    if (!shapes.length) return [];
    return [{ fromHeight, toHeight, footprint: unionGeom2Parts(shapes) }];
  }));
  for (const { slotId, cx, cy, baseThickness, baseHoleSize } of holes) {
    const preset = BASE_HOLE_CONFIG.presets[baseHoleSize];
    const radius = preset.diameter / 2;
    const top = baseThickness - BASE_HOLE_CONFIG.topWall;
    const bottom = top - preset.depth;
    const supported = (r: number, from: number, to: number) =>
      material(cx, cy, r, from, to) && !sockets.some((band) =>
        band.toHeight > from + 1e-6 && band.fromHeight < to - 1e-6 &&
        Math.hypot(band.point.cx - cx, band.point.cy - cy) < r + band.point.radius - 1e-6);
    if (!supported(radius, bottom - preset.minBottomWall, baseThickness) ||
        !supported(radius + MAGNETIC_BASE_HOLE_MIN_SIDE_WALL, bottom, top)) {
      throw new SteppedSplitSlotError(slotId, `分件「${label}」的磁吸孔无法保留完整底壁和侧壁，请增大组间高度差、调整装配结构或合并分件`);
    }
  }
}

function buildSplitPartRealizationPlans({
  partitionPlan,
  splitProfilePlan,
  params,
}: {
  partitionPlan: SteppedCadSplitPartitionPlan;
  splitProfilePlan: SteppedCadSplitProfilePlan;
  params: Readonly<SteppedLayoutParams>;
},
): CadSplitPartRealizationPlan[] {
  const splitUnits = partitionPlan.units;
  const slotCuts = splitUnits.flatMap(owner => owner.slotHoles.map(slot => ({ owner, cut: slotCut(slot) })));
  const locators = buildLocatorLayers(splitUnits, splitProfilePlan, resolveAssemblyMode(params).enableRecess);
  const baseHoleStructure = resolveSteppedBaseHoleStructure(params);
  const profileUnitByKey = new Map(
    splitProfilePlan.units.map((unit) => [unit.unitKey, unit]),
  );

  return splitUnits.flatMap((splitUnit, index) => {
    const profileUnit = profileUnitByKey.get(splitUnit.unitKey);
    if (!profileUnit) {
      return [];
    }

    const { assemblyAdditions, assemblyCuts } = locators.get(splitUnit.unitKey)!;

    // 同一接缝共用销孔深度，每个槽位仍独立检查是否触底。
    const conflict = [...assemblyAdditions, ...assemblyCuts].find(({ point, toHeight }) =>
      toHeight >= point.slot.topHeight - point.slot.depth - 1e-6);
    if (conflict) {
      const index = params.slots.findIndex(slot => slot.id === conflict.point.slot.id);
      throw new SteppedSplitSlotError(conflict.point.slot.id, `槽位 ${index + 1} 的定位柱或定位孔触及槽底，请增大组间高度差、关闭定位柱或合并分件`);
    }

    const label = buildSplitPartLabel(splitUnit.groups, params);
    if (baseHoleStructure === "magnetic-base-hole") {
      requireSplitMagneticSupport(label, splitUnit.baseHoles, profileUnit.layerProfiles, assemblyCuts);
    }
    const manufacturingAdditions: CadSplitPartRealizationPlan["manufacturingAdditions"] = [];
    if (baseHoleStructure === "magnet-post-hole") {
      const postDepthBySlotId = new Map<string, number>();
      for (const hole of splitUnit.magnetPostHoles) {
        const id = hole.slotId ?? hole.id;
        postDepthBySlotId.set(id, Math.max(postDepthBySlotId.get(id) ?? 0, hole.depth));
      }
      manufacturingAdditions.push(...splitUnit.slotHoles.flatMap((slotHole) => {
        const postDepth = postDepthBySlotId.get(slotHole.id);
        if (postDepth === undefined) return [];
        const floor = slotHole.topHeight - slotHole.depth;
        return [{
          ...slotLayer(slotHole, floor - postDepth - MAGNET_POST_HOLE_BOTTOM_WALL, floor),
          slotId: slotHole.id,
        }];
      }));
    }

    // 上层深槽可切入下件，下层槽口也可能与上件伸出的榫头相交。
    const cuts: CadLayer[] = [];
    for (const { owner, cut } of slotCuts) {
      if (owner === splitUnit || profileUnit.layerProfiles.some(layer =>
        layer.toHeight > cut.fromHeight + 1e-6 && layer.fromHeight < cut.toHeight - 1e-6 &&
        !isEmptyGeom2(intersectFootprints(layer.footprint, cut.footprint)))) {
        cuts.push(cut);
      }
    }
    cuts.push(...baseHoleCuts(splitUnit, params));

    const filenameLabel = `part_${String(index + 1).padStart(2, "0")}_${buildSplitPartIdLabel(splitUnit.groups)}`;
    return [{
      body: profileUnit.layerProfiles,
      assemblyAdditions,
      assemblyCuts,
      manufacturingAdditions,
      cuts,
      metadata: {
        index,
        filenameLabel,
        label,
        fromHeight: profileUnit.baseHeight,
        toHeight: profileUnit.topHeight,
      },
    }];
  });
}

// 直接累加各高度带的相交面积 × 交叠高度。三维布尔求交可能把很薄的干涉当成共面。
function reinforcementCheck(
  floors: CadSplitPartRealizationPlan["manufacturingAdditions"],
  slots: SteppedLayoutParams["slots"],
) {
  if (!floors.length) return;
  const checks = floors.map(floor => ({ ...floor, paths: footprintPaths(floor.footprint), volume: 0 }));
  return (bottom: number, top: number, material: Paths64) => {
    for (const floor of checks) {
      const height = Math.min(top, floor.toHeight) - Math.max(bottom, floor.fromHeight);
      if (height <= 1e-6) continue;
      const area = areaPaths(intersect(material, floor.paths, FillRule.NonZero));
      floor.volume += area * height / RENDER_CONFIG.steppedGridScale ** 2;
      if (floor.volume > MIN_VALID_VOLUME) {
        const index = slots.findIndex(slot => slot.id === floor.slotId);
        throw new SteppedSplitSlotError(floor.slotId,
          `槽位 ${index + 1} 的磁铁桩孔补强与阶梯分件装配干涉，请增大组间高度差、减小孔深或合并分件`);
      }
    }
  };
}

export function realizeSteppedCadSplitParts(request: {
  partitionPlan: SteppedCadSplitPartitionPlan;
  splitProfilePlan: SteppedCadSplitProfilePlan;
  params: Readonly<SteppedLayoutParams>;
}): SteppedSplitPartResult[] {
  const plans = buildSplitPartRealizationPlans(request);
  const reinforced = plans.filter(plan => plan.manufacturingAdditions.length);
  return plans.flatMap((plan) => {
    // 同件的定位柱和孔都须避开补强。其他件只检查切去槽孔后的实际材料。
    const checkInterface = reinforcementCheck(plan.manufacturingAdditions, request.params.slots);
    if (checkInterface) {
      for (const layer of [...plan.assemblyAdditions, ...plan.assemblyCuts]) {
        checkInterface(layer.fromHeight, layer.toHeight, footprintPaths(layer.footprint));
      }
    }
    const otherFloors = reinforced.flatMap(other => other === plan ? [] : other.manufacturingAdditions);
    const geometry = buildLayerMesh(
      [...plan.body, ...plan.assemblyAdditions, ...plan.manufacturingAdditions],
      [...plan.assemblyCuts, ...plan.cuts],
      reinforcementCheck(otherFloors, request.params.slots),
    );
    return geometry && measureVolume(geometry) > MIN_VALID_VOLUME ? [{ ...plan.metadata, geometry }] : [];
  });
}

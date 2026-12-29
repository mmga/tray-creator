import {
  booleans,
  extrusions,
  measurements,
  primitives,
  transforms,
} from "@jscad/modeling";
import type { Geom2, Geom3 } from "@jscad/modeling/src/geometries/types";
import type { SteppedSplitPartResult } from "@/lib/model-ports";
import { BASE_HOLE_CONFIG, RENDER_CONFIG } from "@/lib/config";
import { MAGNETIC_BASE_HOLE_MIN_SIDE_WALL } from "@/lib/base-hole-construction-plan";
import { positionSlotProfile, steppedLayerMaterial } from "@/lib/stepped-cad-feature-graph";
import { intersectFootprints, unionGeom2Parts } from "@/lib/footprint-boolean";
import { buildLayerMesh, type CadLayer } from "@/lib/stepped-cad-layer-mesh";
import type {
  SteppedCadBaseHoleFeature,
  SteppedCadFeatureGraph,
  SteppedCadGroupFeature,
  SteppedCadSlotHoleFeature,
} from "@/lib/stepped-cad-feature-graph";
import type {
  SteppedCadLayerProfilePlan,
  SteppedCadSplitProfilePlan,
} from "@/lib/stepped-cad-split-profiles";
import type {
  SteppedCadSplitPartitionPlan,
  SteppedCadSplitPartitionUnit,
} from "@/lib/stepped-cad-split-partition-plan";
import type { SteppedLayoutParams } from "@/types/custom-tray";
import { resolveSteppedBaseHoleStructure } from "@/lib/stepped-base-hole";
import { EMPTY_STEPPED_MESSAGE, MAGNET_POST_HOLE_BOTTOM_WALL } from "@/lib/stepped-config";

const { intersect } = booleans;
const { extrudeLinear } = extrusions;
const { measureBoundingBox, measureVolume } = measurements;
const { circle } = primitives;
const { translate } = transforms;
const FEATURE_EPSILON = 0.02;
const INTERFACE_FOOTPRINT_SEGMENTS = 24;
const LOCATOR_PIN_RADIUS = 3;
const LOCATOR_CLEARANCE = 0.35;
const LOCATOR_MAX_HEIGHT = 1.8;
const LOCATOR_TAPER_STEPS = 6;
const LOCATOR_MAX_COUNT = 6;
const LOCATOR_MIN_SPACING = 14;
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
  const body = buildLayerMesh(layers, trayCuts(graph, params));
  if (!body) throw new Error("阶梯底座没有可导出的实体");
  return body;
}

function slotLayer(slot: SteppedCadSlotHoleFeature, fromHeight: number, toHeight: number): CadLayer {
  return {
    fromHeight, toHeight,
    footprint: positionSlotProfile(slot),
  };
}

function trayCuts(
  features: Pick<SteppedCadSplitPartitionUnit, "slotHoles" | "baseHoles" | "magnetPostHoles">,
  params: Readonly<SteppedLayoutParams>,
): CadLayer[] {
  const cuts = features.slotHoles.map(slot =>
    slotLayer(slot, slot.topHeight - slot.depth, slot.topHeight));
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

type LocatorPoint = {
  slot: SteppedCadSlotHoleFeature;
  cx: number;
  cy: number;
  radius: number;
};

type InterfaceLocator = {
  interfaceHeight: number;
  depth: number;
  points: LocatorPoint[];
};

type LocatorLayer = CadLayer & { point: LocatorPoint };

interface CadSplitPartRealizationPlan {
  body: readonly CadLayer[];
  assemblyAdditions: LocatorLayer[];
  assemblyCuts: LocatorLayer[];
  manufacturingAdditions: (CadLayer & { slotId: string })[];
  cuts: CadLayer[];
  metadata: Omit<SteppedSplitPartResult, "geometry">;
}

function getSlotCenter(slotHoles: readonly SteppedCadSlotHoleFeature[]) {
  const totals = slotHoles.reduce(
    (acc, slot) => ({
      x: acc.x + slot.cx,
      y: acc.y + slot.cy,
    }),
    { x: 0, y: 0 },
  );
  const count = Math.max(slotHoles.length, 1);
  return {
    x: totals.x / count,
    y: totals.y / count,
  };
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

function layerSolid({ footprint, fromHeight, toHeight }: CadLayer) {
  return translate([0, 0, fromHeight], extrudeLinear({ height: toHeight - fromHeight }, footprint));
}

function resolveSplitAssemblyMode(
  params: SteppedLayoutParams,
) {
  return {
    enableRecess:
      params.enableSplitRecess === true ||
      params.splitAssemblyMode === "locator-recess",
    enableLocators:
      params.enableSplitLocators === true ||
      params.splitAssemblyMode === "locator-recess",
  };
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

function selectInterfaceLocatorPoints(
  splitUnit: SteppedCadSplitPartitionUnit,
) {
  const candidates = splitUnit.slotHoles.map((slotHole) => ({
    slot: slotHole,
    cx: slotHole.cx,
    cy: slotHole.cy,
    radius: Math.min(
      LOCATOR_PIN_RADIUS,
      Math.max(1.5, slotHole.connectorRadius - LOCATOR_CLEARANCE),
    ),
  }));
  if (candidates.length <= 1) {
    return candidates;
  }

  const center = getSlotCenter(splitUnit.slotHoles);
  const remaining = [...candidates];
  const selected: LocatorPoint[] = [];
  const firstIndex = remaining.reduce((bestIndex, candidate, index) => {
    const best = remaining[bestIndex];
    const candidateDistance = Math.hypot(candidate.cx - center.x, candidate.cy - center.y);
    const bestDistance = Math.hypot(best.cx - center.x, best.cy - center.y);
    return candidateDistance > bestDistance ? index : bestIndex;
  }, 0);

  selected.push(remaining.splice(firstIndex, 1)[0]);
  while (selected.length < LOCATOR_MAX_COUNT && remaining.length > 0) {
    let bestIndex = 0;
    let bestDistance = -Infinity;
    for (let index = 0; index < remaining.length; index += 1) {
      const candidate = remaining[index];
      const nearestSelectedDistance = Math.min(
        ...selected.map((point) =>
          Math.hypot(candidate.cx - point.cx, candidate.cy - point.cy),
        ),
      );
      if (nearestSelectedDistance > bestDistance) {
        bestDistance = nearestSelectedDistance;
        bestIndex = index;
      }
    }

    if (bestDistance < LOCATOR_MIN_SPACING && selected.length >= 3) {
      break;
    }
    selected.push(remaining.splice(bestIndex, 1)[0]);
  }

  return selected.sort((left, right) => left.cx - right.cx || left.cy - right.cy);
}

function filterLocatorPointsOnFootprint(
  points: LocatorPoint[],
  footprint: Geom2 | null,
) {
  if (!footprint) {
    return points;
  }

  return points.filter((point) => {
    try {
      const contact = intersectFootprints(buildLocatorFootprint(point), footprint);
      return !isEmptyGeom2(contact);
    } catch {
      return true;
    }
  });
}

function mergeLocatorPoints(left: LocatorPoint[], right: LocatorPoint[]) {
  const merged = new Map<string, LocatorPoint>();
  for (const point of [...left, ...right]) {
    merged.set(`${point.cx.toFixed(2)}:${point.cy.toFixed(2)}`, point);
  }
  return [...merged.values()];
}

function getLocatorFeatureDepth(requestedDepth: number, availableDepth: number) {
  return Math.min(
    Math.max(requestedDepth, 0),
    Math.max(availableDepth, 0),
    LOCATOR_MAX_HEIGHT,
  );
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

function buildInterfaceLocatorMap(
  splitUnit: SteppedCadSplitPartitionUnit,
  splitUnits: readonly SteppedCadSplitPartitionUnit[],
  baseHeight: number,
  grooveDepth: number,
) {
  const locators = new Map<number, InterfaceLocator>();
  const splitUnitHeights = new Set(splitUnit.groups.map((group) => group.columnHeight));

  for (const otherSplitUnit of splitUnits) {
    if (otherSplitUnit.unitKey === splitUnit.unitKey) {
      continue;
    }

    const otherBaseHeight = otherSplitUnit.externalBaseHeight;
    if (!splitUnitHeights.has(otherBaseHeight)) {
      continue;
    }

    const depth = getLocatorFeatureDepth(grooveDepth, otherBaseHeight - baseHeight);
    if (depth <= 0) {
      continue;
    }

    const contactFootprint = splitUnit.supportFootprintsByHeight.find(
      (entry) => entry.topHeight === otherBaseHeight,
    )?.footprint ?? null;
    const points = filterLocatorPointsOnFootprint(
      selectInterfaceLocatorPoints(otherSplitUnit),
      contactFootprint,
    );
    if (points.length === 0) {
      continue;
    }

    const existing = locators.get(otherBaseHeight);

    locators.set(
      otherBaseHeight,
      existing
        ? {
            interfaceHeight: otherBaseHeight,
            depth: Math.max(existing.depth, depth),
            points: mergeLocatorPoints(existing.points, points),
          }
        : {
            interfaceHeight: otherBaseHeight,
            depth,
            points,
          },
    );
  }

  return [...locators.values()].sort(
    (left, right) => left.interfaceHeight - right.interfaceHeight,
  );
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
  for (const { cx, cy, baseThickness, baseHoleSize } of holes) {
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
      throw new Error(`分件「${label}」的磁吸孔无法保留完整底壁和侧壁，请增大组间高度差、调整装配结构或合并分件`);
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
  const grooveDepth = params.splitGrooveDepth;
  const splitUnits = partitionPlan.units;
  // 分件只拥有本组的槽位，但凹槽可能穿过装配面，槽底落在更低的分件内。
  const throughCuts = splitUnits.flatMap(unit => unit.slotHoles.flatMap(slot => {
    const floor = slot.topHeight - slot.depth;
    return floor < unit.externalBaseHeight - 1e-6 ? [slotLayer(slot, floor, unit.externalBaseHeight)] : [];
  }));
  const assemblyMode = resolveSplitAssemblyMode(params);
  const baseHoleStructure = resolveSteppedBaseHoleStructure(params);
  const profileUnitByKey = new Map(
    splitProfilePlan.units.map((unit) => [unit.unitKey, unit]),
  );

  return splitUnits.flatMap((splitUnit, index) => {
    const splitUnitBaseHeight = splitUnit.externalBaseHeight;
    const profileUnit = profileUnitByKey.get(splitUnit.unitKey);
    if (!profileUnit) {
      return [];
    }

    const assemblyAdditions: LocatorLayer[] = [];
    const assemblyCuts: LocatorLayer[] = [];

    if (assemblyMode.enableLocators && grooveDepth > 0) {
      const locators = buildInterfaceLocatorMap(
        splitUnit,
        splitUnits,
        splitUnitBaseHeight,
        grooveDepth,
      );
      const activeLowerInterfacesByHeight = new Map(
        profileUnit.interfaceProfiles
          .filter(
            (profile) =>
              profile.lowerUnitKey === splitUnit.unitKey &&
              profile.state === "active" &&
              profile.femaleDepth > 0,
          )
          .map((profile) => [profile.interfaceHeight, profile] as const),
      );
      assemblyAdditions.push(
        ...locators.flatMap((locator) => {
          if (
            assemblyMode.enableRecess &&
            !activeLowerInterfacesByHeight.has(locator.interfaceHeight)
          ) {
            return [];
          }

          const femaleDepth =
            activeLowerInterfacesByHeight.get(locator.interfaceHeight)?.femaleDepth ?? 0;
          const pinBaseHeight = locator.interfaceHeight - femaleDepth;
          return locator.points.flatMap(point => locatorLayers(point, pinBaseHeight, locator.depth));
        }),
      );

      if (splitUnitBaseHeight > 0) {
        const activeUpperInterfaces = profileUnit.interfaceProfiles.filter(
          (profile) =>
            profile.upperUnitKey === splitUnit.unitKey &&
            profile.state === "active" &&
            profile.maleDepth > 0,
        );
        if (!assemblyMode.enableRecess || activeUpperInterfaces.length > 0) {
          const upperTabDepth = assemblyMode.enableRecess
            ? Math.max(...activeUpperInterfaces.map((profile) => profile.maleDepth))
            : 0;
          const socketDepth = getLocatorFeatureDepth(
            grooveDepth,
            splitUnit.maxHeight - splitUnitBaseHeight,
          );
          const socketBaseHeight = splitUnitBaseHeight - upperTabDepth;
          if (socketDepth > 0) {
            assemblyCuts.push(
              ...selectInterfaceLocatorPoints(splitUnit).flatMap(point =>
                locatorLayers(point, socketBaseHeight, socketDepth, LOCATOR_CLEARANCE)),
            );
          }
        }
      }
    }

    // 下件销与上件孔各自受所在分件的高度限制，均不能碰到所对应的槽底。
    const conflict = [...assemblyAdditions, ...assemblyCuts].find(({ point, toHeight }) =>
      toHeight >= point.slot.topHeight - point.slot.depth - 1e-6);
    if (conflict) {
      const index = params.slots.findIndex(slot => slot.id === conflict.point.slot.id);
      throw new Error(`槽位 ${index + 1} 的定位柱或定位孔触及槽底，请增大组间高度差、关闭定位柱或合并分件`);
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

    const cuts = trayCuts(splitUnit, params);
    for (const cut of throughCuts) {
      if (cut.toHeight < splitUnit.maxHeight || cut.fromHeight >= splitUnit.maxHeight) continue;
      if (profileUnit.layerProfiles.some(layer => layer.toHeight > cut.fromHeight + 1e-6 &&
          !isEmptyGeom2(intersectFootprints(layer.footprint, cut.footprint)))) {
        cuts.push({ ...cut, toHeight: splitUnit.maxHeight });
      }
    }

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

export function realizeSteppedCadSplitParts(request: {
  partitionPlan: SteppedCadSplitPartitionPlan;
  splitProfilePlan: SteppedCadSplitProfilePlan;
  params: Readonly<SteppedLayoutParams>;
}): SteppedSplitPartResult[] {
  const plans = buildSplitPartRealizationPlans(request);
  const realized = plans.flatMap((plan) => {
    const geometry = buildLayerMesh(
      [...plan.body, ...plan.assemblyAdditions, ...plan.manufacturingAdditions],
      [...plan.assemblyCuts, ...plan.cuts],
    );
    return geometry && measureVolume(geometry) > MIN_VALID_VOLUME
      ? [{ plan, part: { ...plan.metadata, geometry } }]
      : [];
  });
  if (resolveSteppedBaseHoleStructure(request.params) === "magnet-post-hole") {
    const overlaps = (left: Geom3, right: Geom3) => {
      const [aMin, aMax] = measureBoundingBox(left);
      const [bMin, bMax] = measureBoundingBox(right);
      return aMin.every((min, axis) => Math.min(aMax[axis], bMax[axis]) > Math.max(min, bMin[axis]) + 1e-6) &&
        Math.abs(measureVolume(intersect(left, right))) > MIN_VALID_VOLUME;
    };
    for (const { plan, part } of realized) {
      const interfaces = [...plan.assemblyAdditions, ...plan.assemblyCuts].map(layerSolid);
      for (const recipe of plan.manufacturingAdditions) {
        const floor = layerSolid(recipe);
        if (interfaces.some((solid) => overlaps(floor, solid)) ||
            realized.some((other) => other.part !== part && overlaps(floor, other.part.geometry))) {
          throw new Error(`槽位 ${recipe.slotId} 的磁铁孔补强与阶梯分件装配干涉`);
        }
      }
    }
  }
  return realized.map(({ part }) => part);
}

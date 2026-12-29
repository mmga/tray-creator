import { measurements, primitives, transforms } from "@jscad/modeling";
import { RENDER_CONFIG } from "@/lib/config";
import { positionSlotProfile } from "@/lib/stepped-cad-feature-graph";
import { intersectFootprints, unionGeom2Parts } from "@/lib/footprint-boolean";
import type { Geom2 } from "@jscad/modeling/src/geometries/types";
import type {
  SteppedCadBaseHoleFeature,
  SteppedCadFeatureGraph,
  SteppedCadGroupFeature,
  SteppedCadLayerFeature,
  SteppedCadMagnetPostHoleFeature,
  SteppedCadSlotHoleFeature,
} from "@/lib/stepped-cad-feature-graph";
import type { SlotGroup } from "@/types/custom-tray";

const { circle, rectangle } = primitives;
const { translate } = transforms;

const { measureAggregateBoundingBox } = measurements;
const PARTITION_TOLERANCE = 1 / RENDER_CONFIG.steppedGridScale;
const INTERFACE_FOOTPRINT_SEGMENTS = 24;
const LOCATOR_PIN_RADIUS = 3;
export const LOCATOR_CLEARANCE = 0.35;
const LOCATOR_MAX_COUNT = 6;
const LOCATOR_MIN_SPACING = 14;

export type LocatorPoint = {
  slot: SteppedCadSlotHoleFeature;
  cx: number;
  cy: number;
  radius: number;
};

export interface SteppedCadSplitPartitionRequest {
  graph: Pick<
    SteppedCadFeatureGraph,
    | "layers"
    | "groups"
    | "slotHoles"
    | "baseHoles"
    | "magnetPostHoles"
  >;
  layoutGroups: readonly Pick<SlotGroup, "id" | "splitPartGroupId">[];
  rectangular: boolean;
  enableLocators?: boolean;
}

export interface SteppedCadPartitionedGroup {
  group: SteppedCadGroupFeature;
  footprint: Geom2;
  fromHeight: number;
}

export interface SteppedCadSupportFootprintAtHeight {
  topHeight: number;
  groupIds: readonly string[];
  footprint: Geom2;
}

export interface SteppedCadSplitPartitionUnit {
  unitKey: string;
  groups: readonly SteppedCadGroupFeature[];
  groupIds: readonly string[];
  slotHoles: readonly SteppedCadSlotHoleFeature[];
  locatorPoints: readonly LocatorPoint[];
  baseHoles: readonly SteppedCadBaseHoleFeature[];
  magnetPostHoles: readonly SteppedCadMagnetPostHoleFeature[];
  minHeight: number;
  maxHeight: number;
  externalBaseHeight: number;
  partitionFootprint: Geom2 | null;
  partitionedGroups: readonly SteppedCadPartitionedGroup[];
  supportFootprint: Geom2 | null;
  supportFootprintsByHeight: readonly SteppedCadSupportFootprintAtHeight[];
  locatorSupportFootprint: Geom2 | null;
}

export interface SteppedCadSplitPartitionPlan {
  units: readonly SteppedCadSplitPartitionUnit[];
}

interface MutableSplitUnit {
  unitKey: string;
  groups: SteppedCadGroupFeature[];
  slotHoles: SteppedCadSlotHoleFeature[];
  locatorPoints: LocatorPoint[];
  baseHoles: SteppedCadBaseHoleFeature[];
  magnetPostHoles: SteppedCadMagnetPostHoleFeature[];
  minHeight: number;
  maxHeight: number;
}

function isEmptyGeom2(geometry: Geom2 | null | undefined) {
  const sides = (geometry as Geom2 & { sides?: unknown[] } | null | undefined)
    ?.sides;
  return !geometry || !Array.isArray(sides) || sides.length === 0;
}

function getSlotCenter(slotHoles: readonly SteppedCadSlotHoleFeature[]) {
  const totals = slotHoles.reduce(
    (acc, slot) => ({ x: acc.x + slot.cx, y: acc.y + slot.cy }),
    { x: 0, y: 0 },
  );
  const count = Math.max(slotHoles.length, 1);
  return [totals.x / count, totals.y / count];
}

function selectInterfaceLocatorPoints(slots: readonly SteppedCadSlotHoleFeature[]) {
  const candidates = slots.map((slotHole) => ({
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

  const center = getSlotCenter(slots);
  const remaining = [...candidates];
  const selected: LocatorPoint[] = [];
  const firstIndex = remaining.reduce((bestIndex, candidate, index) => {
    const best = remaining[bestIndex];
    const candidateDistance = Math.hypot(candidate.cx - center[0], candidate.cy - center[1]);
    const bestDistance = Math.hypot(best.cx - center[0], best.cy - center[1]);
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

function buildSplitUnitKeyByGroupId(
  groups: readonly SteppedCadGroupFeature[],
  layoutGroups: readonly Pick<SlotGroup, "id" | "splitPartGroupId">[],
) {
  const groupIds = new Set(groups.map((group) => group.groupId));
  const parentByGroupId = new Map<string, string>();

  for (const groupId of groupIds) {
    parentByGroupId.set(groupId, groupId);
  }

  const find = (groupId: string): string => {
    const parent = parentByGroupId.get(groupId) ?? groupId;
    if (parent === groupId) return parent;
    const root = find(parent);
    parentByGroupId.set(groupId, root);
    return root;
  };

  const unionKeys = (left: string, right: string) => {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot !== rightRoot) {
      parentByGroupId.set(leftRoot, rightRoot);
    }
  };

  for (const group of layoutGroups) {
    const targetGroupId = group.splitPartGroupId;
    if (targetGroupId && groupIds.has(group.id) && groupIds.has(targetGroupId)) {
      unionKeys(group.id, targetGroupId);
    }
  }

  return new Map([...groupIds].map((groupId) => [groupId, find(groupId)]));
}

function buildSplitUnits(
  request: SteppedCadSplitPartitionRequest,
): MutableSplitUnit[] {
  const { graph } = request;
  const keyByGroupId = buildSplitUnitKeyByGroupId(
    graph.groups,
    request.layoutGroups,
  );
  const unitsByKey = new Map<string, MutableSplitUnit>();

  for (const group of graph.groups) {
    const unitKey = keyByGroupId.get(group.groupId) ?? group.groupId;
    const unit = unitsByKey.get(unitKey) ?? {
      unitKey,
      groups: [],
      slotHoles: [],
      locatorPoints: [],
      baseHoles: [],
      magnetPostHoles: [],
      minHeight: group.columnHeight,
      maxHeight: group.columnHeight,
    };
    unit.groups.push(group);
    unit.minHeight = Math.min(unit.minHeight, group.columnHeight);
    unit.maxHeight = Math.max(unit.maxHeight, group.columnHeight);
    unitsByKey.set(unitKey, unit);
  }

  for (const unit of unitsByKey.values()) {
    const groupIds = new Set(unit.groups.map((group) => group.groupId));
    unit.slotHoles = graph.slotHoles.filter((hole) => groupIds.has(hole.groupId));
    if (request.enableLocators && unit.minHeight > graph.layers[0].toHeight) {
      unit.locatorPoints = selectInterfaceLocatorPoints(unit.slotHoles);
    }
    unit.baseHoles = graph.baseHoles.filter((hole) => groupIds.has(hole.groupId));
    unit.magnetPostHoles = graph.magnetPostHoles.filter((hole) =>
      groupIds.has(hole.groupId)
    );
    unit.groups.sort((left, right) => left.columnHeight - right.columnHeight);
  }

  return [...unitsByKey.values()].sort(
    (left, right) =>
      left.minHeight - right.minHeight || left.maxHeight - right.maxHeight,
  );
}

interface Partition {
  strip: Geom2 | null;
  material: Geom2;
}

function partitionCut(left: number, right: number, middle: number, blocked: readonly [number, number][]) {
  if (right - left <= 2 * PARTITION_TOLERANCE) return;
  const preferred = left + PARTITION_TOLERANCE < middle && middle < right - PARTITION_TOLERANCE
    ? middle : (left + right) / 2;
  if (blocked.every(([a, b]) => preferred < a || preferred > b)) return preferred;

  // 原切线穿过定位销时，在两侧槽口与所有销之间选最宽的可用间隙。
  let width = 2 * PARTITION_TOLERANCE;
  let cut: number | undefined;
  for (const [a, b] of [...blocked, [right, right]]) {
    const gap = Math.min(a, right) - left;
    if (gap > width) {
      width = gap;
      cut = left + gap / 2;
    }
    left = Math.max(left, b);
    if (left >= right) break;
  }
  return cut;
}

function buildPartitionFootprints(
  units: readonly MutableSplitUnit[],
  layers: ReadonlyMap<number, SteppedCadLayerFeature>,
  rectangular: boolean,
) {
  const partitionsByHeight = new Map<number, Map<string, Partition>>();
  const unitsByHeight = new Map<number, MutableSplitUnit[]>();

  for (const unit of units) {
    let previous: number | undefined;
    for (const { columnHeight } of unit.groups) {
      if (columnHeight === previous) continue;
      const from = layers.get(columnHeight)!.fromHeight;
      if (previous !== undefined && previous !== from) {
        throw new Error(`拆件归并跳过了中间层 ${from} mm，请将中间层一起归并或取消跨层归并`);
      }
      const sameHeightUnits = unitsByHeight.get(columnHeight) ?? [];
      sameHeightUnits.push(unit);
      unitsByHeight.set(columnHeight, sameHeightUnits);
      previous = columnHeight;
    }
  }

  for (const [height, sameHeightUnits] of unitsByHeight) {
    if (sameHeightUnits.length < 2) continue;

    const partitions = new Map<string, Partition>();
    partitionsByHeight.set(height, partitions);
    const material = layers.get(height)!.footprint;
    if (!rectangular) {
      const bodies = sameHeightUnits.map(unit => unionGeom2Parts(unit.groups
        .filter(group => group.columnHeight === height).map(group => group.footprint)));
      // 同高独立轮廓各用自己的材料，重合区域则从整层切分。
      if (!bodies.some((a, i) => bodies.slice(i + 1).some(b => !isEmptyGeom2(intersectFootprints(a, b))))) {
        sameHeightUnits.forEach((unit, i) => partitions.set(unit.unitKey, { strip: null, material: bodies[i] }));
        continue;
      }
    }

    const entries = sameHeightUnits.map(unit => {
      const slots = unit.slotHoles.filter(slot => slot.topHeight >= height);
      return {
        unit,
        center: getSlotCenter(slots),
        bounds: measureAggregateBoundingBox(slots.map(positionSlotProfile)),
      };
    });
    const spread = (axis: number) => Math.max(...entries.map(e => e.center[axis])) -
      Math.min(...entries.map(e => e.center[axis]));
    const axes = spread(0) >= spread(1) ? [0, 1] : [1, 0];
    const pins = units.filter(unit => layers.get(unit.minHeight)!.fromHeight === height)
      .flatMap(unit => unit.locatorPoints);
    const cuts: number[] = [];
    const axis = axes.find(axis => {
      entries.sort((a, b) => a.center[axis] - b.center[axis]);
      const blocked = pins.map(({ cx, cy, radius }): [number, number] => {
        const center = axis === 0 ? cx : cy;
        return [center - radius - PARTITION_TOLERANCE, center + radius + PARTITION_TOLERANCE];
      }).sort(([a], [b]) => a - b);
      cuts.length = 0;
      for (let i = 1; i < entries.length; i++) {
        const left = entries[i - 1], right = entries[i];
        const cut = partitionCut(left.bounds[1][axis], right.bounds[0][axis],
          (left.center[axis] + right.center[axis]) / 2, blocked);
        if (cut === undefined) return false;
        cuts.push(cut);
      }
      return true;
    });
    if (axis === undefined) {
      const hint = pins.length ? "并避开定位柱，请关闭定位柱、调整排布" : "，请调整排布";
      throw new Error(`高度 ${height} mm 的同高分组无法沿 X 或 Y 直线分开${hint}或在「拆件归并」中合并相关组`);
    }

    const [min, max] = measureAggregateBoundingBox(material, sameHeightUnits.flatMap(unit =>
      unit.groups.map(group => group.footprint)));
    let start = min[axis];
    for (const [i, current] of entries.entries()) {
      const end = cuts[i] ?? max[axis];
      const size: [number, number] = [max[0] - min[0], max[1] - min[1]];
      const center: [number, number] = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2];
      size[axis] = end - start;
      center[axis] = (start + end) / 2;
      partitions.set(current.unit.unitKey, { strip: rectangle({ size, center }), material });
      start = end;
    }
  }
  return partitionsByHeight;
}

function buildPartitionedGroups(
  unit: MutableSplitUnit,
  partitions: ReadonlyMap<number, ReadonlyMap<string, Partition>>,
  layers: ReadonlyMap<number, SteppedCadLayerFeature>,
  rectangular: boolean,
) {
  // 共用某层时必须逐层分料。独占的贴合归并仍从同一底面叠加原轮廓，避免交界重复取整。
  const byLayer = rectangular || unit.groups.some(group => partitions.has(group.columnHeight));
  const baseHeight = layers.get(unit.minHeight)!.fromHeight;
  return unit.groups
    .map<SteppedCadPartitionedGroup | null>((group) => {
      const layer = layers.get(group.columnHeight)!;
      const partition = partitions.get(group.columnHeight)?.get(unit.unitKey);
      const body = byLayer || group.columnHeight === unit.maxHeight ? layer.footprint : group.footprint;
      const source = partition?.material ?? body;
      const footprint = partition?.strip ? intersectFootprints(source, partition.strip) : source;
      const fromHeight = byLayer ? layer.fromHeight : baseHeight;
      return isEmptyGeom2(footprint) ? null : { group, footprint, fromHeight };
    })
    .filter((entry): entry is SteppedCadPartitionedGroup => entry !== null);
}

function buildSupportFootprintsByHeight(
  partitionedGroups: readonly SteppedCadPartitionedGroup[],
) {
  const entriesByHeight = new Map<number, SteppedCadPartitionedGroup[]>();
  for (const entry of partitionedGroups) {
    const sameHeight = entriesByHeight.get(entry.group.columnHeight) ?? [];
    sameHeight.push(entry);
    entriesByHeight.set(entry.group.columnHeight, sameHeight);
  }

  return [...entriesByHeight.entries()].map(([topHeight, entries]) => ({
    topHeight,
    groupIds: entries.map((entry) => entry.group.groupId),
    footprint: unionGeom2Parts(entries.map((entry) => entry.footprint)),
  }));
}

function buildLocatorSupportFootprint(
  unit: MutableSplitUnit,
  partitionFootprint: Geom2 | null,
  supportFootprint: Geom2 | null,
) {
  if (unit.slotHoles.length === 0) return supportFootprint;

  const slotFootprints = unit.slotHoles.map((slotHole) =>
    translate(
      [slotHole.cx, slotHole.cy],
      circle({
        radius: slotHole.connectorRadius,
        segments: INTERFACE_FOOTPRINT_SEGMENTS,
      }),
    ) as Geom2
  );
  const footprint = unionGeom2Parts(slotFootprints);
  if (!partitionFootprint) return footprint;

  const clipped = intersectFootprints(footprint, partitionFootprint);
  return isEmptyGeom2(clipped) ? footprint : clipped;
}

export function buildSteppedCadSplitPartitionPlan(
  request: SteppedCadSplitPartitionRequest,
): SteppedCadSplitPartitionPlan {
  const mutableUnits = buildSplitUnits(request);
  const layers = new Map(request.graph.layers.map(layer => [layer.toHeight, layer]));
  const partitions = buildPartitionFootprints(mutableUnits, layers, request.rectangular);

  return {
    units: mutableUnits.map((unit) => {
      const partitionFootprint = partitions.get(unit.minHeight)?.get(unit.unitKey)?.strip ?? null;
      const externalBaseHeight = layers.get(unit.minHeight)!.fromHeight;
      const partitionedGroups = buildPartitionedGroups(unit, partitions, layers, request.rectangular);
      const supportFootprint = partitionedGroups.length > 0
        ? unionGeom2Parts(partitionedGroups.map((entry) => entry.footprint))
        : null;

      return {
        unitKey: unit.unitKey,
        groups: unit.groups,
        groupIds: unit.groups.map((group) => group.groupId),
        slotHoles: unit.slotHoles,
        locatorPoints: unit.locatorPoints,
        baseHoles: unit.baseHoles,
        magnetPostHoles: unit.magnetPostHoles,
        minHeight: unit.minHeight,
        maxHeight: unit.maxHeight,
        externalBaseHeight,
        partitionFootprint,
        partitionedGroups,
        supportFootprint,
        supportFootprintsByHeight: buildSupportFootprintsByHeight(
          partitionedGroups,
        ),
        locatorSupportFootprint: buildLocatorSupportFootprint(
          unit,
          partitionFootprint,
          supportFootprint,
        ),
      };
    }),
  };
}

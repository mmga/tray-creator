import { expansions } from "@jscad/modeling";
import { intersectFootprints, subtractFootprints, unionGeom2Parts } from "@/lib/footprint-boolean";
import type { Geom2 } from "@jscad/modeling/src/geometries/types";
import { insetGeom2 } from "@/lib/outline-geometry";
import type {
  SteppedCadSplitPartitionPlan,
  SteppedCadSplitPartitionUnit,
} from "@/lib/stepped-cad-split-partition-plan";
import type {
  SplitGrooveType,
  SteppedLayoutParams,
} from "@/types/custom-tray";

const { offset } = expansions;

const DEFAULT_INTERFACE_GROOVE_INSET = 1;
const INSET_INTERFACE_GROOVE_INSET = 1;
const DEFAULT_INTERFACE_CLEARANCE = 0.1;
const INTERFACE_FOOTPRINT_SEGMENTS = 24;
const LOCATOR_RECESS_DEPTH = 2;

type AssemblyMode = {
  enableRecess: boolean;
  grooveType: SplitGrooveType;
  enableLocators: boolean;
};

export type SteppedCadSplitProfileIssueCode =
  | "empty-contact-footprint"
  | "empty-male-after-inset"
  | "empty-female-after-clip"
  | "geom2-op-failed";

export interface SteppedCadSplitProfileIssue {
  code: SteppedCadSplitProfileIssueCode;
  unitKey: string;
  interfaceHeight?: number;
  detail?: string;
}

export interface SteppedCadSplitProfileRequest {
  partitionPlan: SteppedCadSplitPartitionPlan;
  params: Pick<
    SteppedLayoutParams,
    | "splitGrooveDepth"
    | "splitGrooveType"
    | "enableSplitRecess"
    | "enableSplitLocators"
    | "splitAssemblyMode"
  >;
}

export interface SteppedCadSplitInterfaceProfile {
  interfaceHeight: number;
  grooveType: SplitGrooveType;
  contactFootprint: Geom2;
  maleFootprint: Geom2 | null;
  femaleFootprint: Geom2 | null;
  depth: number;
  state: "active" | "suppressed-empty-inset" | "suppressed-empty-clip";
  upperUnitKey: string;
  lowerUnitKey: string;
}

export interface SteppedCadLayerProfilePlan {
  kind: "body-band" | "recess-shell-band" | "tenon-band";
  fromHeight: number;
  toHeight: number;
  footprint: Geom2;
  interfaceHeight?: number;
}

export interface SteppedCadSplitProfileUnit {
  unitKey: string;
  groupIds: string[];
  baseHeight: number;
  topHeight: number;
  interfaceProfiles: SteppedCadSplitInterfaceProfile[];
  layerProfiles: SteppedCadLayerProfilePlan[];
}

export interface SteppedCadSplitProfilePlan {
  depthByHeight: ReadonlyMap<number, number>;
  units: SteppedCadSplitProfileUnit[];
  interfaces: SteppedCadSplitInterfaceProfile[];
  issues: SteppedCadSplitProfileIssue[];
}

function isEmptyGeom2(geometry: Geom2 | null | undefined) {
  const sides = (geometry as Geom2 & { sides?: unknown[] } | null | undefined)
    ?.sides;
  return !geometry || !Array.isArray(sides) || sides.length === 0;
}

function sortIssues(issues: SteppedCadSplitProfileIssue[]) {
  return [...issues].sort((left, right) => {
    if (left.unitKey !== right.unitKey) {
      return left.unitKey.localeCompare(right.unitKey);
    }
    return (left.interfaceHeight ?? -1) - (right.interfaceHeight ?? -1);
  });
}

function sortInterfaces(interfaces: SteppedCadSplitInterfaceProfile[]) {
  return [...interfaces].sort((left, right) => {
    if (left.interfaceHeight !== right.interfaceHeight) {
      return left.interfaceHeight - right.interfaceHeight;
    }
    if (left.lowerUnitKey !== right.lowerUnitKey) {
      return left.lowerUnitKey.localeCompare(right.lowerUnitKey);
    }
    return left.upperUnitKey.localeCompare(right.upperUnitKey);
  });
}

function sortLayers(layers: SteppedCadLayerProfilePlan[]) {
  const rank: Record<SteppedCadLayerProfilePlan["kind"], number> = {
    "body-band": 0,
    "recess-shell-band": 1,
    "tenon-band": 2,
  };
  return [...layers].sort((left, right) => {
    if (left.fromHeight !== right.fromHeight) {
      return left.fromHeight - right.fromHeight;
    }
    if (left.toHeight !== right.toHeight) {
      return left.toHeight - right.toHeight;
    }
    return rank[left.kind] - rank[right.kind];
  });
}

export function resolveAssemblyMode(
  params: Pick<
    SteppedLayoutParams,
    "splitGrooveType" | "enableSplitRecess" | "enableSplitLocators" | "splitAssemblyMode"
  >,
): AssemblyMode {
  const grooveType: SplitGrooveType =
    params.splitGrooveType === "inset" ? "inset" : "profile";

  return {
    enableRecess:
      params.enableSplitRecess === true ||
      params.splitAssemblyMode === "locator-recess",
    grooveType,
    enableLocators:
      params.enableSplitLocators === true ||
      params.splitAssemblyMode === "locator-recess",
  };
}

function insetInterfaceFootprint(footprint: Geom2) {
  try {
    return insetGeom2(
      footprint,
      DEFAULT_INTERFACE_GROOVE_INSET,
    ) ?? footprint;
  } catch {
    return footprint;
  }
}

function buildSplitGrooveMaleFootprint(
  splitUnit: SteppedCadSplitPartitionUnit,
  grooveType: SplitGrooveType,
) {
  const footprint = splitUnit.supportFootprint;
  if (!footprint || grooveType !== "inset") {
    return footprint;
  }

  const insetParts = splitUnit.partitionedGroups
    .map((entry) => {
      try {
        return insetGeom2(entry.footprint, INSET_INTERFACE_GROOVE_INSET);
      } catch {
        return null;
      }
    })
    .filter((item): item is Geom2 => item !== null && !isEmptyGeom2(item));

  if (insetParts.length === 0) {
    return null;
  }

  return unionGeom2Parts(insetParts);
}

function offsetInterfaceFootprint(footprint: Geom2, delta: number) {
  if (delta <= 0) {
    return footprint;
  }

  try {
    const expanded = offset(
      {
        delta,
        corners: "edge",
        segments: INTERFACE_FOOTPRINT_SEGMENTS,
      },
      footprint,
    ) as Geom2;
    return isEmptyGeom2(expanded) ? footprint : expanded;
  } catch {
    return footprint;
  }
}

function subtractGeom2Safe(
  source: Geom2,
  cutter: Geom2,
  issues: SteppedCadSplitProfileIssue[],
  unitKey: string,
  interfaceHeight: number,
) {
  try {
    const result = subtractFootprints(source, cutter);
    return isEmptyGeom2(result) ? null : result;
  } catch (error) {
    issues.push({
      code: "geom2-op-failed",
      unitKey,
      interfaceHeight,
      detail: error instanceof Error ? error.message : String(error),
    });
    return source;
  }
}

// 同一高度的槽底会合并，所有参与的榫头、定位销和孔都要服从最薄一侧。
function interfaceDepths(units: readonly SteppedCadSplitPartitionUnit[], requested: number) {
  const depths = new Map<number, number>();
  if (requested <= 0) return depths;

  for (const { externalBaseHeight: height, maxHeight } of units) {
    if (height > 0) depths.set(height, Math.min(depths.get(height) ?? requested, maxHeight - height));
  }
  for (const unit of units) {
    for (const { group, fromHeight } of unit.partitionedGroups) {
      const height = group.columnHeight;
      const depth = depths.get(height);
      if (depth !== undefined) depths.set(height, Math.min(depth, height - fromHeight));
    }
  }
  return depths;
}

function buildInterfaceProfiles(
  splitUnits: readonly SteppedCadSplitPartitionUnit[],
  assemblyMode: AssemblyMode,
  depthByHeight: ReadonlyMap<number, number>,
  issues: SteppedCadSplitProfileIssue[],
) {
  if (!depthByHeight.size || (!assemblyMode.enableRecess && assemblyMode.enableLocators)) {
    return [] as SteppedCadSplitInterfaceProfile[];
  }

  const interfaces: SteppedCadSplitInterfaceProfile[] = [];
  for (const lowerUnit of splitUnits) {
    const lowerHeights = new Set(lowerUnit.partitionedGroups.map(entry => entry.group.columnHeight));

    for (const upperUnit of splitUnits) {
      if (upperUnit.unitKey === lowerUnit.unitKey) {
        continue;
      }

      const interfaceHeight = upperUnit.externalBaseHeight;
      if (!lowerHeights.has(interfaceHeight)) continue;
      const depth = depthByHeight.get(interfaceHeight)!;
      if (depth <= 0) continue;
      if (assemblyMode.enableRecess) {
        const contactFootprint = upperUnit.supportFootprint;
        if (!contactFootprint) {
          issues.push({
            code: "empty-contact-footprint",
            unitKey: lowerUnit.unitKey,
            interfaceHeight,
          });
          continue;
        }

        const lowerContactFootprint = lowerUnit.supportFootprintsByHeight.find(
          (entry) => entry.topHeight === interfaceHeight,
        )?.footprint ?? null;
        if (!lowerContactFootprint) {
          issues.push({
            code: "empty-contact-footprint",
            unitKey: lowerUnit.unitKey,
            interfaceHeight,
          });
          continue;
        }

        const maleFootprint = buildSplitGrooveMaleFootprint(
          upperUnit,
          assemblyMode.grooveType,
        );
        if (!maleFootprint) {
          interfaces.push({
            interfaceHeight,
            grooveType: assemblyMode.grooveType,
            contactFootprint,
            maleFootprint: null,
            femaleFootprint: null,
            depth,
            state: "suppressed-empty-inset",
            upperUnitKey: upperUnit.unitKey,
            lowerUnitKey: lowerUnit.unitKey,
          });
          issues.push({
            code: "empty-male-after-inset",
            unitKey: upperUnit.unitKey,
            interfaceHeight,
          });
          continue;
        }

        const femaleFootprint = offsetInterfaceFootprint(
          maleFootprint,
          DEFAULT_INTERFACE_CLEARANCE,
        );
        // 只用交集判断是否接触。用原刀具直接切下件，避免在同一边上连续取整。
        if (isEmptyGeom2(intersectFootprints(femaleFootprint, lowerContactFootprint))) {
          interfaces.push({
            interfaceHeight,
            grooveType: assemblyMode.grooveType,
            contactFootprint,
            maleFootprint,
            femaleFootprint: null,
            depth,
            state: "suppressed-empty-clip",
            upperUnitKey: upperUnit.unitKey,
            lowerUnitKey: lowerUnit.unitKey,
          });
          issues.push({
            code: "empty-female-after-clip",
            unitKey: lowerUnit.unitKey,
            interfaceHeight,
          });
          continue;
        }

        interfaces.push({
          interfaceHeight,
          grooveType: assemblyMode.grooveType,
          contactFootprint,
          maleFootprint,
          femaleFootprint,
          depth,
          state: "active",
          upperUnitKey: upperUnit.unitKey,
          lowerUnitKey: lowerUnit.unitKey,
        });
        continue;
      }

      const contactFootprint = upperUnit.locatorSupportFootprint;
      if (!contactFootprint) {
        issues.push({
          code: "empty-contact-footprint",
          unitKey: lowerUnit.unitKey,
          interfaceHeight,
        });
        continue;
      }

      const pocketFootprint = insetInterfaceFootprint(contactFootprint);
      if (isEmptyGeom2(pocketFootprint)) {
        issues.push({
          code: "empty-male-after-inset",
          unitKey: upperUnit.unitKey,
          interfaceHeight,
        });
        continue;
      }

      interfaces.push({
        interfaceHeight,
        grooveType: assemblyMode.grooveType,
        contactFootprint,
        maleFootprint: pocketFootprint,
        femaleFootprint: pocketFootprint,
        depth,
        state: "active",
        upperUnitKey: upperUnit.unitKey,
        lowerUnitKey: lowerUnit.unitKey,
      });
    }
  }

  return sortInterfaces(interfaces);
}

function buildUnitLayerProfiles(
  splitUnit: SteppedCadSplitPartitionUnit,
  interfaces: SteppedCadSplitInterfaceProfile[],
  issues: SteppedCadSplitProfileIssue[],
) {
  const baseHeight = splitUnit.externalBaseHeight;
  const groupFootprints = splitUnit.partitionedGroups;
  const layers: SteppedCadLayerProfilePlan[] = [];

  const activeLowerInterfaces = interfaces.filter(
    (item) =>
      item.lowerUnitKey === splitUnit.unitKey &&
      item.state === "active" &&
      item.femaleFootprint &&
      item.depth > 0,
  );
  const femaleByHeight = new Map<
    number,
    { depth: number; footprint: Geom2 }
  >();
  for (const profile of activeLowerInterfaces) {
    const existing = femaleByHeight.get(profile.interfaceHeight);
    if (!existing) {
      femaleByHeight.set(profile.interfaceHeight, {
        depth: profile.depth,
        footprint: profile.femaleFootprint!,
      });
      continue;
    }

    femaleByHeight.set(profile.interfaceHeight, {
      depth: Math.max(existing.depth, profile.depth),
      footprint: unionGeom2Parts([
        existing.footprint,
        profile.femaleFootprint!,
      ]),
    });
  }

  for (const entry of groupFootprints) {
    const interfaceEntry = femaleByHeight.get(entry.group.columnHeight);
    const topHeight = entry.group.columnHeight;
    const lowerSliceTop = interfaceEntry
      ? Math.max(entry.fromHeight, topHeight - interfaceEntry.depth)
      : topHeight;

    let bodyFootprint = entry.footprint;
    if (interfaceEntry) {
      const shellFootprint = subtractGeom2Safe(
        entry.footprint,
        interfaceEntry.footprint,
        issues,
        splitUnit.unitKey,
        topHeight,
      );
      if (shellFootprint && !isEmptyGeom2(shellFootprint) && topHeight > lowerSliceTop) {
        // 壳和槽底沿同一次裁剪产生的交点拼回下层，避免交界处重复裁剪产生窄缝。
        const floor = intersectFootprints(entry.footprint, interfaceEntry.footprint);
        bodyFootprint = unionGeom2Parts([shellFootprint, floor]);
        layers.push({
          kind: "recess-shell-band",
          fromHeight: lowerSliceTop,
          toHeight: topHeight,
          footprint: shellFootprint,
          interfaceHeight: topHeight,
        });
      }
    }
    if (lowerSliceTop > entry.fromHeight) {
      layers.push({
        kind: "body-band",
        fromHeight: entry.fromHeight,
        toHeight: lowerSliceTop,
        footprint: bodyFootprint,
        interfaceHeight: interfaceEntry ? topHeight : undefined,
      });
    }
  }

  const activeUpperInterfaces = interfaces.filter(
    (item) =>
      item.upperUnitKey === splitUnit.unitKey &&
      item.state === "active" &&
      item.maleFootprint &&
      item.depth > 0,
  );
  if (activeUpperInterfaces.length > 0 && baseHeight > 0) {
    const tenonDepth = Math.max(...activeUpperInterfaces.map((item) => item.depth));
    const tenonFootprint = unionGeom2Parts(
      activeUpperInterfaces.map((item) => item.maleFootprint!),
    );
    const fromHeight = Math.max(0, baseHeight - tenonDepth);
    if (!isEmptyGeom2(tenonFootprint) && baseHeight > fromHeight) {
      layers.push({
        kind: "tenon-band",
        fromHeight,
        toHeight: baseHeight,
        footprint: tenonFootprint,
        interfaceHeight: baseHeight,
      });
    }
  }

  return sortLayers(layers);
}

export function buildSteppedCadSplitProfilePlan({
  partitionPlan,
  params,
}: SteppedCadSplitProfileRequest): SteppedCadSplitProfilePlan {
  const splitUnits = partitionPlan.units;
  const assemblyMode = resolveAssemblyMode(params);
  const issues: SteppedCadSplitProfileIssue[] = [];
  const grooveDepth = params.splitGrooveDepth ?? 0;
  const depthByHeight = interfaceDepths(splitUnits,
    assemblyMode.enableRecess ? Math.min(grooveDepth, LOCATOR_RECESS_DEPTH) : grooveDepth);
  const interfaces = buildInterfaceProfiles(
    splitUnits,
    assemblyMode,
    depthByHeight,
    issues,
  );

  const units = splitUnits.map<SteppedCadSplitProfileUnit>((splitUnit) => {
    const baseHeight = splitUnit.externalBaseHeight;
    return {
      unitKey: splitUnit.unitKey,
      groupIds: [...splitUnit.groupIds],
      baseHeight,
      topHeight: splitUnit.maxHeight,
      interfaceProfiles: interfaces.filter(
        (item) =>
          item.lowerUnitKey === splitUnit.unitKey ||
          item.upperUnitKey === splitUnit.unitKey,
      ),
      layerProfiles: buildUnitLayerProfiles(
        splitUnit,
        interfaces,
        issues,
      ),
    };
  }).sort((left, right) => {
    if (left.baseHeight !== right.baseHeight) {
      return left.baseHeight - right.baseHeight;
    }
    if (left.topHeight !== right.topHeight) {
      return left.topHeight - right.topHeight;
    }
    return left.unitKey.localeCompare(right.unitKey);
  });

  return {
    depthByHeight,
    units,
    interfaces,
    issues: sortIssues(issues),
  };
}

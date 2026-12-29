import { deriveStorageSteppedTraySize } from "@/lib/storage-stepped-plan";
import { calculateTrayDimensions } from "@/lib/tray-model";
import { calculateCustomTrayFootprint, resolveCustomFootprintStyle } from "@/lib/custom-layout-math";
import { buildCustomContouredState } from "@/lib/custom-contoured-footprint";
import { buildSteppedContouredState } from "@/lib/stepped-contoured-footprint";
import { calculateSteppedEffectiveDimensions, getSteppedOutputSize } from "@/lib/stepped-layout-math";
import type {
  BaseConverterParams,
  CustomLayoutParams,
  SteppedLayoutParams,
} from "@/types/custom-tray";
import type { StorageSteppedParams } from "@/types/storage-stepped";
import type { StorageSteppedHeightSpecId } from "@/types/storage-stepped";
import {
  normalizeBaseConverterParams,
  resolveBaseConverterGeometry,
} from "@/lib/base-converter-config";
import type { TrayParams } from "@/types/tray";
import { getGridSlotGeometry } from "@/lib/grid-config";
import type { ModeParamSnapshot } from "@/lib/mode-param-snapshot";
import { resolveStackableBoxParams } from "@/lib/stackable-box";

export type GridDraftStructureMode =
  | "full"
  | "half-circle"
  | "base-plate-only";

export type DraftSummary =
  | {
      mode: "grid";
      /** 托盘或堆叠盒体结构。 */
      kind: "tray" | "box";
      rows: number;
      columns: number;
      structureMode: GridDraftStructureMode;
      baseSizeLabel: string;
      trayWidth: number;
      trayDepth: number;
      trayHeight?: number;
    }
  | {
      mode: "custom";
      footprintStyle?: CustomLayoutParams["footprintStyle"];
      kind: "tray" | "box";
      slotCount: number;
      trayWidth: number;
      trayDepth: number;
      trayHeight?: number;
    }
  | {
      mode: "base-converter";
      sourceLabel: string;
      targetLabel: string;
      trayWidth: number;
      trayDepth: number;
    }
  | {
      mode: "stepped";
      footprintStyle?: SteppedLayoutParams["footprintStyle"];
      groupCount: number;
      slotCount: number;
      trayWidth: number;
      trayDepth: number;
    }
  | {
      mode: "storage-stepped";
      heightSpecId: StorageSteppedHeightSpecId;
      interfaceVersion: number;
      slotCount: number;
      slotCounts: number[];
      trayDepths?: number[];
      trayWidth: number;
      trayDepth: number;
    };

export type DraftSummaryByMode = {
  [K in DraftSummary["mode"]]: Extract<DraftSummary, { mode: K }>;
};

export type DraftParamsByMode = {
  grid: TrayParams;
  custom: CustomLayoutParams;
  "base-converter": BaseConverterParams;
  stepped: SteppedLayoutParams;
  "storage-stepped": StorageSteppedParams;
};

function getGridStructureMode(params: TrayParams): GridDraftStructureMode {
  if (params.basePlateOnly) {
    return "base-plate-only";
  }
  if (params.halfCircleSlots && (params.rows === 1 || params.columns === 1)) {
    return "half-circle";
  }
  return "full";
}

function buildGridDraftSummary(
  params: TrayParams,
): DraftSummaryByMode["grid"] {
  const box = resolveStackableBoxParams(params.stackableBox);
  const { shape, baseWidth, baseHeight } = getGridSlotGeometry(params);
  const grid = {
    mode: "grid",
    rows: params.rows,
    columns: params.columns,
    structureMode: getGridStructureMode(params),
    baseSizeLabel: shape === "rectangle" ? `${baseWidth}×${baseHeight}mm` : `${baseWidth}mm`,
  } as const;
  if (box.enabled) {
    return {
      ...grid,
      kind: "box",
      trayWidth: box.outerWidth,
      trayDepth: box.outerDepth,
      trayHeight: box.outerHeight,
    };
  }
  const dimensions = calculateTrayDimensions(params);
  return {
    ...grid,
    kind: "tray",
    trayWidth: dimensions.width,
    trayDepth: dimensions.depth,
  };
}

function buildCustomDraftSummary(
  params: CustomLayoutParams,
): DraftSummaryByMode["custom"] {
  const footprintStyle = resolveCustomFootprintStyle(params);
  const box = resolveStackableBoxParams(params.stackableBox);
  if (footprintStyle === "rectangular" && box.enabled) {
    return {
      mode: "custom",
      kind: "box",
      slotCount: params.slots.length,
      trayWidth: box.outerWidth,
      trayDepth: box.outerDepth,
      trayHeight: box.outerHeight,
    };
  }
  const state = params.slots.length ? buildCustomContouredState(params) : undefined;
  const size = state?.status === "failed" ? null : calculateCustomTrayFootprint(params, state);
  return {
    mode: "custom", kind: "tray", footprintStyle, slotCount: params.slots.length,
    trayWidth: size?.width ?? 0,
    trayDepth: size?.depth ?? 0,
  };
}

function buildBaseConverterDraftSummary(
  params: BaseConverterParams,
): DraftSummaryByMode["base-converter"] {
  const normalized = normalizeBaseConverterParams(params);
  if (normalized.generationKind !== "conversion") {
    if (
      normalized.generationKind === "plain"
      && normalized.plainBaseShape === "square"
    ) {
      const profile = normalized.squareBaseSnapshot;
      return {
        mode: "base-converter",
        sourceLabel: "普通底盘 · 方形",
        targetLabel: profile.name,
        trayWidth: profile.width,
        trayDepth: profile.depth,
      };
    }
    const profile = normalized.roundBaseSnapshot;
    const sourceLabel = normalized.generationKind === "plain"
      ? "普通底盘"
      : `简版底盘 · 六边孔 ${Number(normalized.pushFitHexHole.acrossFlats.toFixed(3))}mm · X${Number(normalized.pushFitHexHole.offsetX.toFixed(3))} Y${Number(normalized.pushFitHexHole.offsetY.toFixed(3))}`;
    return {
      mode: "base-converter",
      sourceLabel,
      targetLabel: profile.name,
      trayWidth: profile.nominalDiameter,
      trayDepth: profile.nominalDiameter,
    };
  }
  const { source, target } = resolveBaseConverterGeometry(normalized);
  return {
    mode: "base-converter",
    sourceLabel: source.name,
    targetLabel: target.name,
    trayWidth: target.width,
    trayDepth: target.depth,
  };
}

function buildStorageSteppedDraftSummary(
  params: StorageSteppedParams,
): DraftSummaryByMode["storage-stepped"] {
  const slotCounts = params.trays.map((tray) => tray.slots.length);
  const firstTraySize = deriveStorageSteppedTraySize(params.interface);
  const trayDepths = params.interface.stepDepths?.map((_, index) =>
    deriveStorageSteppedTraySize(params.interface, index).depth,
  );
  return {
    mode: "storage-stepped",
    heightSpecId: params.heightSpecId,
    interfaceVersion: params.interfaceVersion,
    slotCount: slotCounts.reduce((total, count) => total + count, 0),
    slotCounts,
    trayWidth: firstTraySize.width,
    trayDepth: firstTraySize.depth,
    ...(trayDepths && { trayDepths }),
  };
}

function buildSteppedDraftSummary(params: SteppedLayoutParams): DraftSummaryByMode["stepped"] {
  const size = params.slots.length
    ? getSteppedOutputSize(params, calculateSteppedEffectiveDimensions(params, buildSteppedContouredState(params)))
    : { width: params.trayWidth, depth: params.trayDepth };
  return {
    mode: "stepped",
    footprintStyle: params.footprintStyle ?? "contoured",
    groupCount: params.groups.length,
    slotCount: params.slots.length,
    trayWidth: size.width,
    trayDepth: size.depth,
  };
}

export function buildDraftSummary<M extends keyof DraftParamsByMode>(
  snapshot: ModeParamSnapshot<M>,
): DraftSummaryByMode[M] {
  const { mode, params } = snapshot;
  switch (mode) {
    case "grid":
      return buildGridDraftSummary(params as TrayParams) as DraftSummaryByMode[M];
    case "custom":
      return buildCustomDraftSummary(
        params as CustomLayoutParams,
      ) as DraftSummaryByMode[M];
    case "base-converter":
      return buildBaseConverterDraftSummary(
        params as BaseConverterParams,
      ) as DraftSummaryByMode[M];
    case "stepped":
      return buildSteppedDraftSummary(params as SteppedLayoutParams) as DraftSummaryByMode[M];
    case "storage-stepped":
      return buildStorageSteppedDraftSummary(
        params as StorageSteppedParams,
      ) as DraftSummaryByMode[M];
    default: {
      const unreachableMode: never = mode;
      throw new Error(`Unsupported draft mode: ${String(unreachableMode)}`);
    }
  }
}

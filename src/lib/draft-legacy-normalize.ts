/** 草稿摘要兼容读取。新版嵌套摘要与旧版平铺字段使用相同的类型检查。 */
import type {
  DraftParamsByMode,
  DraftSummary,
  DraftSummaryByMode,
  GridDraftStructureMode,
} from "@/lib/draft-summary";

export type DraftMode = keyof DraftParamsByMode;
type HistoricalDraftMode = DraftMode | "stepped-cad";

export type DraftListItemCompatibilityByMode = {
  grid: {
    kind: "tray" | "box";
    rows: number;
    columns: number;
    structureMode: GridDraftStructureMode;
    baseSizeLabel: string;
    trayWidth: number;
    trayDepth: number;
    trayHeight?: number;
  };
  custom: {
    kind: "tray" | "box";
    slotCount: number;
    trayWidth: number;
    trayDepth: number;
    trayHeight?: number;
  };
  "base-converter": {
    sourceLabel: string;
    targetLabel: string;
    trayWidth: number;
    trayDepth: number;
  };
  stepped: {
    groupCount: number;
    slotCount: number;
    trayWidth: number;
    trayDepth: number;
  };
  "storage-stepped": {
    heightSpecId: "standard" | "storage";
    interfaceVersion: number;
    slotCount: number;
    slotCounts: number[];
    trayWidth: number;
    trayDepth: number;
  };
};

export type UnknownDraftListItem = Partial<{
  id: unknown;
  mode: unknown;
  title: unknown;
  createdAt: unknown;
  updatedAt: unknown;
  kind: unknown;
  trayHeight: unknown;
  footprintStyle: unknown;
  trayDepths: unknown;
  summary: unknown;
  slotCount: unknown;
  groupCount: unknown;
  trayWidth: unknown;
  trayDepth: unknown;
  rowCount: unknown;
  rows: unknown;
  columns: unknown;
  structureMode: unknown;
  baseSizeLabel: unknown;
  sourceLabel: unknown;
  targetLabel: unknown;
  heightSpecId: unknown;
  interfaceVersion: unknown;
  slotCounts: unknown;
}>;

export const DRAFT_MODES: DraftMode[] = [
  "grid",
  "custom",
  "base-converter",
  "stepped",
  "storage-stepped",
];

export function isDraftMode(value: unknown): value is DraftMode {
  return DRAFT_MODES.includes(value as DraftMode);
}

function isHistoricalDraftMode(value: unknown): value is HistoricalDraftMode | "simple-stepped" {
  return value === "stepped-cad" || value === "simple-stepped" || isDraftMode(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function extractCompatibilityFields(
  summary: DraftSummary,
): DraftListItemCompatibilityByMode[DraftMode] {
  switch (summary.mode) {
    case "grid":
      return {
        kind: summary.kind,
        rows: summary.rows,
        columns: summary.columns,
        structureMode: summary.structureMode,
        baseSizeLabel: summary.baseSizeLabel,
        trayWidth: summary.trayWidth,
        trayDepth: summary.trayDepth,
        trayHeight: summary.trayHeight,
      };
    case "custom":
      return {
        kind: summary.kind,
        slotCount: summary.slotCount,
        trayWidth: summary.trayWidth,
        trayDepth: summary.trayDepth,
        trayHeight: summary.trayHeight,
      };
    case "base-converter":
      return {
        sourceLabel: summary.sourceLabel,
        targetLabel: summary.targetLabel,
        trayWidth: summary.trayWidth,
        trayDepth: summary.trayDepth,
      };
    case "stepped":
      return {
        groupCount: summary.groupCount,
        slotCount: summary.slotCount,
        trayWidth: summary.trayWidth,
        trayDepth: summary.trayDepth,
      };
    case "storage-stepped":
      return {
        heightSpecId: summary.heightSpecId,
        interfaceVersion: summary.interfaceVersion,
        slotCount: summary.slotCount,
        slotCounts: summary.slotCounts,
        trayWidth: summary.trayWidth,
        trayDepth: summary.trayDepth,
      };
    default: {
      throw new Error(`Unsupported draft summary mode: ${String(summary)}`);
    }
  }
}

function readSummary(item: UnknownDraftListItem): DraftSummary | null {
  const { mode, trayWidth, trayDepth, slotCount } = item;
  if (!isFiniteNumber(trayWidth) || !isFiniteNumber(trayDepth)) return null;
  const size = { trayWidth, trayDepth };
  const footprintStyle = item.footprintStyle === "rectangular" || item.footprintStyle === "contoured"
    ? item.footprintStyle : undefined;

  if (mode === "grid" || mode === "custom") {
    const { kind = "tray", trayHeight } = item;
    if (kind !== "tray" && kind !== "box") return null;
    if (trayHeight !== undefined && !isFiniteNumber(trayHeight)) return null;
    if (kind === "box" && trayHeight === undefined) return null;
    const shape = { ...size, kind, ...(trayHeight !== undefined && { trayHeight }) } as const;
    if (mode === "grid") {
      const { rows, columns, structureMode, baseSizeLabel } = item;
      if (!isFiniteNumber(rows) || !isFiniteNumber(columns) || typeof baseSizeLabel !== "string" ||
          (structureMode !== "full" && structureMode !== "half-circle" && structureMode !== "base-plate-only")) return null;
      return { mode, ...shape, rows, columns, structureMode, baseSizeLabel };
    }
    if (!isFiniteNumber(slotCount)) return null;
    return { mode, ...shape, slotCount, footprintStyle: item.footprintStyle === "polygonal" ? "polygonal" : footprintStyle };
  }

  if (mode === "base-converter") {
    const { sourceLabel, targetLabel } = item;
    if (typeof sourceLabel !== "string" || typeof targetLabel !== "string") return null;
    return { mode, ...size, sourceLabel, targetLabel };
  }

  if (!isFiniteNumber(slotCount)) return null;
  if (mode === "storage-stepped") {
    const { heightSpecId, interfaceVersion, slotCounts, trayDepths } = item;
    if ((heightSpecId !== "standard" && heightSpecId !== "storage") || !isFiniteNumber(interfaceVersion) ||
        !Array.isArray(slotCounts) || !slotCounts.every(isFiniteNumber)) return null;
    if (trayDepths !== undefined && (!Array.isArray(trayDepths) || !trayDepths.every(isFiniteNumber))) return null;
    return {
      mode, ...size, heightSpecId, interfaceVersion, slotCount, slotCounts,
      ...(trayDepths !== undefined && { trayDepths }),
    };
  }

  if (mode === "stepped" || mode === "stepped-cad" || mode === "simple-stepped") {
    const groupCount = mode === "simple-stepped" ? item.rowCount : item.groupCount;
    if (isFiniteNumber(groupCount)) return { mode: "stepped", ...size, slotCount, groupCount, footprintStyle };
  }
  return null;
}

export function normalizeListItem<M extends DraftMode>(
  item: UnknownDraftListItem,
  fallbackMode: M | undefined,
  rebuildSummary: (mode: DraftMode, id: string) => DraftSummary | null,
  refreshMode: DraftMode | undefined = fallbackMode,
): DraftListItemShape<M> | null {
  const historicalMode = isHistoricalDraftMode(item.mode) ? item.mode : fallbackMode;
  const mode = historicalMode === "stepped-cad" || historicalMode === "simple-stepped"
    ? "stepped"
    : historicalMode;
  if (
    !mode ||
    typeof item.id !== "string" ||
    typeof item.title !== "string" ||
    typeof item.createdAt !== "string" ||
    typeof item.updatedAt !== "string"
  ) {
    return null;
  }

  const source = item.summary && typeof item.summary === "object"
    ? item.summary as UnknownDraftListItem
    : item;
  let summary = readSummary(source);
  if (summary?.mode !== mode) {
    summary = rebuildSummary(mode, item.id);
  } else if (mode === refreshMode &&
      (summary.mode === "stepped" || (summary.mode === "custom" && summary.kind === "tray")) &&
      !summary.footprintStyle && summary.slotCount > 0) {
    // 旧托盘摘要可能只存了休眠的固定长宽。仅在读取该模式时按原参数核实。
    summary = rebuildSummary(mode, item.id) ?? { ...summary, trayWidth: 0, trayDepth: 0 };
  }
  if (!summary || summary.mode !== mode) return null;

  return {
    id: item.id,
    mode: mode as M,
    title: item.title,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    summary: summary as DraftSummaryByMode[M],
    ...(extractCompatibilityFields(summary as DraftSummary) as DraftListItemCompatibilityByMode[M]),
  };
}

/** DraftListItem 的结构形状（不含 mode 条件类型的简化版，供内部使用） */
export type DraftListItemShape<M extends DraftMode> = {
  id: string;
  mode: M;
  title: string;
  createdAt: string;
  updatedAt: string;
  summary: DraftSummaryByMode[M];
} & DraftListItemCompatibilityByMode[M];

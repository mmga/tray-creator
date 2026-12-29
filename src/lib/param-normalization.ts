import type { TrayParams } from "@/types/tray";
import type {
  AppMode,
  BaseConverterParams,
  CustomBottomHollowingParams,
  CustomLayoutParams,
  CustomMagnetPlacement,
  FreeSlot,
  SteppedLayoutParams,
} from "@/types/custom-tray";
import { BASE_MAGNET_TARGETS, normalizeBaseConverterParams } from "@/lib/base-converter-config";
import { pruneMagnetHoleTargets } from "@/lib/magnet-hole-slot-edits";
import type { MagnetHoleLayout } from "@/types/magnet-post-hole";
import {
  CUSTOM_LAYOUT_DEFAULTS,
  CUSTOM_LIMITS,
  createDefaultBottomHollowingParams,
} from "@/lib/custom-config";
import { PARAM_CONFIG } from "@/lib/grid-config";
import { normalizeGridParams } from "@/lib/grid-model-state";
import {
  getRawSteppedDisconnectDistance,
  getRawSteppedSmoothingRadius,
  migrateCustomLegacyShape,
  migrateGridLegacyShape,
  migrateSteppedLegacyShape,
  normalizeSlotIds,
  readImportedBaseHoleParams,
} from "@/lib/param-legacy-migration";
import {
  STEPPED_LAYOUT_DEFAULTS,
  STEPPED_LIMITS,
} from "@/lib/stepped-config";
import { applySteppedBaseHoleDerivedFields } from "@/lib/stepped-base-hole";
import {
  normalizeFreeSlotInstanceSnapshot,
} from "@/lib/slot-instance-factory";
import type { ImportNormalizationRecorder } from "@/lib/param-import-report";
import {
  recordBehaviorChange,
  recordDefault,
  recordMigration,
  recordValueAdjustment,
} from "@/lib/param-import-report";
import {
  MAGNET_POST_HOLE_LIMITS,
  resolveLargestMagneticBaseHolePreset,
} from "@/lib/base-hole-config";
import {
  CUSTOM_BOTTOM_HOLLOWING_LIMITS,
} from "@/lib/custom-config";
import { getBottomHollowingConfig } from "@/lib/custom-bottom-hollowing";
import type { StackableBoxParams } from "@/types/tray";
import {
  applyFlatTrayBaseHoleSupportingThickness,
} from "@/lib/base-hole-planning";
import {
  createDefaultStackableBoxParams,
  resolveStackableBoxParams,
  STACKABLE_BOX_LIMITS,
} from "@/lib/stackable-box";
import type { ParamsByMode } from "@/lib/mode-param-snapshot";
import { validateManualSplitSettings } from "@/lib/manual-split-plan";
import { normalizeStorageSteppedParams } from "@/lib/storage-stepped-normalization";
import type { StorageSteppedParams } from "@/types/storage-stepped";
import {
  migrateImportedHollowingMagnetHoles,
  migrateLegacyMagnetPostHoles,
  resolveImportedMagnetHoleLayout,
} from "@/lib/magnet-post-hole-migration";
import type { BaseHoleParams } from "@/types/tray";

type NormalizableParams = ParamsByMode[AppMode];

type ParamNormalizationStep<T extends NormalizableParams> = (
  params: T,
  recorder?: ImportNormalizationRecorder,
) => void;

type ParamNormalizationPipeline<T extends NormalizableParams> = {
  validateRequiredFields: ParamNormalizationStep<T>;
  migrateLegacyShape: ParamNormalizationStep<T>;
  normalizeSlotInstances: ParamNormalizationStep<T>;
  clampAndFillDerivedFields: ParamNormalizationStep<T>;
};

type ParamNormalizationAdapter<M extends AppMode> = {
  normalize: (
    params: ParamsByMode[M],
    recorder?: ImportNormalizationRecorder,
  ) => ParamsByMode[M];
};

type ParamNormalizationCatalog = {
  [M in AppMode]: ParamNormalizationAdapter<M>;
};

function getRawSteppedSplitRecessEnabled(obj: Record<string, unknown>) {
  if (typeof obj.enableSplitRecess === "boolean") {
    return obj.enableSplitRecess;
  }
  return obj.splitAssemblyMode === "locator-recess";
}

function getRawSteppedSplitAssemblyEnabled(obj: Record<string, unknown>) {
  return typeof obj.enableSplitAssembly === "boolean"
    ? obj.enableSplitAssembly
    : STEPPED_LAYOUT_DEFAULTS.enableSplitAssembly;
}

function getRawSteppedSplitGrooveType(obj: Record<string, unknown>) {
  return obj.splitGrooveType === "inset" ? "inset" : "profile";
}

function getRawSteppedSplitLocatorsEnabled(obj: Record<string, unknown>) {
  if (typeof obj.enableSplitLocators === "boolean") {
    return obj.enableSplitLocators;
  }
  return obj.splitAssemblyMode === "locator-recess";
}

function requireNumber<T extends object>(obj: T, key: keyof T & string, path: string = key) {
  if (!Number.isFinite(obj[key])) {
    throw new Error(`缺少或无效的字段: ${path}`);
  }
}

function clampField(
  obj: Record<string, unknown>,
  key: string,
  config: { min: number; max: number },
  recorder?: ImportNormalizationRecorder,
  path = key,
  label = key,
) {
  const value = obj[key] as number;
  const normalizedValue = Math.max(config.min, Math.min(config.max, value));
  obj[key] = normalizedValue;
  if (normalizedValue !== value) {
    recordValueAdjustment(recorder, {
      path,
      label,
      previousValue: value,
      normalizedValue,
      reason: `当前允许范围为 ${config.min}–${config.max}`,
    });
  }
}

function normalizeStackableBoxParams(
  obj: Record<string, unknown>,
  recorder?: ImportNormalizationRecorder,
): void {
  const rawBox = obj.stackableBox;
  if (rawBox === undefined) {
    obj.stackableBox = createDefaultStackableBoxParams();
    recordDefault(recorder, {
      path: "stackableBox",
      label: "堆叠盒体结构",
      normalizedValue: { enabled: false },
      reason: "旧文件未记录堆叠盒体参数，按普通托盘处理",
    });
    return;
  }

  if (!rawBox || typeof rawBox !== "object" || Array.isArray(rawBox)) {
    throw new Error("stackableBox: 堆叠盒体参数无效");
  }
  const raw = rawBox as Record<string, unknown>;
  if (typeof raw.enabled !== "boolean") {
    throw new Error("stackableBox.enabled: 堆叠盒体开关必须为布尔值");
  }
  const resolved = resolveStackableBoxParams(
    raw as unknown as StackableBoxParams,
  );

  const numericFields = [
    ["outerWidth", "盒体长度"],
    ["outerDepth", "盒体宽度"],
    ["outerHeight", "盒体高度"],
    ["minimumWallClearance", "最小内壁间距"],
    ["xyFitClearance", "XY 配合间隙"],
    ["lidThickness", "盖板厚度"],
  ] as const;

  for (const [key, label] of numericFields) {
    const previous = raw[key];
    const normalized = resolved[key];
    if (resolved.enabled && previous !== normalized) {
      const { min, max } = STACKABLE_BOX_LIMITS[key];
      throw new Error(`stackableBox.${key}: 启用盒体时，${label}必须是 ${min}–${max} mm 的数字`);
    }
    if (typeof previous === "number" && Number.isFinite(previous)) {
      if (previous !== normalized) {
        recordValueAdjustment(recorder, {
          path: `stackableBox.${key}`,
          label,
          previousValue: previous,
          normalizedValue: normalized,
          reason: `当前允许范围为 ${STACKABLE_BOX_LIMITS[key].min}–${STACKABLE_BOX_LIMITS[key].max}`,
        });
      }
    } else {
      recordDefault(recorder, {
        path: `stackableBox.${key}`,
        label,
        normalizedValue: normalized,
        reason: "盒体参数缺失该字段，已补默认值",
      });
    }
  }

  obj.stackableBox = resolved;
}

function normalizeReportedBaseHoleParams(
  obj: Record<string, unknown>,
  recorder?: ImportNormalizationRecorder,
) {
  const previousDiameter = obj.magnetPostHoleDiameter;
  const previousDepth = obj.magnetPostHoleDepth;
  const previousSmallBaseHoleSize = obj.smallBaseHoleSize;
  const normalized = readImportedBaseHoleParams(obj, recorder);

  for (const [key, previousValue, normalizedValue] of [
    ["magnetPostHoleDiameter", previousDiameter, normalized.magnetPostHoleDiameter],
    ["magnetPostHoleDepth", previousDepth, normalized.magnetPostHoleDepth],
  ] as const) {
    if (typeof previousValue !== "number" || !Number.isFinite(previousValue)) {
      recordDefault(recorder, {
        path: key,
        label: key === "magnetPostHoleDiameter" ? "磁铁桩孔直径" : "磁铁桩孔深度",
        normalizedValue,
        reason: "旧文件未记录磁铁桩孔尺寸",
      });
    } else if (previousValue !== normalizedValue) {
      const limits = key === "magnetPostHoleDiameter"
        ? MAGNET_POST_HOLE_LIMITS.diameter
        : MAGNET_POST_HOLE_LIMITS.depth;
      recordValueAdjustment(recorder, {
        path: key,
        label: limits.label,
        previousValue,
        normalizedValue,
        reason: `当前允许范围为 ${limits.min}–${limits.max}`,
      });
    }
  }

  if (previousSmallBaseHoleSize !== normalized.smallBaseHoleSize) {
    if (previousSmallBaseHoleSize === undefined) {
      recordDefault(recorder, {
        path: "smallBaseHoleSize",
        label: "25mm 小尺寸铁片",
        normalizedValue: normalized.smallBaseHoleSize,
        reason: "旧文件未记录小尺寸铁片规格",
      });
    } else {
      recordValueAdjustment(recorder, {
        path: "smallBaseHoleSize",
        label: "25mm 小尺寸铁片",
        previousValue: previousSmallBaseHoleSize,
        normalizedValue: normalized.smallBaseHoleSize,
        reason: "小尺寸铁片规格无效，已恢复为 20mm 小铁片",
      });
    }
  }

  Object.assign(obj, normalized);
  delete obj.enableBaseHole;
}

function runParamNormalizationPipeline<T extends NormalizableParams>(
  params: T,
  pipeline: ParamNormalizationPipeline<T>,
  recorder?: ImportNormalizationRecorder,
): T {
  pipeline.validateRequiredFields(params, recorder);
  pipeline.migrateLegacyShape(params, recorder);
  pipeline.normalizeSlotInstances(params, recorder);
  pipeline.clampAndFillDerivedFields(params, recorder);
  return params;
}

// 规格 ID 能补齐旧档缺失的尺寸，但不能覆盖文件已记录的实测值。
function checkImportedProfile<T extends object>(input: T | undefined, profile: T, path: string) {
  if (input === undefined) return;
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error(`${path}: 底盘规格无效`);
  for (const field in profile) {
    if (typeof profile[field] === "number" && input[field] !== undefined && input[field] !== profile[field]) {
      throw new Error(`${path}.${field}: 尺寸无效或与选定规格冲突`);
    }
  }
}

function normalizeBaseConverterParamsForMode(
  raw: BaseConverterParams,
  recorder?: ImportNormalizationRecorder,
): BaseConverterParams {
  if (typeof raw.sourceStandardId !== "string") {
    throw new Error("缺少或无效的字段: sourceStandardId");
  }
  if (typeof raw.targetStandardId !== "string") {
    throw new Error("缺少或无效的字段: targetStandardId");
  }
  requireNumber(raw, "floorThickness");
  requireNumber(raw, "recessDepth");
  const normalized = normalizeBaseConverterParams(raw);
  // 旧转换文件可能没有类型，明确指定的未知类型不能套用编辑器默认值。
  if (raw.generationKind !== undefined && raw.generationKind !== normalized.generationKind) {
    throw new Error("generationKind: 无法识别底盘生成类型");
  }
  if (normalized.generationKind === "plain" && raw.plainBaseShape !== undefined &&
      raw.plainBaseShape !== normalized.plainBaseShape) {
    throw new Error("plainBaseShape: 无法识别普通底盘形状");
  }
  if (normalized.generationKind === "conversion") {
    if (raw.conversionClearance !== undefined) requireNumber(raw, "conversionClearance");
    if (raw.sideBevelWidth !== undefined) requireNumber(raw, "sideBevelWidth");
    if (raw.sourceStandardId !== normalized.sourceStandardId) {
      throw new Error("原底盘规格 sourceStandardId 不在目录中，且缺少匹配的几何快照。请使用含原始尺寸的文件");
    }
    if (raw.targetStandardId !== normalized.targetStandardId) {
      throw new Error("目标底盘规格 targetStandardId 不在目录中，且缺少匹配的几何快照。请使用含原始尺寸的文件");
    }
  } else if (normalized.generationKind === "plain" && normalized.plainBaseShape === "square") {
    const id = raw.squareBaseStandardId ?? raw.squareBaseSnapshot?.standardId;
    if (normalized.squareBaseStandardId !== id) {
      throw new Error("无法还原方形底盘规格 squareBaseStandardId，请提供完整的方形底盘几何快照");
    }
    checkImportedProfile(raw.squareBaseSnapshot, normalized.squareBaseSnapshot, "squareBaseSnapshot");
  } else {
    const id = raw.roundBaseStandardId ?? raw.roundBaseSnapshot?.standardId;
    if (normalized.roundBaseStandardId !== id) {
      throw new Error("无法还原圆形底盘规格 roundBaseStandardId，请提供完整的圆形底盘几何快照");
    }
    checkImportedProfile(raw.roundBaseSnapshot, normalized.roundBaseSnapshot, "roundBaseSnapshot");
    if (normalized.generationKind === "push-fit") {
      if (!raw.pushFitHexHole) throw new Error("pushFitHexHole: 缺少简版插孔尺寸和位置");
      for (const field of ["acrossFlats", "offsetX", "offsetY"] as const) {
        requireNumber(raw.pushFitHexHole, field, `pushFitHexHole.${field}`);
      }
    }
  }
  // 旧文件可由规格 ID 补齐快照。核对最终会交给面板和预览的字段，保留可编辑的超范围数值。
  const { source, target } = normalized.geometrySnapshot;
  for (const field of ["nominalWidth", "nominalDepth", "fitWidth", "fitDepth", "cornerRadius"] as const) {
    requireNumber(source, field, `geometrySnapshot.source.${field}`);
  }
  for (const field of ["width", "depth", "profileExponent"] as const) {
    requireNumber(target, field, `geometrySnapshot.target.${field}`);
  }
  for (const side of ["source", "target"] as const) {
    const profile = normalized.geometrySnapshot[side];
    if (typeof profile.name !== "string") {
      throw new Error(`缺少或无效的字段: geometrySnapshot.${side}.name`);
    }
    if (profile.shape !== "circle" && profile.shape !== "rectangle" &&
        !(side === "target" && profile.shape === "ellipse")) {
      throw new Error(`geometrySnapshot.${side}.shape: 无法识别底盘轮廓`);
    }
  }
  const labels: Record<keyof BaseConverterParams, string> = {
    magnetPostHoles: "磁铁桩孔布局",
    magnetPostHolesEnabled: "启用磁铁桩孔",
    generationKind: "底盘生成类型",
    plainBaseShape: "普通底盘底面形状",
    roundBaseStandardId: "圆形底盘标准",
    roundBaseSnapshot: "圆形底盘几何快照",
    squareBaseStandardId: "方形底盘标准",
    squareBaseSnapshot: "方形底盘几何快照",
    pushFitHexHole: "简版六边形插孔",
    sourceStandardId: "原底盘标准",
    targetStandardId: "目标底盘标准",
    geometrySnapshot: "转换几何快照",
    conversionClearance: "单边装配间隙",
    floorThickness: "底部保留厚度",
    recessDepth: "凹槽深度",
    sideBevelWidth: "侧面斜面宽度",
  };
  const valuesEqual = (left: unknown, right: unknown) => {
    if (Object.is(left, right)) return true;
    if (
      left !== null
      && right !== null
      && typeof left === "object"
      && typeof right === "object"
    ) {
      return JSON.stringify(left) === JSON.stringify(right);
    }
    return false;
  };
  for (const key of [
    "generationKind",
    "plainBaseShape",
    "roundBaseStandardId",
    "roundBaseSnapshot",
    "squareBaseStandardId",
    "squareBaseSnapshot",
    "pushFitHexHole",
    "sourceStandardId",
    "targetStandardId",
    "geometrySnapshot",
    "conversionClearance",
    "floorThickness",
    "recessDepth",
    "sideBevelWidth",
  ] as const) {
    if (!valuesEqual(normalized[key], raw[key])) {
      const adjustment = {
        path: key,
        label: labels[key],
        previousValue: raw[key],
        normalizedValue: normalized[key],
        reason: key === "geometrySnapshot"
          ? "已从历史标准 ID 补齐可复现的转换几何快照"
          : "已补齐或修复当前转换底盘参数",
      };
      if (key === "geometrySnapshot") {
        recordMigration(recorder, adjustment);
      } else if (raw[key] === undefined) {
        recordDefault(recorder, {
          ...adjustment,
          reason: "已补齐当前底盘生成参数的默认值",
        });
      } else {
        recordValueAdjustment(recorder, adjustment);
      }
    }
  }
  return normalized;
}

export function normalizeParamsForMode<M extends AppMode>(
  mode: M,
  params: ParamsByMode[M],
  recorder?: ImportNormalizationRecorder,
): ParamsByMode[M] {
  if ((mode === "grid" || mode === "custom") && "manualSplit" in params &&
      params.manualSplit !== undefined) {
    validateManualSplitSettings(params.manualSplit);
  }
  const adapter: ParamNormalizationAdapter<M> = paramNormalizationCatalog[mode];
  return adapter.normalize(params, recorder);
}

/** 恢复共享孔位并补齐仍在使用的旧孔位。 */
export function normalizeMagnetHoleCandidate<M extends AppMode>(
  mode: M,
  source: ParamsByMode[M],
  recorder?: ImportNormalizationRecorder,
  migrateLegacyHoles = true,
): ParamsByMode[M] {
  const candidate = normalizeParamsForMode(mode, structuredClone(source), recorder);
  const retain = (
    owner: Pick<BaseHoleParams, "magnetPostHoles">, path: string, layout: MagnetHoleLayout, ids?: string[],
  ) => {
    // 网格已按归一化后的行列过滤，不能再用原件覆盖。
    if (ids) owner.magnetPostHoles = pruneMagnetHoleTargets(layout, ids);
    const before = Object.keys(layout.overridesByTargetId).length;
    const after = Object.keys(owner.magnetPostHoles!.overridesByTargetId).length;
    if (before !== after) recordMigration(recorder, {
      path: path + ".overridesByTargetId", label: "磁铁桩孔独立编排",
      previousValue: before, normalizedValue: after, count: before - after,
      reason: "已清理目标不存在的独立编排，新增槽位将继承默认样式",
    });
  };
  const attach = (
    raw: BaseHoleParams, normalized: BaseHoleParams, path: string, slots?: readonly { id: string }[],
  ) => {
    const layout = resolveImportedMagnetHoleLayout(raw.magnetPostHoles, path);
    if (layout) retain(normalized, path, layout, slots?.map(slot => slot.id));
    else if (migrateLegacyHoles && normalized.baseHoleStructure === "magnet-post-hole") {
      normalized.magnetPostHoles = migrateLegacyMagnetPostHoles(normalized);
    }
  };
  switch (mode) {
    case "base-converter": {
      const base = candidate as BaseConverterParams;
      if (base.magnetPostHoles) {
        retain(base, "magnetPostHoles", base.magnetPostHoles, Object.values(BASE_MAGNET_TARGETS));
      }
      break;
    }
    case "storage-stepped": {
      const raw = source as StorageSteppedParams;
      for (const tray of (candidate as StorageSteppedParams).trays) {
        attach(raw.trays[tray.stepIndex], tray, `trays[${tray.stepIndex}].magnetPostHoles`, tray.slots);
      }
      break;
    }
    case "custom": {
      const raw = source as CustomLayoutParams;
      const next = candidate as CustomLayoutParams;
      attach(raw, next, "magnetPostHoles", next.slots);
      const hollow = next.bottomHollowing;
      if (hollow?.magnetPostHoles) {
        retain(hollow, "bottomHollowing.magnetPostHoles", hollow.magnetPostHoles, next.slots.map(slot => slot.id));
      } else if (migrateLegacyHoles && raw.bottomHollowing && hollow) {
        const layout = migrateImportedHollowingMagnetHoles(raw.bottomHollowing, hollow);
        if (layout) hollow.magnetPostHoles = layout;
      }
      break;
    }
    case "grid":
      attach(source as TrayParams, candidate as TrayParams, "magnetPostHoles");
      break;
    case "stepped": {
      const next = candidate as SteppedLayoutParams;
      attach(source as SteppedLayoutParams, next, "magnetPostHoles", next.slots);
      break;
    }
  }
  return candidate;
}

const gridParamNormalizationPipeline: ParamNormalizationPipeline<TrayParams> = {
  validateRequiredFields: validateGridRequiredFields,
  migrateLegacyShape: migrateGridLegacyShape,
  normalizeSlotInstances: normalizeGridSlotInstances,
  clampAndFillDerivedFields: clampAndFillGridDerivedFields,
};

const customParamNormalizationPipeline: ParamNormalizationPipeline<CustomLayoutParams> =
  {
    validateRequiredFields: validateCustomRequiredFields,
    migrateLegacyShape: migrateCustomLegacyShape,
    normalizeSlotInstances: normalizeCustomSlotInstances,
    clampAndFillDerivedFields: clampAndFillCustomDerivedFields,
  };

const steppedParamNormalizationPipeline: ParamNormalizationPipeline<SteppedLayoutParams> =
  {
    validateRequiredFields: validateSteppedRequiredFields,
    migrateLegacyShape: migrateSteppedLegacyShape,
    normalizeSlotInstances: normalizeSteppedSlotInstances,
    clampAndFillDerivedFields: clampAndFillSteppedDerivedFields,
  };

const paramNormalizationCatalog: ParamNormalizationCatalog = {
  grid: {
    normalize: (params, recorder) => runParamNormalizationPipeline(
      params,
      gridParamNormalizationPipeline,
      recorder,
    ),
  },
  custom: {
    normalize: (params, recorder) => runParamNormalizationPipeline(
      params,
      customParamNormalizationPipeline,
      recorder,
    ),
  },
  "base-converter": {
    normalize: normalizeBaseConverterParamsForMode,
  },
  stepped: {
    normalize: (params, recorder) => runParamNormalizationPipeline(
      params,
      steppedParamNormalizationPipeline,
      recorder,
    ),
  },
  "storage-stepped": {
    normalize: (params, recorder) =>
      normalizeStorageSteppedParams(
        params as StorageSteppedParams,
        recorder,
      ),
  },
};

function validateIndependentSpacing(obj: Record<string, unknown>, flag: string, ...fields: string[]) {
  if (obj[flag] !== undefined && typeof obj[flag] !== "boolean") {
    throw new Error(`${flag}: 独立间距开关必须为布尔值`);
  }
  for (const key of fields) {
    if (obj[flag] === true) requireNumber(obj, key);
    if (obj[flag] === undefined && obj[key] !== undefined && obj[key] !== obj.spacing) {
      throw new Error(`${flag}: ${key} 与统一间距不同，无法确定原间距`);
    }
  }
}

function validateGridRequiredFields(params: TrayParams) {
  const obj = params as unknown as Record<string, unknown>;
  for (const field of [
    "rows",
    "columns",
    "holeDiameter",
    "spacing",
    "baseThickness",
    "holeDepth",
    "cornerRadius",
  ]) {
    requireNumber(obj, field);
  }

  validateIndependentSpacing(obj, "spacingIndependent", "spacingX", "spacingY");
  validateIndependentSpacing(obj, "boundarySpacingIndependent", "boundarySpacing");
  if (obj.zeroSpacingTolerance !== undefined) requireNumber(obj, "zeroSpacingTolerance");
  if (obj.sideBevelWidth !== undefined) requireNumber(obj, "sideBevelWidth");
  if (obj.halfCircleSlots !== undefined && typeof obj.halfCircleSlots !== "boolean") {
    throw new Error("halfCircleSlots: 半圆槽开关必须为布尔值");
  }
  const holeDiameter = obj.holeDiameter as number;
  if (holeDiameter <= 0 || holeDiameter > 200) {
    throw new Error("holeDiameter: 超出合理范围 (0, 200]");
  }
}

function normalizeGridSlotInstances(
  params: TrayParams,
  recorder?: ImportNormalizationRecorder,
) {
  const obj = params as unknown as Record<string, unknown>;
  const previousSlotDefinitionId = obj.slotDefinitionId;
  const previousSlotDiameter = obj.slotDiameter;
  const previousHalfCircleSlots = obj.halfCircleSlots;
  const previousBaseThickness = obj.baseThickness;
  normalizeReportedBaseHoleParams(obj, recorder);
  const normalized = normalizeGridParams(params);
  for (const key of ["rows", "columns"] as const) {
    if (params[key] === normalized[key]) continue;
    const { label, min, max } = PARAM_CONFIG[key];
    recordValueAdjustment(recorder, {
      path: key, label, previousValue: params[key], normalizedValue: normalized[key],
      reason: Number.isInteger(params[key])
        ? `当前允许范围为 ${min}–${max}`
        : `按原切槽数量向上取整并限制在 ${min}–${max}，请复核外形尺寸和槽位`,
    });
  }
  Object.assign(params, normalized);
  if (
    previousHalfCircleSlots === true &&
    normalized.halfCircleSlots === false &&
    normalized.stackableBox?.enabled
  ) {
    recordBehaviorChange(recorder, {
      path: "halfCircleSlots",
      label: "半圆槽",
      previousValue: true,
      normalizedValue: false,
      reason: "堆叠盒体结构不支持半圆槽，已切换为完整槽",
    });
  }
  if (normalized.baseThickness !== previousBaseThickness) {
    recordBehaviorChange(recorder, {
      path: "baseThickness",
      label: "底板厚度",
      previousValue: previousBaseThickness,
      normalizedValue: normalized.baseThickness,
      reason: "已自动提高以容纳底板孔位并保留最小底壁",
    });
  }
  if (previousSlotDefinitionId !== normalized.slotDefinitionId) {
    recordMigration(recorder, {
      path: "slotDefinitionId",
      label: "Slot Definition 标识",
      previousValue: previousSlotDefinitionId,
      normalizedValue: normalized.slotDefinitionId,
      reason: "按当前 Slot Definition 补全网格凹槽身份",
      technical: true,
    });
  }
  if (previousSlotDiameter !== normalized.slotDiameter) {
    recordDefault(recorder, {
      path: "slotDiameter",
      label: "最终凹槽尺寸",
      normalizedValue: normalized.slotDiameter,
      reason: "旧网格文件未保存 Slot Geometry Snapshot",
      technical: true,
    });
  }
}

function clampAndFillGridDerivedFields(
  params: TrayParams,
  recorder?: ImportNormalizationRecorder,
) {
  const obj = params as unknown as Record<string, unknown>;
  clampField(obj, "spacing", PARAM_CONFIG.spacing, recorder, "spacing", "凹槽间距");
  clampField(obj, "baseThickness", PARAM_CONFIG.baseThickness, recorder, "baseThickness", "底板厚度");
  clampField(obj, "holeDepth", PARAM_CONFIG.holeDepth, recorder, "holeDepth", "凹槽深度");
  clampField(obj, "cornerRadius", PARAM_CONFIG.cornerRadius, recorder, "cornerRadius", "圆角半径");
  clampField(obj, "sideBevelWidth", PARAM_CONFIG.sideBevelWidth, recorder, "sideBevelWidth", "侧面斜角宽度");

  clampField(obj, "spacingX", PARAM_CONFIG.spacingX, recorder, "spacingX", "横向间距");
  clampField(obj, "spacingY", PARAM_CONFIG.spacingY, recorder, "spacingY", "纵向间距");
  clampField(
    obj,
    "zeroSpacingTolerance",
    PARAM_CONFIG.zeroSpacingTolerance,
    recorder,
    "zeroSpacingTolerance",
    "零间距整体容差",
  );
  if (!obj.spacingIndependent) {
    const previousX = obj.spacingX;
    const previousY = obj.spacingY;
    obj.spacingX = obj.spacing;
    obj.spacingY = obj.spacing;
    if (previousX !== obj.spacingX || previousY !== obj.spacingY) {
      recordBehaviorChange(recorder, {
        path: "spacingX,spacingY",
        label: "横纵间距联动",
        previousValue: `${String(previousX)}, ${String(previousY)}`,
        normalizedValue: obj.spacing,
        reason: "横纵间距未启用独立设置",
      });
    }
  }

  clampField(obj, "boundarySpacing", PARAM_CONFIG.boundarySpacing, recorder, "boundarySpacing", "边界间距");
  if (!obj.boundarySpacingIndependent) {
    const previous = obj.boundarySpacing;
    obj.boundarySpacing = obj.spacing;
    if (previous !== obj.boundarySpacing) {
      recordBehaviorChange(recorder, {
        path: "boundarySpacing",
        label: "边界间距联动",
        previousValue: previous,
        normalizedValue: obj.boundarySpacing,
        reason: "边界间距未启用独立设置",
      });
    }
  }

  if (obj.rows !== 1 && obj.columns !== 1) {
    obj.halfCircleSlots = false;
  }
  if (obj.basePlateOnly) {
    obj.halfCircleSlots = false;
  }

  normalizeStackableBoxParams(obj, recorder);
  const gridBox = resolveStackableBoxParams(
    obj.stackableBox as StackableBoxParams | undefined,
  );
  if (gridBox.enabled && obj.halfCircleSlots === true) {
    obj.halfCircleSlots = false;
    recordBehaviorChange(recorder, {
      path: "halfCircleSlots",
      label: "半圆槽",
      previousValue: true,
      normalizedValue: false,
      reason: "堆叠盒体结构不支持半圆槽，已切换为完整槽",
    });
  }

  Object.assign(params, normalizeGridParams(params));
}

function validateCustomRequiredFields(params: CustomLayoutParams) {
  const obj = params as unknown as Record<string, unknown>;
  validateIndependentSpacing(obj, "boundarySpacingIndependent", "boundarySpacing");
  if (obj.sideBevelWidth !== undefined) requireNumber(obj, "sideBevelWidth");
  for (const field of [
    "trayWidth",
    "trayDepth",
    "spacing",
    "baseThickness",
    "holeDepth",
    "cornerRadius",
  ]) {
    requireNumber(obj, field);
  }

  if (!Array.isArray(obj.slots)) {
    throw new Error("缺少或无效的字段: slots");
  }

  const slots = obj.slots as Record<string, unknown>[];
  for (let index = 0; index < slots.length; index += 1) {
    const slot = slots[index];
    if (!slot || typeof slot !== "object") {
      throw new Error(`slots[${index}]: 无效的凹槽数据`);
    }

    for (const key of ["x", "y", "width", "height", "rotation"] as const) {
      if (
        typeof slot[key] !== "number" ||
        !Number.isFinite(slot[key] as number)
      ) {
        throw new Error(`slots[${index}].${key}: 缺少或无效（需要有限数字）`);
      }
    }

    if (slot.shape !== "circle" && slot.shape !== "ellipse") {
      throw new Error(`slots[${index}].shape: 必须是 "circle" 或 "ellipse"`);
    }

    const width = slot.width as number;
    const height = slot.height as number;
    if (width <= 0 || width > 200) {
      throw new Error(`slots[${index}].width: 超出合理范围 (0, 200]`);
    }
    if (height <= 0 || height > 200) {
      throw new Error(`slots[${index}].height: 超出合理范围 (0, 200]`);
    }
  }
}

function normalizeCustomSlotInstances(
  params: CustomLayoutParams,
  recorder?: ImportNormalizationRecorder,
) {
  const obj = params as unknown as Record<string, unknown>;
  const slots = obj.slots as Record<string, unknown>[];
  let normalizedSnapshotCount = 0;
  for (const [index, slot] of slots.entries()) {
    const before = JSON.stringify(slot);
    Object.assign(
      slot,
      normalizeFreeSlotInstanceSnapshot(slot as unknown as FreeSlot, `slots[${index}]`),
    );
    if (slot.shape === "ellipse") {
      delete slot.slotWidth;
      delete slot.slotHeight;
    } else {
      delete slot.outerOffset;
      delete slot.profileExponent;
    }
    if (JSON.stringify(slot) !== before) {
      normalizedSnapshotCount += 1;
    }
  }
  if (normalizedSnapshotCount > 0) {
    recordMigration(recorder, {
      path: "slots[]",
      label: "Slot Geometry Snapshot",
      previousValue: "旧 Slot Instance 几何",
      normalizedValue: `已规范化 ${normalizedSnapshotCount} 个 Slot Instance`,
      reason: "保证导入后的模型几何可复现",
      technical: true,
      count: normalizedSnapshotCount,
    });
  }
}

function clampAndFillCustomDerivedFields(
  params: CustomLayoutParams,
  recorder?: ImportNormalizationRecorder,
) {
  const obj = params as unknown as Record<string, unknown>;
  const slots = obj.slots as Record<string, unknown>[];
  clampField(obj, "trayWidth", CUSTOM_LIMITS.trayWidth, recorder, "trayWidth", "托盘宽度");
  clampField(obj, "trayDepth", CUSTOM_LIMITS.trayDepth, recorder, "trayDepth", "托盘深度");
  clampField(obj, "spacing", CUSTOM_LIMITS.spacing, recorder, "spacing", "凹槽间距");
  clampField(obj, "boundarySpacing", CUSTOM_LIMITS.boundarySpacing, recorder, "boundarySpacing", "边界间距");
  clampField(obj, "baseThickness", CUSTOM_LIMITS.baseThickness, recorder, "baseThickness", "底板厚度");
  clampField(obj, "holeDepth", CUSTOM_LIMITS.holeDepth, recorder, "holeDepth", "凹槽深度");
  clampField(obj, "cornerRadius", obj.footprintStyle === "polygonal"
    ? CUSTOM_LIMITS.polygonalCornerRadius : CUSTOM_LIMITS.cornerRadius, recorder, "cornerRadius", "圆角半径");
  if (obj.polygonCornerStyle !== "manual" && obj.polygonCornerStyle !== "tangent") {
    obj.polygonCornerStyle = "manual";
    recordDefault(recorder, {
      path: "polygonCornerStyle", label: "直边转角方式", normalizedValue: "manual",
      reason: "未记录有效转角方式，保留手调圆角行为",
    });
  }
  clampField(obj, "sideBevelWidth", CUSTOM_LIMITS.sideBevelWidth, recorder, "sideBevelWidth", "侧面斜角宽度");

  if (typeof obj.smoothingRadius !== "number" || !Number.isFinite(obj.smoothingRadius)) {
    obj.smoothingRadius = CUSTOM_LAYOUT_DEFAULTS.smoothingRadius;
    recordDefault(recorder, {
      path: "smoothingRadius",
      label: "平滑半径",
      normalizedValue: obj.smoothingRadius,
      reason: "旧自定义文件未记录贴合轮廓平滑半径",
    });
  }
  clampField(obj, "smoothingRadius", CUSTOM_LIMITS.smoothingRadius, recorder, "smoothingRadius", "平滑半径");
  if (typeof obj.disconnectDistance !== "number" || !Number.isFinite(obj.disconnectDistance)) {
    obj.disconnectDistance = CUSTOM_LAYOUT_DEFAULTS.disconnectDistance;
    recordDefault(recorder, {
      path: "disconnectDistance",
      label: "槽群断连距离",
      normalizedValue: obj.disconnectDistance,
      reason: "旧自定义文件未记录贴合轮廓断连距离",
    });
  }
  clampField(obj, "disconnectDistance", CUSTOM_LIMITS.disconnectDistance, recorder, "disconnectDistance", "槽群断连距离");

  // 补全 Baseplate Footprint Style；缺失时默认 rectangular 以兼容旧自定义文件（CONTEXT:591）
  const previousFootprintStyle = obj.footprintStyle;
  if (previousFootprintStyle !== "rectangular" && previousFootprintStyle !== "contoured" && previousFootprintStyle !== "polygonal") {
    obj.footprintStyle = "rectangular";
    recordDefault(recorder, {
      path: "footprintStyle",
      label: "底座轮廓样式",
      normalizedValue: "rectangular",
      reason: "旧自定义文件未记录底座轮廓样式，默认矩形包络",
    });
  }

  normalizeStackableBoxParams(obj, recorder);
  const customBox = resolveStackableBoxParams(
    obj.stackableBox as StackableBoxParams | undefined,
  );
  if (customBox.enabled && (obj.footprintStyle === "contoured" || obj.footprintStyle === "polygonal")) {
    customBox.enabled = false;
    obj.stackableBox = customBox;
    recordBehaviorChange(recorder, {
      path: "stackableBox.enabled",
      label: "堆叠盒体结构",
      previousValue: true,
      normalizedValue: false,
      reason: obj.footprintStyle === "polygonal"
        ? "直边包络自定义托盘不支持堆叠盒体，已关闭"
        : "贴合轮廓自定义托盘不支持堆叠盒体，已关闭",
    });
  }

  const previousSizingMode = obj.traySizingMode;
  obj.traySizingMode = obj.traySizingMode === "fixed" ? "fixed" : "auto";
  if (previousSizingMode !== obj.traySizingMode) {
    recordDefault(recorder, {
      path: "traySizingMode",
      label: "托盘尺寸模式",
      normalizedValue: obj.traySizingMode,
      reason: "旧自定义文件默认使用自动尺寸",
    });
  }

  if (!obj.boundarySpacingIndependent) {
    const previous = obj.boundarySpacing;
    obj.boundarySpacing = obj.spacing;
    if (previous !== obj.boundarySpacing) {
      recordBehaviorChange(recorder, {
        path: "boundarySpacing",
        label: "边界间距联动",
        previousValue: previous,
        normalizedValue: obj.boundarySpacing,
        reason: "边界间距未启用独立设置",
      });
    }
  }
  normalizeReportedBaseHoleParams(obj, recorder);
  normalizeBottomHollowingParams(obj, recorder);
  obj.baseHoleSize = resolveLargestMagneticBaseHolePreset(
    slots.map((slot) => ({
      shape: slot.shape === "ellipse" ? "ellipse" as const : "circle" as const,
      width: slot.width as number,
      height: slot.height as number,
    })),
    params.smallBaseHoleSize,
  );
  const previousBaseThickness = obj.baseThickness;
  // 镂空模式接管有效底部结构：不沿用旧底孔的自动抬高；底板过薄由结构校验阻止生成。
  if (!getBottomHollowingConfig(params).enabled) {
    Object.assign(params, applyFlatTrayBaseHoleSupportingThickness(params));
  }
  if (params.baseThickness !== previousBaseThickness) {
    recordBehaviorChange(recorder, {
      path: "baseThickness",
      label: "底板厚度",
      previousValue: previousBaseThickness,
      normalizedValue: params.baseThickness,
      reason: "已自动提高以容纳底板孔位并保留最小底壁",
    });
  }
}

function normalizeBottomHollowingParams(
  obj: Record<string, unknown>,
  recorder?: ImportNormalizationRecorder,
): void {
  const raw = obj.bottomHollowing;
  const materializedSlots = Array.isArray(obj.slots)
    ? obj.slots.filter((slot): slot is Record<string, unknown> =>
        Boolean(slot) && typeof slot === "object")
    : [];
  const slotIds = materializedSlots
    .map((slot) => slot["id"])
    .filter((id): id is string => typeof id === "string" && id.length > 0);

  if (raw === undefined || raw === null) {
    obj.bottomHollowing = createDefaultBottomHollowingParams();
    recordDefault(recorder, {
      path: "bottomHollowing",
      label: "底部镂空",
      normalizedValue: { enabled: false },
      reason: "旧自定义文件未记录底部镂空配置，按关闭处理",
    });
    return;
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("bottomHollowing: 必须是对象");
  }
  const source = raw as Record<string, unknown>;
  const defaults = createDefaultBottomHollowingParams();
  const layout = resolveImportedMagnetHoleLayout(source.magnetPostHoles, "bottomHollowing.magnetPostHoles");
  const next: CustomBottomHollowingParams = {
    ...(layout && { magnetPostHoles: layout }),
    enabled: source["enabled"] === true,
    rimWidth: normalizeHollowingLength(source["rimWidth"], "rimWidth", "承托圈宽度", CUSTOM_BOTTOM_HOLLOWING_LIMITS.rimWidth, defaults.rimWidth, recorder),
    ribWidth: normalizeHollowingLength(source["ribWidth"], "ribWidth", "连接筋宽度", CUSTOM_BOTTOM_HOLLOWING_LIMITS.ribWidth, defaults.ribWidth, recorder),
    magnetWallThickness: normalizeHollowingLength(source["magnetWallThickness"], "magnetWallThickness", "磁铁座侧壁厚度", CUSTOM_BOTTOM_HOLLOWING_LIMITS.magnetWallThickness, defaults.magnetWallThickness, recorder),
    magnetDiameter: normalizeHollowingLength(source["magnetDiameter"], "magnetDiameter", "磁铁孔径", CUSTOM_BOTTOM_HOLLOWING_LIMITS.magnetDiameter, defaults.magnetDiameter, recorder),
    magnetDepth: normalizeHollowingLength(source["magnetDepth"], "magnetDepth", "磁铁孔深", CUSTOM_BOTTOM_HOLLOWING_LIMITS.magnetDepth, defaults.magnetDepth, recorder),
    magnetsBySlotId: normalizeMagnetPlacements(
      source["magnetsBySlotId"],
      slotIds,
      recorder,
    ),
  };

  if (next.enabled && !layout) {
    const missing = slotIds.filter(id => !Object.hasOwn(next.magnetsBySlotId, id));
    if (missing.length > 0) {
      const used = new Set(Object.values(next.magnetsBySlotId).flatMap(holes => holes.map(h => h.id)));
      for (const slotId of missing) {
        const id = availableMagnetId(used, slotId, 0);
        used.add(id);
        next.magnetsBySlotId[slotId] = [{ id, offsetX: 0, offsetY: 0 }];
      }
      recordMigration(recorder, {
        path: "bottomHollowing.magnetsBySlotId",
        label: "磁铁槽编排",
        previousValue: undefined,
        normalizedValue: `已为 ${missing.length} 个槽位初始化居中磁铁槽`,
        reason: "开启底部镂空但槽位缺少磁铁编排，按居中初始化",
        count: missing.length,
      });
    }
  }
  obj.bottomHollowing = next;
}

function normalizeHollowingLength(
  value: unknown,
  path: string,
  label: string,
  limits: { min: number; max: number },
  fallback: number,
  recorder?: ImportNormalizationRecorder,
): number {
  if (value === undefined || value === null) {
    recordDefault(recorder, {
      path: `bottomHollowing.${path}`,
      label,
      normalizedValue: fallback,
      reason: "旧自定义文件未记录该底部镂空尺寸",
    });
    return fallback;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`bottomHollowing.${path}: 缺少或无效（需要有限数字）`);
  }
  if (value <= 0) {
    throw new Error(`bottomHollowing.${path}: 必须为有限正数`);
  }
  const normalized = Math.max(limits.min, Math.min(limits.max, value));
  if (normalized !== value) {
    recordValueAdjustment(recorder, {
      path: `bottomHollowing.${path}`,
      label,
      previousValue: value,
      normalizedValue: normalized,
      reason: `当前允许范围为 ${limits.min}–${limits.max}`,
    });
  }
  return normalized;
}

function availableMagnetId(used: ReadonlySet<string>, slotId: string, suffix: number) {
  while (used.has(`${slotId}:magnet-${suffix}`)) suffix += 1;
  return `${slotId}:magnet-${suffix}`;
}

function normalizeMagnetPlacements(
  value: unknown,
  slotIds: readonly string[],
  recorder?: ImportNormalizationRecorder,
): Record<string, CustomMagnetPlacement[]> {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new Error("bottomHollowing.magnetsBySlotId: 必须是对象");
  }
  const knownSlotIds = new Set(slotIds);
  const usedMagnetIds = new Set<string>();
  const result: Record<string, CustomMagnetPlacement[]> = Object.create(null);
  let orphanCount = 0;
  let repairedIdCount = 0;
  for (const [slotId, placements] of Object.entries(value)) {
    if (!Array.isArray(placements)) {
      throw new Error(`bottomHollowing.magnetsBySlotId.${slotId}: 必须是数组`);
    }
    if (!knownSlotIds.has(slotId)) {
      orphanCount += 1;
      continue;
    }
    result[slotId] = placements.map((placement, index) => {
      if (!placement || typeof placement !== "object" || Array.isArray(placement)) {
        throw new Error(`bottomHollowing.magnetsBySlotId.${slotId}[${index}]: 无效的磁铁槽数据`);
      }
      const entry = placement as Record<string, unknown>;
      for (const key of ["offsetX", "offsetY"] as const) {
        if (typeof entry[key] !== "number" || !Number.isFinite(entry[key])) {
          throw new Error(
            `bottomHollowing.magnetsBySlotId.${slotId}[${index}].${key}: 缺少或无效（需要有限数字）`,
          );
        }
      }
      const rawId = typeof entry["id"] === "string" && entry["id"].length > 0
        ? entry["id"]
        : undefined;
      // 缺失或重复 ID 做确定性修复：同一候选重复归一化不再换 ID。
      let id = rawId && !usedMagnetIds.has(rawId) ? rawId : undefined;
      if (!id) {
        id = availableMagnetId(usedMagnetIds, slotId, index);
        repairedIdCount += 1;
      }
      usedMagnetIds.add(id);
      return {
        id,
        offsetX: entry["offsetX"] as number,
        offsetY: entry["offsetY"] as number,
      };
    });
  }
  if (orphanCount > 0) {
    recordMigration(recorder, {
      path: "bottomHollowing.magnetsBySlotId",
      label: "磁铁槽编排",
      previousValue: orphanCount,
      normalizedValue: "已清理孤立槽位映射",
      reason: "引用的槽位已不存在",
      count: orphanCount,
    });
  }
  if (repairedIdCount > 0) {
    recordMigration(recorder, {
      path: "bottomHollowing.magnetsBySlotId",
      label: "磁铁槽标识",
      previousValue: repairedIdCount,
      normalizedValue: "已修复缺失或重复的磁铁 ID",
      reason: "磁铁 ID 在托盘内必须唯一",
      technical: true,
      count: repairedIdCount,
    });
  }
  return result;
}

function validateSteppedRequiredFields(params: SteppedLayoutParams) {
  const obj = params as unknown as Record<string, unknown>;
  validateIndependentSpacing(obj, "boundarySpacingIndependent", "boundarySpacing");
  for (const field of ["trayWidth", "trayDepth", "spacing", "holeDepth"]) {
    requireNumber(obj, field);
  }
  if (!Array.isArray(obj.slots)) {
    throw new Error("缺少或无效的字段: slots");
  }
}

function normalizeSteppedSlotInstances(
  params: SteppedLayoutParams,
  recorder?: ImportNormalizationRecorder,
) {
  const obj = params as unknown as Record<string, unknown>;
  const slots = obj.slots as Record<string, unknown>[];
  const groupIds = new Set(params.groups.map(group => group.id));
  let normalizedSnapshotCount = 0;
  for (let index = 0; index < slots.length; index += 1) {
    const slot = slots[index];
    const before = JSON.stringify(slot);
    if (!slot || typeof slot !== "object") {
      throw new Error(`slots[${index}]: 无效的凹槽数据`);
    }

    for (const key of ["x", "y", "width", "height", "rotation"] as const) {
      if (
        typeof slot[key] !== "number" ||
        !Number.isFinite(slot[key] as number)
      ) {
        throw new Error(`slots[${index}].${key}: 缺少或无效（需要有限数字）`);
      }
    }

    if (slot.shape === undefined && slot.width === slot.height &&
        slot.outerOffset === undefined && slot.profileExponent === undefined) {
      slot.shape = "circle";
    }
    if (slot.shape !== "circle" && slot.shape !== "ellipse") {
      throw new Error(`slots[${index}].shape: 无法确定阶梯凹槽形状`);
    }
    if (slot.shape === "circle") {
      slot.height = slot.width;
    }
    const width = slot.width as number;
    const height = slot.height as number;
    if (width <= 0 || width > 200) {
      throw new Error(`slots[${index}].width: 超出合理范围 (0, 200]`);
    }
    if (height <= 0 || height > 200) {
      throw new Error(`slots[${index}].height: 超出合理范围 (0, 200]`);
    }
    Object.assign(
      slot,
      normalizeFreeSlotInstanceSnapshot(slot as unknown as FreeSlot, `slots[${index}]`),
    );
    if (slot.shape === "circle") {
      delete slot.outerOffset;
      delete slot.profileExponent;
    }
    if (typeof slot.groupId !== "string" || !groupIds.has(slot.groupId)) {
      const matches = params.groups.filter(group => slot.bottomHeight === undefined
        ? !slot.groupId
        : group.bottomHeight === slot.bottomHeight);
      if (matches.length !== 1) {
        throw new Error(`slots[${index}].groupId: 无法唯一确定所属阶梯分组，请确认分组标识和高度`);
      }
      recordMigration(recorder, {
        path: `slots[${index}].groupId`, label: `第 ${index + 1} 个槽的阶梯分组`,
        previousValue: slot.groupId, normalizedValue: matches[0].id,
        reason: "已按唯一匹配的阶梯分组恢复槽位归属",
      });
      slot.groupId = matches[0].id;
    }
    delete slot.bottomHeight;
    if (JSON.stringify(slot) !== before) {
      normalizedSnapshotCount += 1;
    }
  }
  normalizeSlotIds(params.slots, params, recorder);
  if (normalizedSnapshotCount > 0) {
    recordMigration(recorder, {
      path: "slots[]",
      label: "阶梯 Slot Geometry Snapshot",
      previousValue: "旧 Slot Instance 几何",
      normalizedValue: `已规范化 ${normalizedSnapshotCount} 个 Slot Instance`,
      reason: "保证导入后的模型几何和分组关系可复现",
      technical: true,
      count: normalizedSnapshotCount,
    });
  }
}

function clampAndFillSteppedDerivedFields(
  params: SteppedLayoutParams,
  recorder?: ImportNormalizationRecorder,
) {
  const obj = params as unknown as Record<string, unknown>;
  const groups = obj.groups as Record<string, unknown>[];
  const rawSmoothingRadius = getRawSteppedSmoothingRadius(obj);
  const rawDisconnectDistance = getRawSteppedDisconnectDistance(obj);
  const rawSplitAssemblyEnabled = getRawSteppedSplitAssemblyEnabled(obj);
  const rawSplitRecessEnabled = getRawSteppedSplitRecessEnabled(obj);
  const rawSplitGrooveType = getRawSteppedSplitGrooveType(obj);
  const rawSplitLocatorsEnabled = getRawSteppedSplitLocatorsEnabled(obj);

  for (let index = 0; index < groups.length; index += 1) {
    const group = groups[index];
    clampField(
      group as Record<string, unknown>,
      "bottomHeight",
      STEPPED_LIMITS.bottomHeight,
      recorder,
      `groups[${index}].bottomHeight`,
      `第 ${index + 1} 个分组高度`,
    );
    clampField(
      group as Record<string, unknown>,
      "groupSmoothingRadius",
      STEPPED_LIMITS.smoothingRadius,
      recorder,
      `groups[${index}].groupSmoothingRadius`,
      `第 ${index + 1} 个分组平滑半径`,
    );
    clampField(
      group as Record<string, unknown>,
      "groupDisconnectDistance",
      STEPPED_LIMITS.disconnectDistance,
      recorder,
      `groups[${index}].groupDisconnectDistance`,
      `第 ${index + 1} 个分组断开距离`,
    );
  }

  clampField(obj, "trayWidth", STEPPED_LIMITS.trayWidth, recorder, "trayWidth", "托盘宽度");
  clampField(obj, "trayDepth", STEPPED_LIMITS.trayDepth, recorder, "trayDepth", "托盘深度");
  clampField(obj, "spacing", STEPPED_LIMITS.spacing, recorder, "spacing", "凹槽间距");
  clampField(obj, "holeDepth", STEPPED_LIMITS.holeDepth, recorder, "holeDepth", "凹槽深度");

  // 补全 Baseplate Footprint Style；缺失时默认 contoured 以兼容旧阶梯文件（CONTEXT:592）
  const previousFootprintStyle = obj.footprintStyle;
  if (previousFootprintStyle !== "rectangular" && previousFootprintStyle !== "contoured") {
    obj.footprintStyle = "contoured";
    recordDefault(recorder, {
      path: "footprintStyle",
      label: "底座轮廓样式",
      normalizedValue: "contoured",
      reason: "旧阶梯文件未记录底座轮廓样式，默认贴合轮廓",
    });
  }

  // 补全 boundarySpacing / boundarySpacingIndependent（CONTEXT:611-613）
  if (typeof obj.boundarySpacingIndependent !== "boolean") {
    obj.boundarySpacingIndependent = false;
    recordDefault(recorder, {
      path: "boundarySpacingIndependent",
      label: "边界间距独立设置",
      normalizedValue: false,
      reason: "旧阶梯文件默认让边界间距跟随凹槽间距",
    });
  }
  if (typeof obj.boundarySpacing !== "number" || !Number.isFinite(obj.boundarySpacing as number)) {
    obj.boundarySpacing = obj.spacing;
    recordDefault(recorder, {
      path: "boundarySpacing",
      label: "边界间距",
      normalizedValue: obj.boundarySpacing,
      reason: "旧阶梯文件未记录边界间距，沿用凹槽间距",
    });
  } else {
    clampField(obj, "boundarySpacing", STEPPED_LIMITS.boundarySpacing, recorder, "boundarySpacing", "边界间距");
  }
  if (!obj.boundarySpacingIndependent) {
    const previous = obj.boundarySpacing;
    obj.boundarySpacing = obj.spacing;
    if (previous !== obj.boundarySpacing) {
      recordBehaviorChange(recorder, {
        path: "boundarySpacing",
        label: "边界间距联动",
        previousValue: previous,
        normalizedValue: obj.boundarySpacing,
        reason: "边界间距未启用独立设置",
      });
    }
  }

  // 矩形阶梯专属字段：traySizingMode、cornerRadius（contoured 时休眠但保留）
  const previousSizingMode = obj.traySizingMode;
  obj.traySizingMode = obj.traySizingMode === "fixed" ? "fixed" : "auto";
  if (previousSizingMode !== obj.traySizingMode) {
    recordDefault(recorder, {
      path: "traySizingMode",
      label: "托盘尺寸模式",
      normalizedValue: obj.traySizingMode,
      reason: "旧阶梯文件默认使用自动尺寸",
    });
  }
  if (typeof obj.cornerRadius !== "number" || !Number.isFinite(obj.cornerRadius as number)) {
    obj.cornerRadius = STEPPED_LAYOUT_DEFAULTS.cornerRadius;
    recordDefault(recorder, {
      path: "cornerRadius",
      label: "底板圆角",
      normalizedValue: obj.cornerRadius,
      reason: "旧阶梯文件未记录最低层外圆角",
    });
  } else {
    clampField(obj, "cornerRadius", STEPPED_LIMITS.cornerRadius, recorder, "cornerRadius", "底板圆角");
  }

  normalizeReportedBaseHoleParams(obj, recorder);
  if (obj.splitGrooveDepth !== STEPPED_LAYOUT_DEFAULTS.splitGrooveDepth) {
    recordValueAdjustment(recorder, {
      path: "splitGrooveDepth",
      label: "分件装配槽深度",
      previousValue: obj.splitGrooveDepth,
      normalizedValue: STEPPED_LAYOUT_DEFAULTS.splitGrooveDepth,
      reason: "当前阶梯构造使用固定装配槽深度",
    });
  }
  obj.splitGrooveDepth = STEPPED_LAYOUT_DEFAULTS.splitGrooveDepth;
  obj.enableSplitAssembly = rawSplitAssemblyEnabled;
  obj.enableSplitRecess = rawSplitRecessEnabled;
  obj.splitGrooveType = rawSplitGrooveType;
  obj.enableSplitLocators = rawSplitLocatorsEnabled;
  if ("splitAssemblyMode" in obj) {
    recordMigration(recorder, {
      path: "splitAssemblyMode",
      label: "分件装配方式",
      previousValue: obj.splitAssemblyMode,
      normalizedValue: {
        enableSplitRecess: rawSplitRecessEnabled,
        splitGrooveType: rawSplitGrooveType,
        enableSplitLocators: rawSplitLocatorsEnabled,
      },
      reason: "旧装配方式已拆分为装配槽类型与 Locator Pin 设置",
    });
  }
  delete obj.splitAssemblyMode;

  if (
    typeof obj.smoothingRadius !== "number" ||
    !Number.isFinite(obj.smoothingRadius)
  ) {
    obj.smoothingRadius = rawSmoothingRadius;
    recordMigration(recorder, {
      path: "smoothingRadius",
      label: "全局平滑半径",
      previousValue: obj.bridgeRadius,
      normalizedValue: rawSmoothingRadius,
      reason: "旧 bridgeRadius 已迁移为 smoothingRadius",
    });
  }
  delete obj.bridgeRadius;
  clampField(obj, "smoothingRadius", STEPPED_LIMITS.smoothingRadius, recorder, "smoothingRadius", "全局平滑半径");

  if (
    typeof obj.disconnectDistance !== "number" ||
    !Number.isFinite(obj.disconnectDistance)
  ) {
    obj.disconnectDistance = rawDisconnectDistance;
  }
  clampField(obj, "disconnectDistance", STEPPED_LIMITS.disconnectDistance, recorder, "disconnectDistance", "全局断开距离");

  const previousGroupHeights = new Map(
    params.groups.map((group) => [group.id, group.bottomHeight]),
  );
  const normalized = applySteppedBaseHoleDerivedFields(params);
  Object.assign(params, normalized);
  normalized.groups.forEach((group, index) => {
    const previousValue = previousGroupHeights.get(group.id);
    if (previousValue !== undefined && group.bottomHeight !== previousValue) {
      recordBehaviorChange(recorder, {
        path: `groups[${index}].bottomHeight`,
        label: `第 ${index + 1} 个分组高度`,
        previousValue,
        normalizedValue: group.bottomHeight,
        reason: "已自动提高以容纳凹槽深度、底板孔位并保留最小底壁",
      });
    }
  });
}

/**
 * 参数归一化的 legacy migration 步骤。
 *
 * 从 param-normalization.ts 提取，专门处理旧版参数格式的迁移：
 * - 缺失字段的默认值填充（如 grid 的 spacingIndependent）
 * - 旧版结构的格式转换（如 stepped 的 bottomHeight → groupId 整组迁移）
 *
 * 与 validate/clamp/fill 的"范围校验/字段填充"性质不同，独立成模块后：
 * - legacy 规则变更只改这一处（locality）
 * - 迁移失败抛异常时，调用方知道是 legacy 数据问题而非校验问题
 */
import type {
  CustomLayoutParams,
  SlotGroup,
  SteppedLayoutParams,
} from "@/types/custom-tray";
import type { TrayParams } from "@/types/tray";
import { isBaseHoleStructure, normalizeBaseHoleParams } from "@/lib/base-hole-config";
import { DEFAULT_TRAY_PARAMS, findOldWorldRectangularPreset } from "@/lib/grid-config";
import { findCircleSlotDefinitionById, findEllipseSlotDefinitionById } from "@/lib/slot-definitions";
import {
  GROUP_COLORS,
  STEPPED_LAYOUT_DEFAULTS,
} from "@/lib/stepped-config";
import { assertLegacyRectangularFootprint, createGroupStructureOverrides } from "@/lib/stepped-group-params";
import type { ImportNormalizationRecorder } from "@/lib/param-import-report";
import {
  recordDefault,
  recordMigration,
} from "@/lib/param-import-report";

export function readImportedBaseHoleParams(
  obj: Record<string, unknown>,
  recorder?: ImportNormalizationRecorder,
  stepIndex?: number,
) {
  const prefix = stepIndex === undefined ? "" : `trays[${stepIndex}].`;
  if (obj.baseHoleStructure !== undefined && !isBaseHoleStructure(obj.baseHoleStructure)) {
    throw new Error(`${prefix}baseHoleStructure: 底板孔位结构无效`);
  }
  const normalized = normalizeBaseHoleParams(obj, "none");
  if (obj.baseHoleStructure === undefined) {
    const path = `${prefix}baseHoleStructure`;
    const label = stepIndex === undefined ? "底板孔位结构" : `第 ${stepIndex + 1} 阶底板孔位`;
    const normalizedValue = normalized.baseHoleStructure;
    if (obj.enableBaseHole === undefined) {
      recordDefault(recorder, { path, label, normalizedValue, reason: "旧文件未记录底板孔位结构" });
    } else if (typeof obj.enableBaseHole === "boolean") {
      recordMigration(recorder, {
        path, label, normalizedValue, previousValue: obj.enableBaseHole,
        reason: "旧磁吸孔开关已迁移为互斥的底板孔位结构",
      });
    } else {
      throw new Error(`${prefix}enableBaseHole: 旧磁吸孔开关必须为布尔值`);
    }
  }
  if (normalized.baseHoleStructure === "magnetic-base-hole" &&
      obj.smallBaseHoleSize !== undefined && obj.smallBaseHoleSize !== normalized.smallBaseHoleSize) {
    throw new Error(`${prefix}smallBaseHoleSize: 小尺寸铁片规格必须为 "20" 或 "25"`);
  }
  if (normalized.baseHoleStructure === "magnet-post-hole" && obj.magnetPostHoles === undefined) {
    for (const key of ["magnetPostHoleDiameter", "magnetPostHoleDepth"] as const) {
      if (obj[key] !== undefined && !Number.isFinite(obj[key])) {
        throw new Error(`${prefix}${key}: 磁铁桩孔尺寸必须为有限数字`);
      }
    }
  }
  return normalized;
}

function requireNumber(obj: Record<string, unknown>, key: string) {
  if (typeof obj[key] !== "number") {
    throw new Error(`缺少或无效的字段: ${key}`);
  }
}

export function getRawSteppedSmoothingRadius(obj: Record<string, unknown>): number {
  if (
    typeof obj.smoothingRadius === "number" &&
    Number.isFinite(obj.smoothingRadius)
  ) {
    return obj.smoothingRadius;
  }
  if (
    typeof obj.bridgeRadius === "number" &&
    Number.isFinite(obj.bridgeRadius)
  ) {
    return obj.bridgeRadius;
  }
  return STEPPED_LAYOUT_DEFAULTS.smoothingRadius;
}

export function getRawSteppedDisconnectDistance(obj: Record<string, unknown>): number {
  if (
    typeof obj.disconnectDistance === "number" &&
    Number.isFinite(obj.disconnectDistance)
  ) {
    return obj.disconnectDistance;
  }
  return STEPPED_LAYOUT_DEFAULTS.disconnectDistance;
}

export function migrateGridLegacyShape(
  params: TrayParams,
  recorder?: ImportNormalizationRecorder,
) {
  const obj = params as unknown as Record<string, unknown>;
  if (params.slotShape === undefined) {
    const id = params.slotDefinitionId;
    if (findEllipseSlotDefinitionById(id)) throw new Error("slotShape: 网格不支持椭圆槽规格");
    const rectangle = findOldWorldRectangularPreset(id) ||
      [params.slotBaseWidth, params.slotBaseHeight, params.slotWidth, params.slotHeight].some(v => v !== undefined);
    if (rectangle) {
      if (params.slotDiameter !== undefined || findCircleSlotDefinitionById(id)) {
        throw new Error("slotShape: 圆槽和矩形槽的规格同时存在，无法确定原槽形");
      }
      // 保留原尺寸，由 getGridSlotGeometry 校验，缺少的值仅从对应规格补齐。
      params.slotShape = "rectangle";
      recordMigration(recorder, {
        path: "slotShape", label: "网格凹槽形状", normalizedValue: "rectangle",
        reason: "按矩形底座规格或长宽快照恢复矩形槽",
      });
    }
  }
  for (const key of ["basePlateOnly", "dualMagneticBaseHoles"]) {
    if (obj[key] !== undefined && typeof obj[key] !== "boolean") {
      throw new Error(`${key}: 网格底板开关必须为布尔值`);
    }
  }
  if (obj.basePlateOnly) {
    if (obj.baseHoleStructure === "magnet-post-hole") {
      throw new Error("baseHoleStructure: 仅内嵌孔底板无法还原磁铁桩孔");
    }
    // 旧底板始终内嵌铁片。先确定实际孔型，再由共享校验核对铁片规格。
    const legacy = obj.baseHoleStructure === undefined &&
      (obj.enableBaseHole === undefined || typeof obj.enableBaseHole === "boolean");
    if (legacy || obj.baseHoleStructure === "none") {
      recordMigration(recorder, {
        path: "baseHoleStructure", label: "底板孔位结构",
        previousValue: obj.baseHoleStructure ?? obj.enableBaseHole,
        normalizedValue: "magnetic-base-hole", reason: "仅内嵌孔底板始终生成磁吸孔",
      });
      obj.baseHoleStructure = "magnetic-base-hole";
    }
  }
  if (typeof obj.spacingIndependent !== "boolean") {
    obj.spacingIndependent = false;
    recordDefault(recorder, {
      path: "spacingIndependent",
      label: "横纵间距独立设置",
      normalizedValue: false,
      reason: "旧文件未记录横纵间距是否独立",
    });
  }
  if (typeof obj.spacingX !== "number") {
    obj.spacingX = obj.spacing;
    recordDefault(recorder, {
      path: "spacingX",
      label: "横向间距",
      normalizedValue: obj.spacingX,
      reason: "旧文件未记录横向间距，沿用统一间距",
    });
  }
  if (typeof obj.spacingY !== "number") {
    obj.spacingY = obj.spacing;
    recordDefault(recorder, {
      path: "spacingY",
      label: "纵向间距",
      normalizedValue: obj.spacingY,
      reason: "旧文件未记录纵向间距，沿用统一间距",
    });
  }
  if (typeof obj.boundarySpacing !== "number") {
    obj.boundarySpacing = DEFAULT_TRAY_PARAMS.boundarySpacing;
    recordDefault(recorder, {
      path: "boundarySpacing",
      label: "边界间距",
      normalizedValue: obj.boundarySpacing,
      reason: "旧文件未记录边界间距",
    });
  }
  if (typeof obj.boundarySpacingIndependent !== "boolean") {
    obj.boundarySpacingIndependent = false;
    recordDefault(recorder, {
      path: "boundarySpacingIndependent",
      label: "边界间距独立设置",
      normalizedValue: false,
      reason: "旧文件默认让边界间距跟随凹槽间距",
    });
  }
  if (typeof obj.halfCircleSlots !== "boolean") {
    obj.halfCircleSlots = false;
    recordDefault(recorder, {
      path: "halfCircleSlots",
      label: "半圆凹槽",
      normalizedValue: false,
      reason: "旧文件未记录半圆凹槽选项",
    });
  }
  if (obj.basePlateOnly === undefined) {
    obj.basePlateOnly = false;
    recordDefault(recorder, {
      path: "basePlateOnly",
      label: "仅生成底板",
      normalizedValue: false,
      reason: "旧文件未记录仅生成底板选项",
    });
  }
  if (typeof obj.sideBevelWidth !== "number") {
    obj.sideBevelWidth = DEFAULT_TRAY_PARAMS.sideBevelWidth;
    recordDefault(recorder, {
      path: "sideBevelWidth",
      label: "侧面斜角宽度",
      normalizedValue: obj.sideBevelWidth,
      reason: "旧文件未记录侧面斜角宽度",
    });
  }
}

export function migrateCustomLegacyShape(
  params: CustomLayoutParams,
  recorder?: ImportNormalizationRecorder,
) {
  const obj = params as unknown as Record<string, unknown>;
  if (typeof obj.boundarySpacing !== "number") {
    obj.boundarySpacing = obj.spacing;
    recordDefault(recorder, {
      path: "boundarySpacing",
      label: "边界间距",
      normalizedValue: obj.boundarySpacing,
      reason: "旧文件未记录边界间距，沿用凹槽间距",
    });
  }
  if (typeof obj.boundarySpacingIndependent !== "boolean") {
    obj.boundarySpacingIndependent = false;
    recordDefault(recorder, {
      path: "boundarySpacingIndependent",
      label: "边界间距独立设置",
      normalizedValue: false,
      reason: "旧文件默认让边界间距跟随凹槽间距",
    });
  }
  if (typeof obj.sideBevelWidth !== "number") {
    obj.sideBevelWidth = 0;
    recordDefault(recorder, {
      path: "sideBevelWidth",
      label: "侧面斜角宽度",
      normalizedValue: 0,
      reason: "旧文件未记录侧面斜角宽度",
    });
  }

  normalizeSlotIds(params.slots, params, recorder);
}

export function normalizeSlotIds(
  slots: { id: string }[],
  owner: Pick<CustomLayoutParams, "magnetPostHoles" | "bottomHollowing">,
  recorder?: ImportNormalizationRecorder,
  path = "slots",
) {
  const hollow = owner.bottomHollowing;
  const referenced = new Set([
    ...Object.keys(owner.magnetPostHoles?.overridesByTargetId ?? {}),
    ...Object.keys(hollow?.magnetPostHoles?.overridesByTargetId ?? {}),
    ...Object.keys(hollow?.magnetsBySlotId ?? {}),
  ]);
  // 补号不能挤占后续槽位或接收已失去目标的旧孔位。
  const reserved = new Set(slots.map(slot => slot.id));
  const seen = new Set<string>();
  let count = 0;
  let suffix = 1;
  for (const [index, slot] of slots.entries()) {
    if (typeof slot.id === "string" && slot.id.trim()) {
      if (!seen.has(slot.id)) {
        seen.add(slot.id);
        continue;
      }
      if (referenced.has(slot.id)) {
        throw new Error(`${path}[${index}].id: 槽位标识重复，无法确定独立孔位的归属`);
      }
    }
    while (reserved.has(`legacy-slot-${suffix}`) || referenced.has(`legacy-slot-${suffix}`)) suffix += 1;
    slot.id = `legacy-slot-${suffix++}`;
    count += 1;
  }
  if (count) recordMigration(recorder, {
    path: path + "[].id", label: "槽位标识", previousValue: "缺失或重复",
    normalizedValue: `已补齐 ${count} 个独立标识`, count,
    reason: "避免移动、删除或编辑孔位时同时修改多个槽位",
  });
}

export function normalizeSteppedGroups(
  params: SteppedLayoutParams,
  recorder?: ImportNormalizationRecorder,
) {
  const obj = params as unknown as Record<string, unknown>;
  const rawSmoothingRadius = getRawSteppedSmoothingRadius(obj);
  const rawDisconnectDistance = getRawSteppedDisconnectDistance(obj);
  const groups = obj.groups as Record<string, unknown>[];
  const reserved = new Set([...groups.map(group => group?.id), ...params.slots.map(slot => slot?.groupId)]);
  const seen = new Set<string>();
  let suffix = 1;

  for (let index = 0; index < groups.length; index += 1) {
    const group = groups[index];
    if (!group || typeof group !== "object") {
      throw new Error(`groups[${index}]: 无效的分组数据`);
    }
    if (typeof group.id !== "string" || !group.id.trim()) {
      while (reserved.has(`legacy-group-${suffix}`)) suffix += 1;
      group.id = `legacy-group-${suffix++}`;
      recordDefault(recorder, {
        path: `groups[${index}].id`,
        label: `第 ${index + 1} 个分组标识`,
        normalizedValue: "已生成稳定标识",
        reason: "旧分组未记录稳定标识",
        technical: true,
      });
    }
    const id = group.id as string;
    if (seen.has(id)) throw new Error(`groups[${index}].id: 分组标识重复，无法确定槽位所属高度`);
    seen.add(id);
    if (typeof group.name !== "string") {
      group.name = `组 ${index + 1}`;
      recordDefault(recorder, {
        path: `groups[${index}].name`,
        label: `第 ${index + 1} 个分组名称`,
        normalizedValue: group.name,
        reason: "旧分组未记录名称",
        technical: true,
      });
    }
    if (typeof group.color !== "string") {
      group.color = GROUP_COLORS[index % GROUP_COLORS.length];
      recordDefault(recorder, {
        path: `groups[${index}].color`,
        label: `第 ${index + 1} 个分组颜色`,
        normalizedValue: group.color,
        reason: "旧分组未记录显示颜色",
        technical: true,
      });
    }
    requireNumber(group as Record<string, unknown>, "bottomHeight");
    assertLegacyRectangularFootprint(params.groups[index], index);
    if (typeof group.useGroupSmoothingRadius !== "boolean") {
      group.useGroupSmoothingRadius = false;
      recordDefault(recorder, {
        path: `groups[${index}].useGroupSmoothingRadius`,
        label: `第 ${index + 1} 个分组独立平滑设置`,
        normalizedValue: false,
        reason: "旧分组默认使用全局平滑设置",
        technical: true,
      });
    }
    if (
      typeof group.groupSmoothingRadius !== "number" ||
      !Number.isFinite(group.groupSmoothingRadius)
    ) {
      group.groupSmoothingRadius = rawSmoothingRadius;
      recordDefault(recorder, {
        path: `groups[${index}].groupSmoothingRadius`,
        label: `第 ${index + 1} 个分组平滑半径`,
        normalizedValue: rawSmoothingRadius,
        reason: "旧分组未记录独立平滑半径",
        technical: true,
      });
    }
    if (typeof group.useGroupDisconnectDistance !== "boolean") {
      group.useGroupDisconnectDistance = false;
      recordDefault(recorder, {
        path: `groups[${index}].useGroupDisconnectDistance`,
        label: `第 ${index + 1} 个分组独立断开设置`,
        normalizedValue: false,
        reason: "旧分组默认使用全局断开距离",
        technical: true,
      });
    }
    if (
      typeof group.groupDisconnectDistance !== "number" ||
      !Number.isFinite(group.groupDisconnectDistance)
    ) {
      group.groupDisconnectDistance = rawDisconnectDistance;
      recordDefault(recorder, {
        path: `groups[${index}].groupDisconnectDistance`,
        label: `第 ${index + 1} 个分组断开距离`,
        normalizedValue: rawDisconnectDistance,
        reason: "旧分组未记录独立断开距离",
        technical: true,
      });
    }
  }

  for (let index = 0; index < groups.length; index += 1) {
    const group = groups[index];
    if ("splitPartGroupId" in group) {
      recorder?.retire({
        path: `groups[${index}].splitPartGroupId`,
        label: `第 ${index + 1} 个分组的旧分件目标`,
        previousValue: group.splitPartGroupId,
        reason: "该字段已过时且没有当前对应字段",
      });
      delete group.splitPartGroupId;
    }
  }
}

export function migrateSteppedLegacyShape(
  params: SteppedLayoutParams,
  recorder?: ImportNormalizationRecorder,
) {
  const obj = params as unknown as Record<string, unknown>;
  if ("activeGroupId" in obj) {
    recorder?.retire({
      path: "activeGroupId",
      label: "旧激活阶梯组",
      previousValue: obj.activeGroupId,
      reason: "当前激活组属于 Mode Interaction State，不再写入阶梯参数",
    });
    delete obj.activeGroupId;
  }
  const slots = obj.slots as Record<string, unknown>[];
  if (obj.groups !== undefined && !Array.isArray(obj.groups)) {
    throw new Error("缺少或无效的字段: groups");
  }

  // 只有未引入分组表的旧格式才按槽高重建，混合文件中的现有组保留原几何。
  if (!params.groups?.length) {
    const byHeight = new Map<number, SlotGroup>();
    const overrides = createGroupStructureOverrides({
      smoothingRadius: getRawSteppedSmoothingRadius(obj),
      disconnectDistance: getRawSteppedDisconnectDistance(obj),
    });
    function groupForHeight(bottomHeight: number) {
      let group = byHeight.get(bottomHeight);
      if (!group) {
        const index = byHeight.size;
        group = {
          id: `legacy-group-${index + 1}`,
          name: `组 ${index + 1}`,
          color: GROUP_COLORS[index % GROUP_COLORS.length],
          bottomHeight,
          ...overrides,
        };
        byHeight.set(bottomHeight, group);
      }
      return group;
    }
    for (const [index, slot] of slots.entries()) {
      if (!slot || typeof slot !== "object") throw new Error(`slots[${index}]: 无效的凹槽数据`);
      if (slot.groupId && slot.bottomHeight === undefined) {
        throw new Error(`slots[${index}].groupId: 缺少对应的阶梯分组和旧高度`);
      }
      const height = slot.bottomHeight === undefined ? 10 : slot.bottomHeight;
      if (typeof height !== "number" || !Number.isFinite(height)) {
        throw new Error(`slots[${index}].bottomHeight: 无效的阶梯高度`);
      }
      slot.groupId = groupForHeight(height).id;
    }
    if (!slots.length) groupForHeight(10);
    params.groups = [...byHeight.values()].sort((a, b) => a.bottomHeight - b.bottomHeight);
    recordMigration(recorder, {
      path: "groups",
      label: "阶梯高度分组",
      previousValue: slots.some(slot => slot.bottomHeight !== undefined) ? "Slot Instance bottomHeight" : "缺少分组",
      normalizedValue: `${params.groups.length} 个高度分组`,
      reason: "当前阶梯布局使用分组表达高度关系",
    });
  }
  normalizeSteppedGroups(params, recorder);
}

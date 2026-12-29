import { normalizeBaseConverterParams } from "@/lib/base-converter-config";
import { getBaseConverterMagnetTarget } from "@/lib/base-converter-model";
import type { BaseHoleConstructionPlan } from "@/lib/base-hole-construction-plan";
import { resolveSlotMagnetPlacements, type CustomBottomHollowingLayout } from "@/lib/custom-bottom-hollowing";
import { getFlatMagnetHoleTargetIds } from "@/lib/flat-magnet-hole-application";
import { getActiveMagnetHoleLayout } from "@/lib/magnet-post-hole-migration";
import type { ExportableParams } from "@/lib/mode-param-snapshot";
import { getMagnetPatternForTarget, resolveMagnetPatternHoles } from "@/lib/magnet-post-hole-layout";
import { assessStorageSteppedTrayBaseHoles } from "@/lib/storage-stepped-base-hole";
import { deriveStorageSteppedTraySize } from "@/lib/storage-stepped-plan";
import type { BaseConverterParams } from "@/types/custom-tray";
import type { StorageSteppedParams, StorageSteppedTrayConfig } from "@/types/storage-stepped";

/** 在导出快照中按有效目标查孔，休眠布局和已清空的覆盖不参与判断。 */
export function hasActiveMagnetPostHoles(params: ExportableParams | StorageSteppedTrayConfig): boolean {
  if ("trays" in params) return params.trays.some(hasActiveMagnetPostHoles);
  if ("generationKind" in params) return summarizeMagnetHoles({ mode: "base-converter", params }).rows.length > 0;

  const layout = getActiveMagnetHoleLayout(params);
  if (!layout) {
    if ("bottomHollowing" in params && params.bottomHollowing?.enabled) {
      const hollowing = params.bottomHollowing;
      return params.slots.some(({ id }) => resolveSlotMagnetPlacements(hollowing, id).length > 0);
    }
    return params.baseHoleStructure === "magnet-post-hole" && ("rows" in params || params.slots.length > 0);
  }
  const hasHoles = (id: string) => getMagnetPatternForTarget(layout, id).holes.length > 0;
  return "rows" in params
    ? getFlatMagnetHoleTargetIds({ mode: "grid", params }).some(hasHoles)
    : params.slots.some(({ id }) => hasHoles(id));
}

export type MagnetHoleSource =
  | { mode: "grid" | "stepped"; slotCount: number; plan: BaseHoleConstructionPlan }
  | { mode: "custom"; slotCount: number; plan: BaseHoleConstructionPlan; hollowing: CustomBottomHollowingLayout }
  | { mode: "storage-stepped"; params: StorageSteppedParams }
  | { mode: "base-converter"; params: BaseConverterParams };

export interface MagnetHoleRow {
  label: string;
  diameter: number;
  depth: number;
  count: number;
  perStep: number[];
  cavities?: { step?: number; bottom: number; top: number; count: number }[];
}

export interface MagnetHoleSummary {
  rows: MagnetHoleRow[];
  slotCount: number | null;
  holesPerSlot?: number;
}

/** 每套模型只统计一次，不随盖子、预览和切分份数重复计数。 */
export function summarizeMagnetHoles(source: MagnetHoleSource): MagnetHoleSummary {
  const slotCount = source.mode === "base-converter" ? null
    : source.mode === "storage-stepped" ? source.params.trays.reduce((n, tray) => n + tray.slots.length, 0)
    : source.slotCount;
  const bySlot = new Map<string, number>();
  const groups = new Map<string, MagnetHoleRow>();
  const steps = source.mode === "storage-stepped" ? source.params.interface.stepCount : 0;

  function add(label: string, diameter: number, depth: number, slotId?: string, step?: number): MagnetHoleRow {
    // 镂空孔深由两个高度相减得到，消除相同规格的浮点尾差。
    diameter = Number(diameter.toFixed(6));
    depth = Number(depth.toFixed(6));
    if (!Number.isFinite(diameter) || !Number.isFinite(depth) || diameter <= 0 || depth <= 0) {
      throw new Error("磁孔尺寸无效，请检查孔径和孔深");
    }
    const key = `${label}:${diameter}:${depth}`;
    const row = groups.get(key) ?? { label, diameter, depth, count: 0, perStep: Array(steps).fill(0) };
    row.count++;
    if (step !== undefined) row.perStep[step]++;
    groups.set(key, row);
    if (slotId !== undefined) {
      const id = step === undefined ? slotId : `${step}:${slotId}`;
      bySlot.set(id, (bySlot.get(id) ?? 0) + 1);
    }
    return row;
  }

  function addPlan(plan: BaseHoleConstructionPlan, step?: number) {
    if (plan.blocked) throw new Error(plan.violations[0]?.message ?? "底板孔位不适配");
    for (const hole of plan.instructions) {
      const label = hole.kind === "magnetic-base-hole" ? `磁片 ${hole.preset} mm` : "磁铁桩孔";
      const row = add(label, hole.diameter, hole.depth, hole.slotId, step);
      if (hole.kind === "magnetic-base-hole") {
        const bottom = Number(hole.bottom.toFixed(6));
        const top = Number(hole.top.toFixed(6));
        if (!Number.isFinite(top) || !(bottom > 0 && top > bottom)) throw new Error("磁吸腔高度无效");
        const cavities = row.cavities ??= [];
        const same = cavities.find(item => item.step === step && item.bottom === bottom && item.top === top);
        if (same) same.count++;
        else cavities.push({ step, bottom, top, count: 1 });
      }
    }
  }

  if (source.mode === "storage-stepped") {
    const { trays, interface: dimensions } = source.params;
    for (const tray of trays) {
      const { width, depth } = deriveStorageSteppedTraySize(dimensions, tray.stepIndex);
      const assessment = assessStorageSteppedTrayBaseHoles(tray, width, depth, dimensions.trayThickness);
      if (assessment.status === "blocked") throw new Error(assessment.issues[0].message);
      addPlan(assessment.plan, tray.stepIndex);
    }
  } else if (source.mode === "base-converter") {
    if (!source.params.magnetPostHolesEnabled) return { rows: [], slotCount };
    const params = normalizeBaseConverterParams(source.params);
    if (!params.magnetPostHoles) return { rows: [], slotCount };
    const target = getBaseConverterMagnetTarget(params);
    const pattern = getMagnetPatternForTarget(params.magnetPostHoles, target.id);
    for (const hole of resolveMagnetPatternHoles(pattern)) add("磁铁桩孔", hole.diameter, hole.depth);
  } else if (source.mode === "custom" && source.hollowing.enabled) {
    // 新版镂空孔也会投影到底孔指令中，仅消费镂空计划以兼容新旧两种布局。
    if (source.hollowing.blocked) throw new Error(source.hollowing.violations[0]?.message ?? "底部镂空结构不适配");
    for (const hole of source.hollowing.holes) add("镂空磁孔", hole.radius * 2, hole.top - hole.bottom, hole.slotId);
  } else {
    addPlan(source.plan);
  }
  // 逐槽覆盖可清空孔位或改变数量，不能用总孔数除以槽位数推断。
  const holesPerSlot = bySlot.size === slotCount && new Set(bySlot.values()).size === 1
    ? bySlot.values().next().value : undefined;
  const rows = [...groups.values()].sort((a, b) => a.diameter - b.diameter || a.depth - b.depth);
  for (const row of rows) {
    row.cavities?.sort((a, b) => (a.step ?? 0) - (b.step ?? 0) || a.top - b.top);
  }
  return { rows, slotCount, holesPerSlot };
}

export function magnetHoleCsv(rows: MagnetHoleRow[]) {
  const steps = rows[0]?.perStep.map((_, i) => `第${i + 1}阶`) ?? [];
  return "\uFEFF" + [
    ["孔型或标称磁片", "设计孔径(mm)", "设计孔深(mm)", "合计(个)", ...steps],
    ...rows.map(row => [row.label, row.diameter, row.depth, row.count, ...row.perStep]),
  ].map(fields => fields.join(",")).join("\r\n");
}

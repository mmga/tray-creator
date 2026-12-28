import { createBaseHoleConstructionPlan, type BaseHoleConstructionPlan } from "@/lib/base-hole-construction-plan";
import {
  getFreeSlotProfileGeometry,
  DEFAULT_ELLIPSE_PROFILE_EXPONENT,
} from "@/lib/slot-definitions";
import { sampleSlotProfilePoints } from "@/lib/slot-profile-geometry";
import type { FreeSlot } from "@/types/custom-tray";
import type { StorageSteppedTrayConfig } from "@/types/storage-stepped";
import { planFlatMagnetPostHoles } from "@/lib/flat-magnet-hole-plan";
import { planTrayBodyProfiles } from "@/lib/tray-body-profiles";
import { isBaseHoleStructure, MAGNET_POST_HOLE_BOTTOM_WALL } from "@/lib/base-hole-config";

const BASE_HOLE_EPSILON = 1e-6;

/** 槽底厚度 = 托盘总厚度 − 槽深；不允许通过加厚托盘回避。 */
export function getStorageSteppedFloorThickness(
  tray: Pick<StorageSteppedTrayConfig, "holeDepth">,
  trayThickness: number,
): number {
  return trayThickness - tray.holeDepth;
}

/**
 * 判断一个以槽心为圆心的底孔是否完整落在槽底范围内。
 * 圆形槽直接比较半径；椭圆/超椭圆槽按最小极径判断，避免采样外扩造成误判。
 */
function slotContainsExpandedCircle(
  slot: FreeSlot,
  radius: number,
): boolean {
  const profile = getFreeSlotProfileGeometry(slot);
  if (slot.shape === "circle") {
    return radius <= profile.width / 2 + BASE_HOLE_EPSILON;
  }

  const steps = 360;
  const points = sampleSlotProfilePoints(
    profile.width,
    profile.height,
    "ellipse",
    profile.outerOffset,
    steps,
    profile.profileExponent ?? DEFAULT_ELLIPSE_PROFILE_EXPONENT,
  );
  let minRadius = Infinity;
  for (const point of points) {
    minRadius = Math.min(minRadius, Math.hypot(point.x, point.y));
  }
  return radius <= minRadius + BASE_HOLE_EPSILON;
}

/**
 * 为单块收纳托盘生成权威底孔构造计划。
 *
 * 与自定义托盘不同，托盘槽底高度由“固定总厚度 − 槽深”决定，
 * 因此底孔深度、剩余底壁和侧壁都由同一套尺寸推导，禁止在此处抬高托盘。
 */
function createStorageSteppedTrayBaseHolePlan(
  tray: StorageSteppedTrayConfig,
  trayWidth: number,
  trayDepth: number,
  trayThickness: number,
): BaseHoleConstructionPlan {
  const floorHeight = getStorageSteppedFloorThickness(tray, trayThickness);
  if (tray.baseHoleStructure === "none") {
    return createBaseHoleConstructionPlan(tray, []);
  }
  if (tray.baseHoleStructure === "magnet-post-hole" && tray.magnetPostHoles) {
    return planFlatMagnetPostHoles({
      layout: tray.magnetPostHoles,
      owner: `storage-stepped:${tray.stepIndex}`,
      profiles: planTrayBodyProfiles(trayWidth, trayDepth, trayThickness, 0, 0),
      openings: tray.slots.map((slot) => ({
        id: slot.id,
        groove: {
          ...getFreeSlotProfileGeometry(slot), shape: slot.shape, rotation: slot.rotation,
          cx: slot.x - trayWidth / 2, cy: slot.y - trayDepth / 2, bottom: floorHeight, length: tray.holeDepth,
        },
      })),
    });
  }

  const projectedSlots = tray.slots.map((slot) => {
    const profile = getFreeSlotProfileGeometry(slot);
    return {
      id: slot.id,
      shape: slot.shape,
      nominalWidth: slot.width,
      nominalHeight: slot.height,
      finalWidth: profile.width,
      finalHeight: profile.height,
      x: slot.x - trayWidth / 2,
      y: slot.y - trayDepth / 2,
      floorHeight,
      containsExpandedHole: (radius: number) =>
        slotContainsExpandedCircle(slot, radius),
    };
  });

  return createBaseHoleConstructionPlan(tray, projectedSlots);
}

interface StorageSteppedBaseHoleIssue {
  field: "holeDepth" | "baseHoleStructure";
  message: string;
}

type StorageSteppedBaseHoleResult =
  | { status: "ready"; plan: BaseHoleConstructionPlan }
  | { status: "blocked"; plan?: BaseHoleConstructionPlan; issues: [StorageSteppedBaseHoleIssue, ...StorageSteppedBaseHoleIssue[]] };

/** 统一孔位编辑、参数校验与实体建模的单阶底孔判定。 */
export function assessStorageSteppedTrayBaseHoles(
  tray: StorageSteppedTrayConfig,
  trayWidth: number,
  trayDepth: number,
  trayThickness: number,
): StorageSteppedBaseHoleResult {
  if (!isBaseHoleStructure(tray.baseHoleStructure)) {
    return { status: "blocked", issues: [{ field: "baseHoleStructure", message: "底板孔位结构无效" }] };
  }

  const plan = createStorageSteppedTrayBaseHolePlan(tray, trayWidth, trayDepth, trayThickness);
  const floorThickness = getStorageSteppedFloorThickness(tray, trayThickness);
  const required = plan.supportingThickness;
  const issues: StorageSteppedBaseHoleIssue[] = [];
  let fitViolations = plan.violations;
  if (required > 0 && floorThickness < required - BASE_HOLE_EPSILON) {
    issues.push({
      field: "holeDepth",
      message: `槽深 ${tray.holeDepth}mm 后只剩 ${floorThickness.toFixed(1)}mm 槽底，` +
        `无法容纳需要 ${required.toFixed(1)}mm 底壁的底孔`,
    });
    // 只去掉已由槽深报告的底壁不足，保留其他孔自身的材料冲突。
    const tooDeepHoleIds = new Set(plan.instructions.flatMap((hole) =>
      "holeId" in hole && hole.bottom - MAGNET_POST_HOLE_BOTTOM_WALL < -BASE_HOLE_EPSILON
        ? [hole.holeId]
        : [],
    ));
    fitViolations = fitViolations.filter(({ code, holeIds }) =>
      code !== "bottom-wall" || !holeIds?.some((id) => tooDeepHoleIds.has(id)),
    );
  }

  const [firstFitViolation, ...remainingFitViolations] = fitViolations;
  if (firstFitViolation) {
    const remaining = remainingFitViolations.length;
    issues.push({
      field: "baseHoleStructure",
      message: `底板孔位不适配：${firstFitViolation.message}${remaining > 0 ? `（另有 ${remaining} 项）` : ""}`,
    });
  }
  const [firstIssue, ...remainingIssues] = issues;
  return firstIssue
    ? { status: "blocked", plan, issues: [firstIssue, ...remainingIssues] }
    : { status: "ready", plan };
}

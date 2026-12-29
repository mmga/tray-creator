import {
  getGridSlotGeometry,
  getZeroSpacingTolerance,
} from "@/lib/grid-config";
import type { TrayParams } from "@/types/tray";
import {
  calculateBoxRequiredOuterSize,
  calculateBoxUsableArea,
  isPointWithinRoundedRectangle,
  resolveStackableBoxParams,
  validateBoxBaseGeometry,
  type BoxValidationResult,
} from "@/lib/stackable-box";

export function formatGridLayout({ rows, columns }: Pick<TrayParams, "rows" | "columns">) {
  return `${rows} 行 × ${columns} 列`;
}

/** 仅底板保留磁片排布的行列，但不切托盘凹槽。 */
export function getGridSlotCount(params: TrayParams) {
  return params.basePlateOnly ? 0 : params.rows * params.columns;
}

export function getGridSpacingAxes(params: TrayParams) {
  return {
    spacingX: params.spacingIndependent ? params.spacingX : params.spacing,
    spacingY: params.spacingIndependent ? params.spacingY : params.spacing,
  };
}

export function getGridBoundarySpacingAxes(params: TrayParams) {
  const { spacingX, spacingY } = getGridSpacingAxes(params);
  return {
    boundarySpacingX: params.boundarySpacingIndependent
      ? params.boundarySpacing
      : spacingX,
    boundarySpacingY: params.boundarySpacingIndependent
      ? params.boundarySpacing
      : spacingY,
  };
}

export function getGridSlotPitchAxes(params: TrayParams) {
  const slot = getGridSlotGeometry(params);
  const { spacingX, spacingY } = getGridSpacingAxes(params);
  return {
    pitchX:
      (slot.shape === "rectangle" ? slot.baseWidth : slot.slotWidth) + spacingX,
    pitchY:
      (slot.shape === "rectangle" ? slot.baseHeight : slot.slotHeight) + spacingY,
  };
}

/**
 * 返回实际用于切削与外接尺寸计算的槽位轮廓。
 * 方形/矩形槽在某轴零间距时不使用单槽 0.4mm 容差，而让相邻切削体按
 * 标称节距重叠，使整体阵列只在该轴外轮廓增加一次整体容差。
 */
export function getGridCutGeometry(params: TrayParams) {
  const slot = getGridSlotGeometry(params);
  if (slot.shape !== "rectangle") return slot;

  const { spacingX, spacingY } = getGridSpacingAxes(params);
  const overallTolerance = getZeroSpacingTolerance(params);
  return {
    ...slot,
    slotWidth: spacingX === 0 ? slot.baseWidth + overallTolerance : slot.slotWidth,
    slotHeight: spacingY === 0 ? slot.baseHeight + overallTolerance : slot.slotHeight,
  };
}

export function shouldRemoveGridIslands(params: TrayParams) {
  const { spacingX, spacingY } = getGridSpacingAxes(params);
  return (
    !params.basePlateOnly &&
    params.rows > 1 &&
    params.columns > 1 &&
    spacingX === 0 &&
    spacingY === 0
  );
}

/** 网格槽位阵列内容外接尺寸（最终槽位轮廓 + 行列间距）。 */
export function getGridBoxContentSize(params: TrayParams) {
  const slot = getGridCutGeometry(params);
  const { pitchX, pitchY } = getGridSlotPitchAxes(params);
  return {
    contentWidth: slot.slotWidth + (params.columns - 1) * pitchX,
    contentDepth: slot.slotHeight + (params.rows - 1) * pitchY,
  };
}

/** 判断网格中的一个槽位是否完全位于盒体安全区域内。 */
export function isGridSlotWithinBox(
  params: TrayParams,
  row: number,
  column: number,
): boolean {
  const box = resolveStackableBoxParams(params.stackableBox);
  if (!box.enabled) return true;

  const area = calculateBoxUsableArea(box);
  const slot = getGridCutGeometry(params);
  const { pitchX, pitchY } = getGridSlotPitchAxes(params);
  // 折到右上象限后，矩形只需检查距盒心最远的角，圆槽直接检查圆心净距。
  const x = box.outerWidth / 2 + Math.abs(column - (params.columns - 1) / 2) * pitchX;
  const y = box.outerDepth / 2 + Math.abs(row - (params.rows - 1) / 2) * pitchY;
  return slot.shape === "rectangle"
    ? isPointWithinRoundedRectangle(x + slot.slotWidth / 2, y + slot.slotHeight / 2, area)
    : isPointWithinRoundedRectangle(x, y, area, slot.slotWidth / 2);
}

/** 盒体开启时，"扩展盒体至刚好容纳"所需的最小外部长宽。 */
export function calculateGridBoxRequiredOuterSize(params: TrayParams) {
  const box = resolveStackableBoxParams(params.stackableBox);
  const { contentWidth, contentDepth } = getGridBoxContentSize(params);
  return calculateBoxRequiredOuterSize(contentWidth, contentDepth, box);
}

/** 盒体开启时的权威网格校验：基础几何 + 槽位安全边界。 */
export function validateGridBox(params: TrayParams): BoxValidationResult {
  const box = resolveStackableBoxParams(params.stackableBox);
  if (!box.enabled) {
    return { valid: true, blockingReasons: [], warnings: [] };
  }

  const base = validateBoxBaseGeometry(
    box,
    params.baseThickness,
    params.holeDepth,
    params.basePlateOnly,
  );

  if (!params.basePlateOnly && params.halfCircleSlots) {
    base.blockingReasons.push({
      code: "grid-half-circle-with-box",
      message: "堆叠盒体结构不支持半圆槽，请切换为完整槽",
    });
  }

  let overflow;
  // 居中的等距同形阵列关于两轴对称，角槽决定整个阵列是否越界。
  if (!isGridSlotWithinBox(params, 0, 0)) {
    const required = calculateGridBoxRequiredOuterSize(params);
    overflow = {
      currentWidth: box.outerWidth,
      currentDepth: box.outerDepth,
      requiredWidth: required.outerWidth,
      requiredDepth: required.outerDepth,
      deltaX: Math.max(0, required.outerWidth - box.outerWidth),
      deltaY: Math.max(0, required.outerDepth - box.outerDepth),
    };
    base.blockingReasons.push({
      code: "slot-in-safety-boundary",
      message: "一个或多个槽位进入盒体安全边界",
    });
  }

  return {
    valid: base.valid && base.blockingReasons.length === 0,
    blockingReasons: base.blockingReasons,
    warnings: base.warnings,
    overflow,
  };
}

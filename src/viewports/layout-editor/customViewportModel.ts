import type { CustomLayoutParams, GroupOutlinePreview } from "@/types/custom-tray";
import {
  calculateFixedCustomTrayUsableArea,
  resolveCustomFootprintStyle,
  resolveCustomTraySizingMode,
} from "@/lib/custom-layout-math";
import {
  calculateBoxUsableArea,
  resolveStackableBoxParams,
  STACKABLE_BOX_SPECS,
} from "@/lib/stackable-box";
import type {
  ConstructedContouredFootprint,
} from "@/lib/contoured-footprint";
import type { ContouredFootprintState } from "@/lib/contoured-footprint-state";
import type { LayoutEditorViewportModel } from "@/viewports/layout-editor/types";
import {
  buildCustomBottomHollowingDisplay,
  type CustomBottomHollowingDisplay,
} from "@/lib/custom-bottom-hollowing";
import { planCustomTrayConstruction } from "@/lib/flat-tray-construction";

/**
 * 为 contoured footprint 派生每个独立实体的轮廓预览，供画布渲染（CONTEXT:623,625）。
 */
function buildContouredGroupOutlines(
  contoured: ConstructedContouredFootprint,
): GroupOutlinePreview[] | null {
  if (contoured.bodies.length === 0) {
    return null;
  }
  const previews: GroupOutlinePreview[] = [];
  contoured.bodies.forEach((body, index) => {
    const points = [...body.outerOutline];
    if (points && points.length >= 3) {
      previews.push({
        key: `custom-contoured-${index}`,
        groupId: `custom-contoured-${index}`,
        color: "#8b7355",
        bottomHeight: 0,
        points,
        cornerMarkers: contoured.polygonCornerMarkers,
      });
    }
  });
  return previews.length > 0 ? previews : null;
}

function buildBottomHollowingDisplay(
  params: CustomLayoutParams,
  contouredState: ContouredFootprintState<ConstructedContouredFootprint>,
): CustomBottomHollowingDisplay | null {
  if (!params.bottomHollowing?.enabled) return null;
  // 二维叠层使用与建模相同的构造中心，但只计算必要结构。
  const plan = planCustomTrayConstruction(params, contouredState);
  const display = buildCustomBottomHollowingDisplay({
    params,
    centerX: plan.centerX,
    centerY: plan.centerY,
  });
  // 画布使用用户坐标（原点在托盘左下角），把构造中心加回去。
  return {
    ...display,
    slots: display.slots.map((slot) => ({
      ...slot,
      centerX: slot.centerX + plan.centerX,
      centerY: slot.centerY + plan.centerY,
    })),
  };
}

export function buildCustomLayoutEditorViewportModel(
  params: CustomLayoutParams,
  contouredState: ContouredFootprintState<ConstructedContouredFootprint> = {
    status: "inactive",
  },
): LayoutEditorViewportModel {
  const isFixed = resolveCustomTraySizingMode(params) === "fixed";
  const isContoured = resolveCustomFootprintStyle(params) !== "rectangular";
  const box = resolveStackableBoxParams(params.stackableBox);
  const isBox = box.enabled && !isContoured;
  const contoured =
    contouredState.status === "ready" ? contouredState.value : null;

  return {
    trayFrame: {
      width: isBox ? box.outerWidth : params.trayWidth,
      depth: isBox ? box.outerDepth : params.trayDepth,
      spacing: params.spacing,
      boundarySpacing: params.boundarySpacingIndependent
        ? params.boundarySpacing
        : params.spacing,
      cornerRadius: isBox ? STACKABLE_BOX_SPECS.outerCornerRadius : params.cornerRadius,
      sideBevelWidth: isBox ? 0 : params.sideBevelWidth,
      // contoured 下不显示矩形 effective baseplate（改用 groupOutlines 渲染贴合轮廓）
      // rectangular 下保持原语义：auto 显示 effective，fixed 不显示（CONTEXT:619-620）
      showEffectiveBaseplate: !isContoured && !isFixed && !isBox,
      showMaxBuildBoundary: false,
      fixedUsableArea: isBox
        ? calculateBoxUsableArea(box)
        : !isContoured && isFixed
          ? calculateFixedCustomTrayUsableArea(params)
          : undefined,
    },
    slots: params.slots,
    overlays: {
      ...(isContoured
        ? {
            groupOutlines: contoured
              ? buildContouredGroupOutlines(contoured)
              : null,
            footprintWarnings: contouredState.status === "failed"
              ? [contouredState.error.message]
              : contoured?.diagnostics.map((diagnostic) => diagnostic.message),
          }
        : {}),
      bottomHollowing: buildBottomHollowingDisplay(params, contouredState),
    },
    interactions: {},
  };
}

import type { CustomLayoutParams, GroupOutlinePreview } from "@/types/custom-tray";
import {
  calculateCustomTrayFootprint,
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
import { buildCustomBottomHollowingDisplay } from "@/lib/custom-bottom-hollowing";
import { projectMagnetPostHoles } from "@/lib/base-hole-construction-plan";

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
  const magnetPostHoles = params.magnetPostHoles && params.baseHoleStructure === "magnet-post-hole" &&
    !params.bottomHollowing?.enabled
    ? projectMagnetPostHoles(params.magnetPostHoles, "custom", params.slots.map((slot) => ({
      ...slot, floorHeight: params.baseThickness,
    }))).map((hole) => ({ key: hole.holeId, x: hole.x, y: hole.y, radius: hole.diameter / 2 }))
    : undefined;

  return {
    trayFrame: {
      width: isBox ? box.outerWidth : params.trayWidth,
      depth: isBox ? box.outerDepth : params.trayDepth,
      spacing: params.spacing,
      boundarySpacing: params.boundarySpacingIndependent
        ? params.boundarySpacing
        : params.spacing,
      cornerRadius: isBox ? STACKABLE_BOX_SPECS.outerCornerRadius : params.cornerRadius,
      sideBevelWidth: isBox || isContoured ? 0 : params.sideBevelWidth,
      outputSize: isContoured && contoured?.bodyCount
        ? calculateCustomTrayFootprint(params, contouredState)
        : undefined,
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
      ...(magnetPostHoles ? { magnetPostHoles } : {}),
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
      // 画布使用用户坐标，结构校验由自定义布局 Hook 提供。
      bottomHollowing: params.bottomHollowing?.enabled
        ? buildCustomBottomHollowingDisplay({ params, centerX: 0, centerY: 0 })
        : null,
    },
    interactions: {},
  };
}

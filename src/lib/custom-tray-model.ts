import {
  booleans,
  geometries,
  transforms,
  extrusions,
  measurements,
} from "@jscad/modeling";
import type { Geom3 } from "@jscad/modeling/src/geometries/types";
import type { CustomLayoutParams } from "@/types/custom-tray";
import {
  calculateCustomTrayFootprint,
  resolveCustomFootprintStyle,
} from "@/lib/custom-layout-math";
import type { ConstructedContouredFootprint } from "@/lib/contoured-footprint";
import type { ContouredFootprintState } from "@/lib/contoured-footprint-state";
import {
  planCustomTrayConstruction,
  type CustomTrayConstructionPlan,
  type FlatTrayGroove,
} from "@/lib/flat-tray-construction";
import {
  getBottomHollowingBlockingReason,
  type CustomBottomHollowingLayout,
} from "@/lib/custom-bottom-hollowing";
import {
  buildHollowingRegions,
  realizeHollowingCutters,
  realizeMagnetHoleCutters,
} from "@/lib/custom-bottom-hollowing-cut";
import {
  createBaseBody,
  createOffsetSlotShape,
  subtractBaseHoleConstructionPlan,
  subtractCutters,
} from "@/lib/model-utils";
import { resolveStackableBoxParams } from "@/lib/stackable-box";
import { createStackableBoxBody } from "@/lib/stackable-box-model";
import type { FlatTrayCutSource } from "@/lib/manual-split-cad";

const { subtract, union } = booleans;
const { geom3 } = geometries;
const { translate, rotateZ } = transforms;
const { extrudeLinear } = extrusions;
const { measureVolume } = measurements;

const DEG_TO_RAD = Math.PI / 180;

/**
 * 保证几何体积为正，避免布尔运算后法线方向反转导致 measureVolume 返回负值。
 * 参考 stepped-cad-realization.ts 的同名 Implementation。
 */
function orientPositiveVolume(geometry: Geom3): Geom3 {
  return measureVolume(geometry) < 0 ? geom3.invert(geometry) : geometry;
}

/**
 * 根据自定义参数生成托盘 3D 模型
 *
 * 坐标系说明：
 * - JSCAD 原点 (0,0,0) 对应托盘底板中心
 * - 用户坐标 (x,y) 原点对应托盘左下角
 * - 转换公式：jscad_x = user_x - width/2, jscad_y = user_y - depth/2
 *
 * 底座轮廓样式（footprintStyle）：
 * - rectangular：createBaseBody 生成圆角矩形 + 可选侧面斜角，保持原语义
 * - contoured：直接拉伸 Contoured Footprint Construction 的 2D bodies；
 *   不应用 corner radius / side bevel（CONTEXT:615-617），允许产生多个独立实体
 */
export function createCustomTrayModel(
  params: CustomLayoutParams,
  contouredState: ContouredFootprintState<ConstructedContouredFootprint> = {
    status: "inactive",
  },
  captureSplitSource?: (source: FlatTrayCutSource) => void,
  preparedPlan?: CustomTrayConstructionPlan,
): Geom3 {
  const box = resolveStackableBoxParams(params.stackableBox);
  if (box.enabled && resolveCustomFootprintStyle(params) === "rectangular") {
    return createStackableBoxCustomModel(params, box, contouredState, preparedPlan);
  }
  const source = prepareCustomTrayCutSource(params, contouredState, preparedPlan);
  captureSplitSource?.(source);
  return realizeCustomTrayCuts(source, source.bottomHollowing);
}

/**
 * 统一的切削顺序：原底座或盒体 → 上部凹槽 → 底部镂空 → 磁铁盲孔。
 * 平面托盘与堆叠盒体主体都必须走这条路径。
 */
function realizeCustomTrayCuts(
  source: FlatTrayCutSource,
  bottomHollowing: CustomBottomHollowingLayout | undefined,
): Geom3 {
  let tray = subtractCutters(source.body, source.grooves);
  if (bottomHollowing?.enabled && !bottomHollowing.blocked) {
    const regions = buildHollowingRegions(bottomHollowing);
    const cutters = [
      ...realizeHollowingCutters(regions, bottomHollowing.baseThickness),
      ...(bottomHollowing.config.magnetPostHoles ? [] : realizeMagnetHoleCutters(bottomHollowing.holes)),
    ];
    // 贯通镂空和盲孔的切深不同，保留原切序，避免薄筋附近的几何基准漂移。
    if (cutters.length > 0) tray = subtract(tray, ...cutters);
  }
  return subtractBaseHoleConstructionPlan(tray, source.baseHoles);
}

export function prepareCustomTrayCutSource(
  params: CustomLayoutParams,
  contouredState: ContouredFootprintState<ConstructedContouredFootprint>,
  preparedPlan?: CustomTrayConstructionPlan,
): FlatTrayCutSource {
  if (resolveCustomFootprintStyle(params) !== "rectangular" && contouredState.status !== "ready") {
    throw new Error(
      contouredState.status === "failed"
        ? contouredState.error.message
        : "Contoured Footprint Construction 结果未激活",
    );
  }
  const plan = preparedPlan ?? planCustomTrayConstruction(params, contouredState);
  if (plan.bottomHollowing.blocked) {
    throw new Error(
      getBottomHollowingBlockingReason(plan.bottomHollowing) ?? "底部镂空结构不适配",
    );
  }
  const body = plan.footprintStyle !== "rectangular" && contouredState.status === "ready"
    ? createContouredBaseBody(params, contouredState.value, plan.height)
    : createBaseBody(plan.width, plan.depth, plan.height, params.cornerRadius, params.sideBevelWidth);
  return {
    body,
    grooves: plan.grooves.map(realizeCustomGroove),
    baseHoles: plan.baseHoles,
    bottomHollowing: plan.bottomHollowing,
  };
}

function realizeCustomGroove(groove: FlatTrayGroove) {
  const { cx, cy, bottom, rotation, width, height, shape, outerOffset, profileExponent, length } = groove;
  const profile = createOffsetSlotShape(width, height, shape === "circle" ? "circle" : "ellipse", outerOffset, profileExponent);
  const cutter = extrudeLinear({ height: length }, profile);
  return translate([cx, cy, bottom], rotateZ(rotation * DEG_TO_RAD, cutter));
}

function createStackableBoxCustomModel(
  params: CustomLayoutParams,
  box: ReturnType<typeof resolveStackableBoxParams>,
  contouredState: ContouredFootprintState<ConstructedContouredFootprint>,
  preparedPlan?: CustomTrayConstructionPlan,
): Geom3 {
  const { height, grooves, baseHoles, bottomHollowing } =
    preparedPlan ?? planCustomTrayConstruction(params, contouredState);
  if (bottomHollowing.blocked) {
    throw new Error(
      getBottomHollowingBlockingReason(bottomHollowing) ?? "底部镂空结构不适配",
    );
  }
  const body = createStackableBoxBody({ outerWidth: box.outerWidth, outerDepth: box.outerDepth,
    outerHeight: box.outerHeight, trayTopZ: height, xyFitClearance: box.xyFitClearance });
  // 盒体主体必须与普通托盘共用同一条镂空切削路径，盖子保持原构造。
  return realizeCustomTrayCuts(
    { body, grooves: grooves.map(realizeCustomGroove), baseHoles },
    bottomHollowing,
  );
}

/**
 * 从 contoured footprint 的 2D bodies 拉伸生成底座实体。
 * contoured footprint 在用户坐标系中已经包含 boundary spacing 外扩，
 * 这里需要把用户坐标系中心（外接框中心）平移到 JSCAD 中心。
 */
function createContouredBaseBody(
  params: CustomLayoutParams,
  contoured: ConstructedContouredFootprint,
  totalHeight: number,
): Geom3 {
  if (contoured.bodies.length === 0) {
    // 无槽位时退化为占位底座，避免下游 measureVolume 等失败
    return createBaseBody(params.trayWidth, params.trayDepth, totalHeight, 0, 0);
  }

  // 把用户坐标系下的 2D 轮廓平移到 JSCAD 中心坐标系
  const centerX = ((contoured.bounds?.minX ?? 0) + (contoured.bounds?.maxX ?? 0)) / 2;
  const centerY = ((contoured.bounds?.minY ?? 0) + (contoured.bounds?.maxY ?? 0)) / 2;

  const solids = contoured.bodies.map((body) =>
    orientPositiveVolume(
      translate(
        [-centerX, -centerY, 0],
        extrudeLinear({ height: totalHeight }, body.geometry),
      ),
    ),
  );

  const combined = solids.length === 1 ? solids[0] : union(...solids);
  return orientPositiveVolume(combined);
}

/** 计算自定义托盘的边界尺寸。 */
export function calculateCustomTrayDimensions(
  params: CustomLayoutParams,
  contouredState: ContouredFootprintState<ConstructedContouredFootprint> = {
    status: "inactive",
  },
) {
  const footprint = calculateCustomTrayFootprint(params, contouredState);
  return {
    width: footprint.width,
    depth: footprint.depth,
    height: params.baseThickness + params.holeDepth,
  };
}

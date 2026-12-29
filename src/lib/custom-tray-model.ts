import {
  booleans,
  geometries,
  transforms,
  extrusions,
  measurements,
  primitives,
} from "@jscad/modeling";
import type { Geom2, Geom3 } from "@jscad/modeling/src/geometries/types";
import type { CustomLayoutParams } from "@/types/custom-tray";
import {
  calculateCustomTrayFootprint,
  calculateFixedCustomTrayUsableArea,
  isCustomSlotWithinFixedTrayUsableArea,
  resolveCustomBoundarySpacing,
  resolveCustomFootprintStyle,
} from "@/lib/custom-layout-math";
import { createSlotSpacingCheck } from "@/lib/collision";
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
  hollowingRegionProfile,
  realizeHollowingCutters,
  realizeMagnetHoleCutters,
} from "@/lib/custom-bottom-hollowing-cut";
import {
  assertBaseHolePlan,
  createBaseBody,
  createBaseOutline,
  createOffsetSlotShape,
  subtractBaseHoleConstructionPlan,
  subtractCutters,
} from "@/lib/model-utils";
import { RENDER_CONFIG } from "@/lib/config";
import { planTrayBodyProfiles } from "@/lib/tray-body-profiles";
import { buildLayerMesh } from "@/lib/stepped-cad-layer-mesh";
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
  const plan = preparedPlan ?? planCustomTrayConstruction(params, contouredState);
  // 拆件仍需要原切体。直壁整件可共用槽底与孔壁交点。
  const hasPosts = plan.baseHoles.structure === "magnet-post-hole" && plan.baseHoles.instructions.length > 0;
  if (!captureSplitSource && (plan.bottomHollowing.enabled || hasPosts) && !plan.bottomHollowing.blocked &&
      plan.grooves.length && hasLayerClearance(params)) {
    if (plan.footprintStyle === "rectangular" && !params.sideBevelWidth) {
      const [base] = planTrayBodyProfiles(plan.width, plan.depth, plan.height, params.cornerRadius, 0);
      return createLayeredTrayMesh(plan, [createBaseOutline(base)]);
    }
    if (plan.footprintStyle !== "rectangular" && contouredState.status === "ready" && contouredState.value.bodies.length) {
      return createLayeredTrayMesh(plan, contouredState.value.bodies.map(body =>
        translate([-plan.centerX, -plan.centerY], body.geometry)));
    }
  }
  const source = prepareCustomTrayCutSource(params, contouredState, plan);
  captureSplitSource?.(source);
  return realizeCustomTrayCuts(source, source.bottomHollowing);
}

function hasLayerClearance(params: CustomLayoutParams) {
  // 与网格托盘相同，给相邻轮廓各留一格量化余量。
  const margin = 2 / RENDER_CONFIG.steppedGridScale;
  if (resolveCustomBoundarySpacing(params) < margin) {
    if (resolveCustomFootprintStyle(params) !== "rectangular" || params.traySizingMode !== "fixed") return false;
    const area = calculateFixedCustomTrayUsableArea({
      ...params, boundarySpacingIndependent: true, boundarySpacing: margin,
    });
    if (!params.slots.every(slot => isCustomSlotWithinFixedTrayUsableArea(slot, area))) return false;
  }
  if (params.spacing >= margin) return true;
  const tooClose = createSlotSpacingCheck(RENDER_CONFIG.cylinderSegments);
  return !params.slots.some((a, i) => params.slots.some((b, j) => j < i && tooClose(a, b, margin)));
}

function createLayeredTrayMesh(plan: CustomTrayConstructionPlan, outlines: Geom2[]) {
  assertBaseHolePlan(plan.baseHoles);
  const { height, bottomHollowing: layout } = plan;
  const cuts = plan.grooves.map(groove => ({
    fromHeight: groove.bottom,
    toHeight: height,
    footprint: translate([groove.cx, groove.cy], rotateZ(groove.rotation * DEG_TO_RAD, customGrooveProfile(groove))),
  }));
  if (layout.enabled) {
    for (const region of buildHollowingRegions(layout)) {
      cuts.push({ fromHeight: 0, toHeight: layout.baseThickness, footprint: hollowingRegionProfile(region) });
    }
  }
  // 镂空磁孔可能也已投影到底孔计划，两份计划只能取其一。
  for (const hole of layout.enabled ? layout.holes : plan.baseHoles.instructions) {
    const { x, y, bottom, top } = hole;
    const radius = "radius" in hole ? hole.radius : hole.diameter / 2;
    cuts.push({
      fromHeight: bottom, toHeight: top,
      footprint: primitives.circle({ center: [x, y], radius, segments: RENDER_CONFIG.cylinderSegments }),
    });
  }
  const mesh = buildLayerMesh(outlines.map(footprint => ({ fromHeight: 0, toHeight: height, footprint })), cuts);
  if (!mesh) throw new Error("自定义托盘没有可导出的实体，请检查轮廓和槽位");
  return mesh;
}

/** 三维切削按原底座或盒体、上部凹槽、底部镂空、磁铁盲孔的顺序执行。 */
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

function customGrooveProfile({ width, height, shape, outerOffset, profileExponent }: FlatTrayGroove) {
  return createOffsetSlotShape(width, height, shape === "circle" ? "circle" : "ellipse", outerOffset, profileExponent);
}

function realizeCustomGroove(groove: FlatTrayGroove) {
  const { cx, cy, bottom, rotation, length } = groove;
  const cutter = extrudeLinear({ height: length }, customGrooveProfile(groove));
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

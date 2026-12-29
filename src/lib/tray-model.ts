import { booleans, primitives, transforms } from "@jscad/modeling";
import type { Geom3 } from "@jscad/modeling/src/geometries/types";
import type { StackableBoxParams, TrayParams } from "@/types/tray";
import { RENDER_CONFIG } from "@/lib/config";
import {
  createBaseBody,
  createBaseOutline,
  profileEdges,
  subtractBaseHoleConstructionPlan,
  subtractCutters,
} from "@/lib/model-utils";
import { planGridTrayConstruction, type FlatTrayGroove } from "@/lib/flat-tray-construction";
import {
  getGridBoundarySpacingAxes,
  getGridCutGeometry,
  getGridSlotPitchAxes,
} from "@/lib/grid-layout-math";
import { planHalfTraySections, planTrayBodyProfiles } from "./tray-body-profiles";
import { circleFitsMaterialEdges } from "./slot-profile-geometry";
import { tryBuildGridTrayMesh } from "./grid-tray-mesh";
import { resolveStackableBoxParams } from "@/lib/stackable-box";
import { createStackableBoxBody } from "@/lib/stackable-box-model";
import type { FlatTrayCutSource } from "@/lib/manual-split-cad";

export {
  getGridBoundarySpacingAxes,
  getGridSlotPitchAxes,
  getGridSpacingAxes,
  shouldRemoveGridIslands,
} from "@/lib/grid-layout-math";

const { intersect, union } = booleans;
const { cuboid, cylinder } = primitives;
const { translate } = transforms;

/**
 * 根据参数生成托盘 3D 模型（JSCAD geom3）
 *
 * 结构说明：
 * - 底板 + 墙壁一体，通过 2D 圆角矩形线性拉伸生成
 *   → 圆角只出现在竖直方向的 4 条边上
 * - 凹槽从顶部向下挖，深度 = holeDepth，到达底板顶面
 * - 总高度 = baseThickness + holeDepth，仅底板模式下为 baseThickness
 * - 间距支持统一 / X-Y 独立：边-凹槽与凹槽-凹槽分别按轴计算
 * - 凹槽实际直径 = slotDiameter 快照；旧参数缺失时按兼容规则补齐
 */
function createHalfCircleTrayBody(
  width: number,
  depth: number,
  baseThickness: number,
  holeDepth: number,
  cornerRadius: number,
  sideBevelWidth: number,
  splitAxis: "x" | "y",
) {
  const { base: baseProfile, upper: upperProfile, clipCenter, clipSize } =
    planHalfTraySections(width, depth, baseThickness, holeDepth, cornerRadius, sideBevelWidth, splitAxis);
  const base = createBaseBody(...baseProfile);
  const upper = translate([0, 0, baseThickness], createBaseBody(...upperProfile));
  const farSideUpper = intersect(
    upper,
    cuboid({
      center: clipCenter,
      size: clipSize,
    }),
  );

  return union(base, farSideUpper);
}

function realizeGridGroove({ shape, width, height, cx, cy, bottom, length }: FlatTrayGroove) {
  return translate([cx, cy, bottom + length / 2], shape === "circle"
    ? cylinder({ radius: width / 2, height: length, segments: RENDER_CONFIG.cylinderSegments })
    : cuboid({ size: [width, height, length] }));
}

function createStackableBoxGridModel(params: TrayParams, box: StackableBoxParams): Geom3 {
  const { height, grooves, baseHoles } = planGridTrayConstruction(params);
  const body = createStackableBoxBody({
    outerWidth: box.outerWidth,
    outerDepth: box.outerDepth,
    outerHeight: box.outerHeight,
    trayTopZ: height,
    xyFitClearance: box.xyFitClearance,
  });
  return subtractBaseHoleConstructionPlan(subtractCutters(body, grooves.map(realizeGridGroove)), baseHoles);
}

export function createTrayModel(params: TrayParams, captureSplitSource?: (source: FlatTrayCutSource) => void): Geom3 {
  const box = resolveStackableBoxParams(params.stackableBox);
  if (box.enabled) {
    return createStackableBoxGridModel(params, box);
  }
  const plan = planGridTrayConstruction(params);
  if (!captureSplitSource) {
    const mesh = tryBuildGridTrayMesh(params, plan);
    if (mesh) return mesh;
  }
  const source = prepareGridTrayCutSource(params, plan);
  captureSplitSource?.(source);
  const tray = subtractCutters(source.body, source.grooves);
  return subtractBaseHoleConstructionPlan(tray, source.baseHoles);
}

export function prepareGridTrayCutSource(params: TrayParams, plan = planGridTrayConstruction(params)): FlatTrayCutSource {
  const { width, depth, height, halfAxis, grooves, baseHoles } = plan;
  const body = halfAxis
    ? createHalfCircleTrayBody(width, depth, params.baseThickness, params.holeDepth,
        params.cornerRadius, params.sideBevelWidth, halfAxis)
    : createBaseBody(width, depth, height, params.cornerRadius, params.sideBevelWidth);
  return { body, grooves: grooves.map(realizeGridGroove), baseHoles, clipGroovesToBody: halfAxis !== null };
}

/**
 * 根据参数计算托盘的理论外观尺寸 (mm)
 */
export function calculateTrayDimensions(params: TrayParams) {
  const {
    rows,
    columns,
    baseThickness,
    holeDepth,
  } = params;
  const slot = getGridCutGeometry(params);
  const { pitchX, pitchY } = getGridSlotPitchAxes(params);
  const { boundarySpacingX, boundarySpacingY } =
    getGridBoundarySpacingAxes(params);
  return {
    width:
      2 * boundarySpacingX +
      slot.slotWidth +
      (columns - 1) * pitchX +
      Math.max(0, params.sideBevelWidth) * 2,
    depth:
      2 * boundarySpacingY +
      slot.slotHeight +
      (rows - 1) * pitchY +
      Math.max(0, params.sideBevelWidth) * 2,
    height: params.basePlateOnly ? baseThickness : baseThickness + holeDepth,
  };
}

/** 对称阵列只需检查一个角槽。零边距允许主动敞开侧边。 */
export function getGridCornerRisk(params: TrayParams) {
  if (params.basePlateOnly || params.stackableBox?.enabled || !params.cornerRadius) return null;
  const { boundarySpacingX: x, boundarySpacingY: y } = getGridBoundarySpacingAxes(params);
  const slot = getGridCutGeometry(params);
  const r = slot.shape === "circle" ? slot.slotWidth / 2 : 0;
  if (x <= 0 || y <= 0 || Math.max(x, y) + r >= params.cornerRadius) return null;
  const { width, depth, height } = calculateTrayDimensions(params);
  const [, top] = planTrayBodyProfiles(width, depth, height, params.cornerRadius, params.sideBevelWidth);
  if (Math.max(x, y) + r >= top.radius) return null;
  const edges = profileEdges(createBaseOutline(top));
  const fits = (wall: number) => circleFitsMaterialEdges(edges, x + r - top.width / 2, y + r - top.depth / 2, r + wall);
  if (!fits(2 / RENDER_CONFIG.steppedGridScale)) return "crossing";
  // 以 0.4 mm 喷嘴作为试切提醒，实际走线取决于切片设置。
  return fits(0.4) ? null : "thin";
}

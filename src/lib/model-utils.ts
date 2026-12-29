import { booleans, primitives, transforms, extrusions, geometries, maths } from "@jscad/modeling";
import type { Geom2, Geom3 } from "@jscad/modeling/src/geometries/types";
import { RENDER_CONFIG } from "@/lib/config";
import { planTrayBodyProfiles, type TrayBodyProfile } from "./tray-body-profiles";
import { circleFitsMaterialEdges, sampleSlotProfilePoints } from "@/lib/slot-profile-geometry";
import type { FreeSlot } from "@/types/custom-tray";
import {
    getBaseHoleFitBlockingReason,
    getBaseHoleCutLength,
    type BaseHoleConstructionPlan,
} from "@/lib/base-hole-construction-plan";

const { subtract, union } = booleans;
const { roundedRectangle, cylinder, ellipse } = primitives;
const { translate } = transforms;
const { extrudeLinear, extrudeFromSlices, slice } = extrusions;
const { geom2 } = geometries;
const { mat4 } = maths;

// ── 共享建模工具 ──────────────────────────

export function profileEdges(shape: Geom2) {
    return geom2.toSides(shape).map(([[ax, ay], [bx, by]]) =>
      [{ x: ax, y: ay }, { x: bx, y: by }] as const);
}

/** 同一工序先合并切体，避免 JSCAD 为每一个孔重新构造整块托盘的空间分区。 */
export function subtractCutters(body: Geom3, cutters: Geom3[]): Geom3 {
    if (!cutters.length) return body;
    return subtract(body, cutters.length === 1 ? cutters[0] : union(...cutters));
}

export function assertBaseHolePlan(plan: BaseHoleConstructionPlan) {
    if (plan.blocked) {
        throw new Error(getBaseHoleFitBlockingReason(plan.violations) ?? "底板孔位不适配");
    }
}

/**
 * 执行权威 Base-hole Construction Plan 中的声明式切割指令。
 * 坐标转换只负责把 Adapter 坐标投影到当前 CAD 装配坐标系，不重新解析孔型。
 */
export function subtractBaseHoleConstructionPlan(
    tray: Geom3,
    plan: BaseHoleConstructionPlan,
    projectPoint: (x: number, y: number) => [number, number] = (x, y) => [x, y],
): Geom3 {
    assertBaseHolePlan(plan);
    if (plan.instructions.length === 0) return tray;

    const solids = plan.instructions.map((instruction) => {
        const [x, y] = projectPoint(instruction.x, instruction.y);
        const height = getBaseHoleCutLength(instruction);
        return translate(
            [x, y, instruction.bottom + height / 2],
            cylinder({
                radius: instruction.diameter / 2,
                height,
                segments: RENDER_CONFIG.cylinderSegments,
            }),
        );
    });
    return subtractCutters(tray, solids);
}

export function createBaseOutline({ width, depth, radius }: TrayBodyProfile) {
    return roundedRectangle({
        size: [width, depth],
        roundRadius: radius,
        segments: RENDER_CONFIG.cornerSegments,
    });
}

/** 圆槽检查圆心到顶面离散边的净距；凸底板上的其他槽形只需检查各顶点。 */
export function createTrayCornerCheck(top: TrayBodyProfile) {
    const edges = profileEdges(createBaseOutline(top));
    return (x: number, y: number, radius = 0): "crossing" | "thin" | null => {
        if (Math.abs(x) <= top.width / 2 - top.radius || Math.abs(y) <= top.depth / 2 - top.radius) return null;
        if (!circleFitsMaterialEdges(edges, x, y, radius + 2 / RENDER_CONFIG.steppedGridScale)) return "crossing";
        // 以 0.4 mm 喷嘴作为试切提醒，实际走线取决于切片设置。
        return circleFitsMaterialEdges(edges, x, y, radius + 0.4) ? null : "thin";
    };
}

/**
 * 创建底板实体：圆角矩形 → 线性拉伸
 *
 * - 圆角仅出现在竖直方向的 4 条边上
 * - 返回从 Z=0 到 Z=height 的实体
 */
export function createBaseBody(
    width: number,
    depth: number,
    height: number,
    cornerRadius: number,
    sideBevelWidth = 0,
): Geom3 {
    const [bottom, top] = planTrayBodyProfiles(width, depth, height, cornerRadius, sideBevelWidth);
    const bottomProfile = createBaseOutline(bottom);
    if (bottom.width === top.width && bottom.depth === top.depth) {
        return extrudeLinear({ height }, bottomProfile);
    }
    const topProfile = createBaseOutline(top);
    return extrudeFromSlices(
        {
            numberOfSlices: 2,
            callback: (progress) => {
                const currentProfile = progress === 0 ? bottomProfile : topProfile;
                const currentSlice = slice.fromSides(geom2.toSides(currentProfile));
                return slice.transform(
                    mat4.fromTranslation(mat4.create(), [0, 0, height * progress]),
                    currentSlice,
                );
            },
        },
        slice.fromSides(geom2.toSides(bottomProfile)),
    );
}

/**
 * 生成带等距外扩的 2D 槽形（Geom2）
 *
 * - offset <= 0 时直接用标准椭圆
 * - offset > 0 时采样带外扩的轮廓点，用于椭圆 superellipse 外扩
 *
 * 抽取自 custom-tray-model / stepped-tray-model 的重复实现，作为共享建模原语。
 */
export function createOffsetSlotShape(
    width: number,
    height: number,
    shape: FreeSlot["shape"],
    offset: number,
    ellipseProfileExponent?: number,
): Geom2 {
    if (offset <= 0) {
        return ellipse({
            radius: [width / 2, height / 2],
            segments: RENDER_CONFIG.cylinderSegments,
        });
    }

    const points = sampleSlotProfilePoints(
        width,
        height,
        shape,
        offset,
        RENDER_CONFIG.cylinderSegments,
        ellipseProfileExponent,
    ).map((point): [number, number] => [point.x, point.y]);

    return geom2.fromPoints(points);
}

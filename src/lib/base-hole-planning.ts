import {
  createBaseHoleConstructionPlan,
  getRequiredBaseHoleSupportingThickness,
  type BaseHoleConstructionPlan,
} from "@/lib/base-hole-construction-plan";
import {
  customBaseHoleAdapter,
  gridBaseHoleAdapter,
  type CustomBaseHoleAdapterOptions,
} from "@/lib/base-hole-mode-adapters";
import type { CustomLayoutParams } from "@/types/custom-tray";
import type { TrayParams } from "@/types/tray";
import { isBottomHollowingEnabled } from "@/lib/custom-bottom-hollowing";

export { createSteppedBaseHoleConstructionPlan } from "@/lib/stepped-cad-feature-graph";

export function createGridBaseHoleConstructionPlan(
  params: TrayParams,
): BaseHoleConstructionPlan {
  const resolvedParams = params.basePlateOnly && params.baseHoleStructure === "none"
    ? { ...params, baseHoleStructure: "magnetic-base-hole" as const }
    : params;
  if (resolvedParams.baseHoleStructure === "none") {
    return createBaseHoleConstructionPlan(resolvedParams, []);
  }
  return createBaseHoleConstructionPlan(
    resolvedParams,
    gridBaseHoleAdapter.project(resolvedParams),
  );
}

export function createCustomBaseHoleConstructionPlan(
  params: CustomLayoutParams,
  options: CustomBaseHoleAdapterOptions = {},
): BaseHoleConstructionPlan {
  // 底部镂空开启时，编排的磁铁槽是唯一有效底孔；旧底孔配置保留但休眠。
  if (params.baseHoleStructure === "none" || isBottomHollowingEnabled(params)) {
    return createBaseHoleConstructionPlan(
      { ...params, baseHoleStructure: "none" },
      [],
    );
  }
  return createBaseHoleConstructionPlan(
    params,
    customBaseHoleAdapter.project(params, options),
  );
}

export function applyFlatTrayBaseHoleSupportingThickness<
  P extends TrayParams | CustomLayoutParams,
>(params: P): P {
  if (params.baseHoleStructure === "magnet-post-hole" && params.magnetPostHoles) return params;
  const required = getRequiredBaseHoleSupportingThickness(params);
  return params.baseThickness >= required
    ? params
    : { ...params, baseThickness: required };
}

/** 自定义模式的有效底板厚度补全：镂空开启时不沿用旧底孔的自动抬高。 */
export function applyCustomBaseHoleSupportingThickness(
  params: CustomLayoutParams,
): CustomLayoutParams {
  return isBottomHollowingEnabled(params)
    ? params
    : applyFlatTrayBaseHoleSupportingThickness(params);
}

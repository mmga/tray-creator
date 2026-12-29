import type { BaseConverterParams } from "@/types/custom-tray";
import type { MagnetHoleLayout } from "@/types/magnet-post-hole";
import { BASE_HOLE_PARAM_DEFAULTS } from "./base-hole-config";
import { validateBaseConverterParams } from "./base-converter-config";
import { getBaseConverterMagnetTarget, planBaseConverterModel } from "./base-converter-model";
import type { ApplyFlatMagnetHoleRequest } from "./flat-magnet-hole-application";
import { getMagnetHolePlanIssue, prepareOwnedMagnetHoleApplication } from "./owned-magnet-hole-application";

const emptyLayout: MagnetHoleLayout = {
  schemaVersion: 1,
  defaultPattern: {
    diameter: BASE_HOLE_PARAM_DEFAULTS.magnetPostHoleDiameter,
    depth: BASE_HOLE_PARAM_DEFAULTS.magnetPostHoleDepth,
    holes: [],
  },
  overridesByTargetId: {},
};

export function getBaseConverterMagnetHoleLayout(params: BaseConverterParams) {
  return params.magnetPostHoles ?? emptyLayout;
}

function checkBaseConverterHoles(params: BaseConverterParams) {
  const { holes } = planBaseConverterModel(params);
  return holes && getMagnetHolePlanIssue(holes);
}

export function getBaseConverterBlockingReason(params: BaseConverterParams): string | null {
  if (!params.magnetPostHolesEnabled || !params.magnetPostHoles) return validateBaseConverterParams(params);
  try {
    const issue = checkBaseConverterHoles(params);
    if (!issue) return null;
    const holes = issue.locations?.flatMap(({ holeNumber }) => holeNumber ? [`孔 ${holeNumber}`] : []);
    return holes?.length ? `${holes.join("、")} · ${issue.message}` : issue.message;
  } catch (error) {
    return error instanceof Error ? error.message : "磁铁桩孔不适配当前底盘";
  }
}

export function prepareBaseConverterMagnetHoleApplication(
  params: BaseConverterParams,
  request: ApplyFlatMagnetHoleRequest,
) {
  const error = validateBaseConverterParams(params);
  if (error) return { status: "invalid", message: error } as const;
  const target = getBaseConverterMagnetTarget(params);
  return prepareOwnedMagnetHoleApplication({
    ids: [target.id],
    original: params,
    owner: {
      ...BASE_HOLE_PARAM_DEFAULTS,
      baseHoleStructure: params.magnetPostHolesEnabled ? "magnet-post-hole" : "none",
      magnetPostHoles: getBaseConverterMagnetHoleLayout(params),
    },
    request: { ...request, updateDefault: false },
    makeCandidate: (magnetPostHoles, activate): BaseConverterParams => ({
      ...params, magnetPostHoles, magnetPostHolesEnabled: Boolean(params.magnetPostHolesEnabled || activate),
    }),
    validate: checkBaseConverterHoles,
  });
}

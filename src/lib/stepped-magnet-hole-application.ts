import type { SteppedLayoutParams } from "@/types/custom-tray";
import type { StorageSteppedParams } from "@/types/storage-stepped";
import type { ApplyFlatMagnetHoleRequest } from "./flat-magnet-hole-application";
import { getMagnetHolePlanIssue, prepareOwnedMagnetHoleApplication } from "./owned-magnet-hole-application";
import { buildSteppedCadFeatureGraph } from "./stepped-cad-feature-graph";
import { deriveStorageSteppedTraySize } from "./storage-stepped-plan";
import { assessStorageSteppedTrayBaseHoles } from "./storage-stepped-base-hole";
import { replaceStorageSteppedTray } from "./storage-stepped-config";
import type { ContouredFootprintState } from "./contoured-footprint-state";
import type { ConstructedSteppedContouredFootprints } from "./stepped-contoured-footprint";

export function prepareSteppedMagnetHoleApplication(
  params: SteppedLayoutParams, request: ApplyFlatMagnetHoleRequest,
  state: ContouredFootprintState<ConstructedSteppedContouredFootprints>,
) {
  return prepareOwnedMagnetHoleApplication({
    ids: params.slots.map(({ id }) => id), owner: params, original: params, request,
    makeCandidate: (magnetPostHoles, activate): SteppedLayoutParams => ({
      ...params, magnetPostHoles, baseHoleStructure: activate ? "magnet-post-hole" : params.baseHoleStructure,
    }),
    validate: (candidate) => {
      if (candidate.footprintStyle !== "rectangular" && state.status !== "ready") {
        return state.status === "failed" ? state.error.message : "请等待阶梯轮廓计算完成";
      }
      return getMagnetHolePlanIssue(buildSteppedCadFeatureGraph(candidate, state).baseHolePlan);
    },
  });
}

export function prepareStorageMagnetHoleApplication(
  params: StorageSteppedParams, stepIndex: number, request: ApplyFlatMagnetHoleRequest,
) {
  const tray = params.trays.find((entry) => entry.stepIndex === stepIndex);
  if (!tray) return { status: "invalid", message: "当前阶托盘已不存在" } as const;
  const result = prepareOwnedMagnetHoleApplication({
    ids: tray.slots.map(({ id }) => id), owner: tray, original: tray, request,
    makeCandidate: (magnetPostHoles, activate) => ({
      ...tray, magnetPostHoles, baseHoleStructure: activate ? "magnet-post-hole" as const : tray.baseHoleStructure,
    }),
    validate: (candidate) => {
      const size = deriveStorageSteppedTraySize(params.interface, stepIndex);
      const assessment = assessStorageSteppedTrayBaseHoles(
        candidate, size.width, size.depth, params.interface.trayThickness,
      );
      if (assessment.status === "blocked") {
        const message = assessment.issues.map((issue) => issue.message).join("。");
        return assessment.plan ? getMagnetHolePlanIssue(assessment.plan, message) : message;
      }
    },
  });
  if (result.status !== "ready") return result;
  const candidate = result.candidate === tray ? params : replaceStorageSteppedTray(params, result.candidate);
  return { status: "ready", candidate } as const;
}

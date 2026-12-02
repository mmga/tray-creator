import type { AppMode } from "@/types/custom-tray";
import { containsMagnetHoleLayoutFields } from "@/lib/magnet-post-hole-layout";
import type {
  ModeParamSnapshot,
  ParamsByMode,
} from "@/lib/mode-param-snapshot";

export const CURRENT_PARAM_ARTIFACT_VERSION = 1;
export const MAGNET_HOLE_PARAM_ARTIFACT_VERSION = 2;

export type ParamArtifactVersion = typeof CURRENT_PARAM_ARTIFACT_VERSION |
  typeof MAGNET_HOLE_PARAM_ARTIFACT_VERSION;

export interface CurrentParamArtifact<M extends AppMode = AppMode, V extends ParamArtifactVersion = typeof CURRENT_PARAM_ARTIFACT_VERSION> {
  version: V;
  mode: M;
  params: ParamsByMode[M];
}

function precisionReplacer(_key: string, value: unknown) {
  if (typeof value === "number") {
    return Math.round(value * 1000) / 1000;
  }
  return value;
}

export function buildCurrentParamArtifact<M extends AppMode>(
  snapshot: ModeParamSnapshot<M>,
): CurrentParamArtifact<M> {
  if (containsMagnetHoleLayoutFields(snapshot.params)) {
    throw new Error("当前格式无法保存新版磁铁桩孔布局");
  }
  return { version: CURRENT_PARAM_ARTIFACT_VERSION, mode: snapshot.mode, params: omitRetiredFields(snapshot.params) };
}

function omitRetiredFields<P>(source: P): P {
  const params = { ...source } as P & {
    enableBaseHole?: boolean;
  };
  delete params.enableBaseHole;
  return params;
}

/** 内部保存验证入口。正式下载仍由当前格式编码器提供。 */
export function buildMagnetHoleParamArtifact<M extends AppMode>(
  snapshot: ModeParamSnapshot<M>,
): CurrentParamArtifact<M, typeof MAGNET_HOLE_PARAM_ARTIFACT_VERSION> {
  return { version: MAGNET_HOLE_PARAM_ARTIFACT_VERSION, mode: snapshot.mode, params: omitRetiredFields(snapshot.params) };
}

export function serializeCurrentParamArtifact<M extends AppMode>(
  snapshot: ModeParamSnapshot<M>,
  preservePrecision = false,
): string {
  const artifact = buildCurrentParamArtifact(snapshot);
  // 收纳阶梯的槽位可能正好贴合边距，分割线也依赖原始几何精度。
  const preserveGeometry = preservePrecision || snapshot.mode === "storage-stepped" ||
    ("manualSplit" in artifact.params && artifact.params.manualSplit !== undefined);
  return JSON.stringify(
    artifact,
    preserveGeometry ? undefined : precisionReplacer,
    2,
  );
}

export function createCurrentParamArtifactBlob<M extends AppMode>(
  snapshot: ModeParamSnapshot<M>,
  preservePrecision = false,
): Blob {
  return new Blob([serializeCurrentParamArtifact(snapshot, preservePrecision)], {
    type: "application/json",
  });
}

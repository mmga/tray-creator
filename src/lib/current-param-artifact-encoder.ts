import type { AppMode } from "@/types/custom-tray";
import type {
  ModeParamSnapshot,
  ParamsByMode,
} from "@/lib/mode-param-snapshot";

export const LEGACY_PARAM_ARTIFACT_VERSION = 1;
export const CURRENT_PARAM_ARTIFACT_VERSION = 2;

export interface CurrentParamArtifact<M extends AppMode = AppMode> {
  version: typeof CURRENT_PARAM_ARTIFACT_VERSION;
  mode: M;
  params: ParamsByMode[M];
}

export function buildCurrentParamArtifact<M extends AppMode>(
  snapshot: ModeParamSnapshot<M>,
): CurrentParamArtifact<M> {
  return { version: CURRENT_PARAM_ARTIFACT_VERSION, mode: snapshot.mode, params: omitRetiredFields(snapshot.params) };
}

function omitRetiredFields<P>(source: P): P {
  const params = { ...source } as P & {
    enableBaseHole?: boolean;
  };
  delete params.enableBaseHole;
  return params;
}

export function serializeCurrentParamArtifact<M extends AppMode>(
  snapshot: ModeParamSnapshot<M>,
): string {
  return JSON.stringify(buildCurrentParamArtifact(snapshot), undefined, 2);
}

export function createCurrentParamArtifactBlob<M extends AppMode>(
  snapshot: ModeParamSnapshot<M>,
): Blob {
  return new Blob([serializeCurrentParamArtifact(snapshot)], {
    type: "application/json",
  });
}

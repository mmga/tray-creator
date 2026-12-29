import type * as THREE from "three";
import type { ModeParamSnapshot } from "@/lib/mode-param-snapshot";
import { exportModelArtifactBundle, prepareLayerSTL } from "@/lib/model-artifact-bundle";
import type {
  DownloadPort,
  LayerGeometry,
  SteppedSplitPartResult,
  SteppedWorkerPort,
} from "@/lib/model-ports";
import { getSteppedOutputSize, type SteppedLayoutExtents } from "@/lib/stepped-layout-math";
import { loadThreeGeometry } from "@/lib/three-geometry-loader";
import type { SteppedLayoutParams } from "@/types/custom-tray";

export interface SteppedPreviewResult {
  geometry: LayerGeometry;
  threeGeometry: THREE.BufferGeometry;
  volume: number;
}

export interface SteppedSplitPreviewPart
  extends Omit<SteppedSplitPartResult, "geometry"> {
  threeGeometry: THREE.BufferGeometry;
}

export async function generateSteppedPreview(
  params: SteppedLayoutParams,
  workerPort: SteppedWorkerPort,
  signal?: AbortSignal,
): Promise<SteppedPreviewResult> {
  const result = await workerPort.generateStepped(params, signal);
  const threeGeometry = await loadThreeGeometry(result.geometry, signal);

  return {
    geometry: result.geometry,
    threeGeometry,
    volume: result.volume,
  };
}

function steppedFilenameSize(params: SteppedLayoutParams, effective: SteppedLayoutExtents) {
  const { width, depth } = getSteppedOutputSize(params, effective);
  return `${width > 0 ? width : params.trayWidth}x${depth > 0 ? depth : params.trayDepth}_${params.slots.length}slots`;
}

export function getSteppedSTLFilename(
  params: SteppedLayoutParams,
  effectiveDimensions: SteppedLayoutExtents,
): string {
  return `tray_stepped_${steppedFilenameSize(params, effectiveDimensions)}.stl`;
}

export async function exportSteppedModelFiles(
  snapshot: ModeParamSnapshot<"stepped">,
  geometry: LayerGeometry,
  workerPort: SteppedWorkerPort,
  downloadPort: DownloadPort,
  effectiveDimensions: SteppedLayoutExtents,
): Promise<string | void> {
  const stlFilename = getSteppedSTLFilename(snapshot.params, effectiveDimensions);
  return exportModelArtifactBundle(
    snapshot,
    async () => ({
      files: [await prepareLayerSTL(workerPort, geometry, stlFilename)],
      companionParamFilename: stlFilename.replace(/\.stl$/i, ".json"),
    }),
    downloadPort,
  );
}

export type SteppedSplitBuild = ReturnType<SteppedWorkerPort["generateSteppedSplitParts"]>;

export async function generateSteppedSplitPreview(
  build: SteppedSplitBuild,
  signal?: AbortSignal,
): Promise<SteppedSplitPreviewPart[]> {
  const { parts } = await build;
  const preview: SteppedSplitPreviewPart[] = [];
  try {
    for (const { geometry, ...part } of parts) {
      preview.push({ ...part, threeGeometry: await loadThreeGeometry(geometry, signal) });
    }
    return preview;
  } catch (error) {
    for (const part of preview) part.threeGeometry.dispose();
    throw error;
  }
}

export function getSteppedSplitBaseFilename(
  params: SteppedLayoutParams,
  effectiveDimensions: SteppedLayoutExtents,
): string {
  return `tray_stepped_split_${steppedFilenameSize(params, effectiveDimensions)}`;
}

export async function exportSteppedSplitPartFiles(
  snapshot: ModeParamSnapshot<"stepped">,
  workerPort: SteppedWorkerPort,
  downloadPort: DownloadPort,
  effectiveDimensions: SteppedLayoutExtents,
  build?: SteppedSplitBuild,
): Promise<string | void> {
  const { params } = snapshot;
  const { parts } = await (build ?? workerPort.generateSteppedSplitParts(params));
  if (parts.length === 0) {
    throw new Error("当前模型没有可导出的分件");
  }

  const baseFilename = getSteppedSplitBaseFilename(params, effectiveDimensions);
  return exportModelArtifactBundle(
    snapshot,
    async () => {
      const stlFiles = await Promise.all(
        parts.map((part) => prepareLayerSTL(
          workerPort,
          part.geometry,
          `${baseFilename}_${part.filenameLabel}.stl`,
        )),
      );
      return {
        files: stlFiles,
        companionParamFilename: `${baseFilename}_params.json`,
      };
    },
    downloadPort,
  );
}

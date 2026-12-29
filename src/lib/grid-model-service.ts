import type * as THREE from "three";
import { loadThreeGeometry } from "@/lib/three-geometry-loader";
import type { ModeParamSnapshot } from "@/lib/mode-param-snapshot";
import { exportModelArtifactBundle } from "@/lib/model-artifact-bundle";
import type { DownloadPort, GridGeometry, GridWorkerPort } from "@/lib/model-ports";
import {
  generateGridBoxSTLFilename,
  generateSTLFilename,
} from "@/lib/model-filenames";
import type { TrayParams } from "@/types/tray";
import {
  getGridSlotGeometry,
  isRectangularGridSlot,
} from "@/lib/grid-config";
import { resolveStackableBoxParams } from "@/lib/stackable-box";

export interface GridPreviewResult {
  geometry: GridGeometry;
  threeGeometry: THREE.BufferGeometry;
  volume: number;
  bodyVolume?: number;
  lidVolume?: number;
}

export async function generateGridPreview(
  params: TrayParams,
  workerPort: GridWorkerPort,
  signal?: AbortSignal,
): Promise<GridPreviewResult> {
  const result = await workerPort.generateGrid(params, signal);
  const threeGeometry = await loadThreeGeometry(result.geometry, signal);

  return {
    geometry: result.geometry,
    threeGeometry,
    volume: result.volume,
    bodyVolume: result.bodyVolume,
    lidVolume: result.lidVolume,
  };
}

export function getGridSTLFilename(params: TrayParams): string {
  if (isRectangularGridSlot(params)) {
    const slot = getGridSlotGeometry(params);
    return `tray_${params.columns}x${params.rows}_rectangle_${slot.baseWidth}x${slot.baseHeight}mm.stl`;
  }
  return generateSTLFilename(params.rows, params.columns, params.holeDiameter);
}

export async function exportGridModelFiles(
  snapshot: ModeParamSnapshot<"grid">,
  geometry: GridGeometry,
  workerPort: GridWorkerPort,
  downloadPort: DownloadPort,
): Promise<string | void> {
  const box = resolveStackableBoxParams(snapshot.params.stackableBox);
  if (box.enabled !== ("body" in geometry)) throw new Error("盒体预览与导出参数不一致，请重新锻造");
  if ("body" in geometry) {
    const bodyFilename = generateGridBoxSTLFilename(
      box.outerWidth,
      box.outerDepth,
      box.outerHeight,
      snapshot.params.columns,
      snapshot.params.rows,
      "body",
    );
    const lidFilename = generateGridBoxSTLFilename(
      box.outerWidth,
      box.outerDepth,
      box.outerHeight,
      snapshot.params.columns,
      snapshot.params.rows,
      "lid",
    );
    return exportModelArtifactBundle(
      snapshot,
      async () => {
        const [bodyStl, lidStl] = await Promise.all([
          workerPort.exportSTL(geometry.body, bodyFilename),
          workerPort.exportSTL(geometry.lid, lidFilename),
        ]);
        return {
          files: [bodyStl, lidStl],
          companionParamFilename: bodyFilename.replace(/\.stl$/i, ".json"),
        };
      },
      downloadPort,
    );
  }

  const stlFilename = getGridSTLFilename(snapshot.params);
  return exportModelArtifactBundle(
    snapshot,
    async () => {
      const stlResult = "stl" in geometry
        ? { blob: geometry.stl, filename: stlFilename }
        : await workerPort.exportSTL(geometry, stlFilename);
      return {
        files: [stlResult],
        companionParamFilename: stlFilename.replace(/\.stl$/i, ".json"),
      };
    },
    downloadPort,
  );
}

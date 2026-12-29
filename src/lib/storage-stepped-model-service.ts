import type * as THREE from "three";
import type { ModeParamSnapshot } from "@/lib/mode-param-snapshot";
import type {
  DownloadPort,
  LayerGeometry,
  StorageSteppedPartResult,
  StorageSteppedWorkerPort,
} from "@/lib/model-ports";
import { exportModelArtifactBundle, prepareLayerSTL } from "@/lib/model-artifact-bundle";
import {
  STORAGE_STEPPED_BODY_PART_ID,
  storageSteppedPartFileStem,
  storageSteppedPartLabel,
  storageSteppedTrayPartId,
} from "@/lib/storage-stepped-config";
import {
  getStorageSteppedBlockingReason,
  getStorageSteppedExpectedPartIds,
  getStorageSteppedPartBlockingReason,
  getStorageSteppedPartFingerprint,
  validateStorageSteppedParams,
} from "@/lib/storage-stepped-plan";
import type { StorageSteppedParams } from "@/types/storage-stepped";
import { loadThreeGeometry } from "@/lib/three-geometry-loader";

export interface StorageSteppedPartPreview extends StorageSteppedPartResult {
  threeGeometry: THREE.BufferGeometry;
}

export async function generateStorageSteppedPartPreview(
  params: StorageSteppedParams,
  partId: string,
  workerPort: StorageSteppedWorkerPort,
): Promise<StorageSteppedPartPreview> {
  const result = await workerPort.generateStorageSteppedPart(params, partId);
  return {
    ...result,
    threeGeometry: await loadThreeGeometry(result.geometry),
  };
}

export function getStorageSteppedStlFilename(
  params: StorageSteppedParams,
  partId: string,
): string {
  return `${storageSteppedPartFileStem(params, partId)}.stl`;
}

export function getStorageSteppedParamsFilename(
  params: StorageSteppedParams,
): string {
  return `${storageSteppedPartFileStem(params, STORAGE_STEPPED_BODY_PART_ID).replace(
    /_body_/,
    "_params_",
  )}.json`;
}

function assertPartExportable(
  params: StorageSteppedParams,
  partId: string,
): void {
  const validation = validateStorageSteppedParams(params);
  const reason = getStorageSteppedPartBlockingReason(validation, partId);
  if (reason) {
    throw new Error(`${storageSteppedPartLabel(partId)}当前不可导出：${reason}`);
  }
}

function assertWholeExportable(params: StorageSteppedParams): void {
  const reason = getStorageSteppedBlockingReason(
    validateStorageSteppedParams(params),
  );
  if (reason) throw new Error(`整套模型当前不可导出：${reason}`);
}

export interface PendingStoragePart {
  fingerprint: string;
  request: Promise<StorageSteppedPartResult>;
  signal: AbortSignal;
}

type PreviewParts = Readonly<Record<string,
  { fingerprint: string; geometry: LayerGeometry } | PendingStoragePart
>>;

async function getPartGeometry(
  params: StorageSteppedParams,
  partId: string,
  workerPort: StorageSteppedWorkerPort,
  previews?: PreviewParts,
): Promise<LayerGeometry> {
  const part = previews?.[partId];
  if (part && part.fingerprint === getStorageSteppedPartFingerprint(params, partId)) {
    if ("geometry" in part) return part.geometry;
    try {
      return (await part.request).geometry;
    } catch (error) {
      // 只有预览取消才按导出快照补建，不能用重试掩盖建模失败。
      if (!part.signal.aborted || error !== part.signal.reason) throw error;
    }
  }
  const result = await workerPort.generateStorageSteppedPart(params, partId);
  return result.geometry;
}

/** 单件导出：只要求该零件及其接口参数有效，不被无关托盘错误阻断。 */
export async function exportStorageSteppedPart(
  snapshot: ModeParamSnapshot<"storage-stepped">,
  partId: string,
  workerPort: StorageSteppedWorkerPort,
  downloadPort: DownloadPort,
  previews?: PreviewParts,
): Promise<void> {
  const { params } = snapshot;
  assertPartExportable(params, partId);
  const filename = getStorageSteppedStlFilename(params, partId);
  await exportModelArtifactBundle(
    snapshot,
    async () => {
      const geometry = await getPartGeometry(params, partId, workerPort, previews);
      return {
        files: [await prepareLayerSTL(workerPort, geometry, filename, true)],
        companionParamFilename: filename.replace(/\.stl$/i, ".json"),
      };
    },
    downloadPort,
  );
}

/**
 * 整套导出：同一参数快照下生成主体与各阶托盘的独立 STL，
 * 再加一份完整 JSON。任意零件准备失败时不触发任何下载。
 */
export async function exportStorageSteppedAllParts(
  snapshot: ModeParamSnapshot<"storage-stepped">,
  workerPort: StorageSteppedWorkerPort,
  downloadPort: DownloadPort,
  previews?: PreviewParts,
): Promise<void> {
  const { params } = snapshot;
  assertWholeExportable(params);
  const partIds = getStorageSteppedExpectedPartIds(params);
  await exportModelArtifactBundle(
    snapshot,
    async () => {
      const files = await Promise.all(
        partIds.map(async (partId) => {
          const geometry = await getPartGeometry(params, partId, workerPort, previews);
          return prepareLayerSTL(workerPort, geometry, getStorageSteppedStlFilename(params, partId), true);
        }),
      );
      return {
        files,
        companionParamFilename: getStorageSteppedParamsFilename(params),
      };
    },
    downloadPort,
  );
}

/** 当前阶托盘；不在阶数范围内时抛错。 */
export function getStorageSteppedCurrentTrayPartId(stepIndex: number): string {
  return storageSteppedTrayPartId(stepIndex);
}

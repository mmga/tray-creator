import { createCurrentParamArtifactBlob } from "@/lib/current-param-artifact-encoder";
import { hasActiveMagnetPostHoles } from "@/lib/magnet-hole-summary";
import type { ModeParamSnapshot } from "@/lib/mode-param-snapshot";
import type { DownloadPort, LayerGeometry, STLExportWorkerPort } from "@/lib/model-ports";
import type { AppMode } from "@/types/custom-tray";

export async function prepareLayerSTL(
  worker: STLExportWorkerPort, geometry: LayerGeometry, filename: string, verifyClosed = false,
) {
  if ("stl" in geometry) return { blob: geometry.stl, filename };
  return verifyClosed ? worker.exportSTL(geometry, filename, true) : worker.exportSTL(geometry, filename);
}

export interface NamedModelArtifact {
  readonly blob: Blob;
  readonly filename: string;
  readonly meshWarning?: boolean;
}

export interface PreparedModeModelArtifacts {
  readonly files: readonly NamedModelArtifact[];
  readonly companionParamFilename: string;
}

export interface ModelArtifactDownloadFailure {
  readonly filename: string;
  readonly cause: unknown;
}

export class ModelArtifactDownloadError extends Error {
  readonly failures: readonly ModelArtifactDownloadFailure[];

  constructor(failures: readonly ModelArtifactDownloadFailure[]) {
    super(`有 ${failures.length} 个模型文件未能触发下载`);
    this.name = "ModelArtifactDownloadError";
    this.failures = failures;
  }
}

/**
 * 先完整准备同一次 Mode Param Snapshot 的全部文件，再按确定顺序触发下载。
 * Mode Implementation 只负责模型文件、文件名和可选清单内容；参数伴随文件由此 Module 统一编码。
 */
export async function exportModelArtifactBundle<M extends AppMode>(
  snapshot: ModeParamSnapshot<M>,
  prepareModeArtifacts: (
    snapshot: ModeParamSnapshot<M>,
  ) => Promise<PreparedModeModelArtifacts>,
  downloadPort: DownloadPort,
): Promise<string | void> {
  const prepared = await prepareModeArtifacts(snapshot);
  const warnings = prepared.files.filter(file => file.meshWarning).map(file => file.filename);
  if (warnings.length && hasActiveMagnetPostHoles(snapshot.params)) {
    throw new Error(`未能确认 ${warnings.join("、")} 的网格闭合及整体朝向，已停止整套下载。请检查槽间距、孔位和底座轮廓`);
  }
  const files: readonly NamedModelArtifact[] = [
    ...prepared.files,
    {
      blob: createCurrentParamArtifactBlob(snapshot),
      filename: prepared.companionParamFilename,
    },
  ];

  const failures: ModelArtifactDownloadFailure[] = [];
  for (const file of files) {
    try {
      downloadPort.downloadBlob(file.blob, file.filename);
    } catch (cause) {
      failures.push({ filename: file.filename, cause });
    }
  }

  if (failures.length > 0) {
    throw new ModelArtifactDownloadError(failures);
  }
  if (warnings.length) {
    return `已导出原始 STL，未能确认网格闭合及整体朝向。请在切片软件中检查 ${warnings.join("、")}`;
  }
}

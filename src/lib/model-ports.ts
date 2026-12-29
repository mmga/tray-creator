import type { Geom3 } from "@jscad/modeling/src/geometries/types";
import type { TriangleBuffers } from "./triangle-buffers";
import type {
  BaseConverterParams,
  CustomLayoutParams,
  GroupOutlinePreview,
  SteppedLayoutParams,
} from "@/types/custom-tray";
import type { StorageSteppedParams } from "@/types/storage-stepped";
import type { TrayParams } from "@/types/tray";

export interface STLExportResult {
  blob: Blob;
  filename: string;
  meshWarning?: boolean;
}

/** 分件失败时让工作区按原槽位定位，错误文案可以独立更新。 */
export class SteppedSplitSlotError extends Error {
  constructor(readonly slotId: string, message: string) {
    super(message);
  }
}

export interface SteppedSplitPartResult<G = Geom3> {
  index: number;
  filenameLabel: string;
  label: string;
  fromHeight: number;
  toHeight: number;
  geometry: G;
}

export interface IdFactory {
  createId: () => string;
}

export interface DownloadPort {
  downloadBlob: (blob: Blob, filename: string) => void;
}

export interface STLExportWorkerPort {
  exportSTL: (
    geometry: Geom3,
    filename: string,
    verifyClosed?: boolean,
  ) => Promise<STLExportResult>;
}

/** 显示缓冲区中盖子旁置，打印零件保留各自的原坐标。 */
export interface BoxGeometry extends TriangleBuffers {
  body: Geom3;
  lid: Geom3;
}

/** 分层网格在 Worker 内一次生成预览和通过闭合检查的 STL。 */
export interface PreparedLayerMesh extends TriangleBuffers {
  stl: Blob;
}

export type LayerGeometry = Geom3 | PreparedLayerMesh;
export type GridGeometry = LayerGeometry | BoxGeometry;
export type CustomGeometry = LayerGeometry | BoxGeometry;

export interface GridWorkerPort extends STLExportWorkerPort {
  generateGrid: (
    params: TrayParams,
    signal?: AbortSignal,
  ) => Promise<{
    geometry: GridGeometry;
    volume: number;
    bodyVolume?: number;
    lidVolume?: number;
  }>;
}

export interface CustomWorkerPort extends STLExportWorkerPort {
  generateCustom: (
    params: CustomLayoutParams,
    signal?: AbortSignal,
  ) => Promise<{
    geometry: CustomGeometry;
    volume: number;
    bodyVolume?: number;
    lidVolume?: number;
  }>;
}

export interface BaseConverterWorkerPort extends STLExportWorkerPort {
  generateBaseConverter: (
    params: BaseConverterParams,
    signal?: AbortSignal,
  ) => Promise<{ geometry: Geom3; volume: number }>;
}

export interface SteppedOutlinePreviewPort {
  generateSteppedOutlinePreview: (
    params: SteppedLayoutParams,
  ) => Promise<{
    outlinePreview: GroupOutlinePreview[] | null;
    durationMs: number;
  }>;
}

/** 阶梯收纳展示台的单件打印几何与装配位移。 */
export interface StorageSteppedPartResult {
  partId: string;
  geometry: LayerGeometry;
  volume: number;
  assemblyOffset: [number, number, number];
}

export interface StorageSteppedWorkerPort extends STLExportWorkerPort {
  generateStorageSteppedPart: (
    params: StorageSteppedParams,
    partId: string,
    signal?: AbortSignal,
  ) => Promise<StorageSteppedPartResult>;
}

export interface SteppedWorkerPort
  extends STLExportWorkerPort,
    SteppedOutlinePreviewPort {
  generateStepped: (
    params: SteppedLayoutParams,
    signal?: AbortSignal,
  ) => Promise<{ geometry: LayerGeometry; volume: number }>;
  generateSteppedSplitParts: (
    params: SteppedLayoutParams,
    signal?: AbortSignal,
  ) => Promise<{ parts: SteppedSplitPartResult<LayerGeometry>[] }>;
}

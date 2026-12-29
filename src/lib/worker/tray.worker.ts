import { createTrayModel, prepareGridTrayCutSource } from "../tray-model";
import { createCustomTrayModel, prepareCustomTrayCutSource } from "../custom-tray-model";
import { createBaseConverterModel } from "../base-converter-model";
import {
  createSteppedCadSplitParts,
  createSteppedCadTrayModel,
} from "../stepped-cad-construction";
import { buildSteppedOutlinePreview } from "../stepped-outline-preview";
import { generateSteppedOptimizationProposals, type SteppedOptimizationProposal } from "../stepped-global-optimize";
import { createStorageSteppedPartModel } from "../storage-stepped-model";
import { measureVolume } from "@jscad/modeling/src/measurements";
import type { Geom3 } from "@jscad/modeling/src/geometries/types";
import type {
  BaseConverterParams,
  CustomLayoutParams,
  GroupOutlinePreview,
  SteppedLayoutParams,
} from "@/types/custom-tray";
import type { StorageSteppedParams } from "@/types/storage-stepped";
import type { StackableBoxParams, TrayParams } from "@/types/tray";
import { buildCustomContouredState } from "../custom-contoured-footprint";
import { getBottomHollowingBlockingReason } from "../custom-bottom-hollowing";
import { planCustomTrayConstruction } from "../flat-tray-construction";
import {
  constructSteppedContouredFootprintsOutcome,
  projectSteppedContouredFootprintInput,
  type ConstructedSteppedContouredFootprints,
} from "../stepped-contoured-footprint";
import type { ContouredFootprintState } from "../contoured-footprint-state";
import { resolveStackableBoxParams } from "../stackable-box";
import { createManualSplitScene, orientManualPrintPart, realizeManualSplitParts } from "../manual-split-cad";
import { closeStlMesh, exportStl, serializeStlTriangles } from "../stl-export";
import { layerMeshStep, triangulateJscad } from "../jscad-triangulation";
import { triangleBuffers } from "../triangle-buffers";
import { validateManualSplitSettings, type ManualSplitScene } from "../manual-split-plan";
import { planManualSplitRoutes, type ManualSplitRoute } from "../manual-split-routes";
import type { SplitPoint, SplitRegion, SplitRing } from "../manual-split-geometry";
import type { ModeParamSnapshot } from "../mode-param-snapshot";
import {
  SteppedSplitSlotError, type BoxGeometry, type LayerGeometry, type PreparedLayerMesh,
  type SteppedSplitPartResult, type STLExportResult,
} from "../model-ports";
import {
  composeBoxAndLidPreview,
  createBoxSideBySidePreviewSpacing,
  createStackableBoxLid,
} from "../stackable-box-model";

function buildSteppedContouredState(
  params: SteppedLayoutParams,
): ContouredFootprintState<ConstructedSteppedContouredFootprints> {
  if (params.footprintStyle === "rectangular") return { status: "inactive" };
  const outcome = constructSteppedContouredFootprintsOutcome(
    projectSteppedContouredFootprintInput(params),
  );
  return outcome.ok
    ? { status: "ready", value: outcome.value }
    : { status: "failed", error: outcome.error };
}

function postBoxPreview(requestId: string, box: StackableBoxParams, body: Geom3) {
  const lid = createStackableBoxLid(box);
  const spacing = createBoxSideBySidePreviewSpacing(box.outerWidth, box.outerDepth);
  const preview = composeBoxAndLidPreview(body, lid, spacing);
  const { positions, normals } = triangleBuffers(triangulateJscad(preview));
  self.postMessage({
    type: "BOX_PARTS_SUCCESS",
    requestId,
    geometry: { body, lid, positions, normals },
    bodyVolume: measureVolume(body),
    lidVolume: measureVolume(lid),
  } satisfies WorkerResponse, { transfer: [positions.buffer, normals.buffer] });
}

async function prepareLayerMesh(geometry: Geom3): Promise<PreparedLayerMesh | undefined> {
  if (!layerMeshStep(geometry)) return;
  const triangles = triangulateJscad(geometry);
  const stl = serializeStlTriangles(triangles);
  // 需补缝或重试时保留原几何，仍交给常规 STL 导出处理。
  if (await closeStlMesh(stl) !== stl) return;
  return { ...triangleBuffers(triangles), stl };
}

async function postTrayPreview(requestId: string, geometry: Geom3) {
  const volumeInfo = measureVolume(geometry);
  const mesh = await prepareLayerMesh(geometry);
  if (!mesh) {
    self.postMessage({ type: "GENERATION_SUCCESS", requestId, geometry, volumeInfo } satisfies WorkerResponse);
    return;
  }
  self.postMessage({
    type: "LAYER_MESH_SUCCESS", requestId, geometry: mesh, volumeInfo,
  } satisfies WorkerResponse, { transfer: [mesh.positions.buffer, mesh.normals.buffer] });
}

// 定义通信接口
export type WorkerRequest =
  | { type: "GENERATE_GRID"; requestId: string; params: TrayParams }
  | {
      type: "PREPARE_MANUAL_SPLIT" | "GENERATE_MANUAL_SPLIT_PARTS";
      requestId: string;
      snapshot: ModeParamSnapshot<"grid"> | ModeParamSnapshot<"custom">;
      forPrint?: boolean;
    }
  | {
      type: "PLAN_MANUAL_SPLIT_ROUTE";
      requestId: string;
      region: SplitRegion;
      obstacles: SplitRing[];
      start: SplitPoint;
      end: SplitPoint;
      via?: SplitPoint;
    }
  | {
      type: "GENERATE_CUSTOM";
      requestId: string;
      params: CustomLayoutParams;
    }
  | {
      type: "GENERATE_BASE_CONVERTER";
      requestId: string;
      params: BaseConverterParams;
    }
  | {
      type: "OPTIMIZE_STEPPED";
      requestId: string;
      params: SteppedLayoutParams;
      variantIndex: number;
    }
  | {
      type: "GENERATE_STEPPED";
      requestId: string;
      params: SteppedLayoutParams;
    }
  | {
      type: "GENERATE_STEPPED_SPLIT_PARTS";
      requestId: string;
      params: SteppedLayoutParams;
    }
  | {
      type: "GENERATE_STEPPED_OUTLINE_PREVIEW";
      requestId: string;
      params: SteppedLayoutParams;
    }
  | {
      type: "GENERATE_STORAGE_STEPPED_PART";
      requestId: string;
      params: StorageSteppedParams;
      partId: string;
    }
  | {
      type: "EXPORT_STL";
      requestId: string;
      geometry: Geom3;
      filename: string;
      verifyClosed?: boolean;
    };

export type WorkerResponse =
  | { type: "LAYER_MESH_SUCCESS"; requestId: string; geometry: PreparedLayerMesh; volumeInfo: number }
  | { type: "MANUAL_SPLIT_SCENE_SUCCESS"; requestId: string; scene: ManualSplitScene }
  | { type: "MANUAL_SPLIT_ROUTE_SUCCESS"; requestId: string; routes: ManualSplitRoute[] }
  | {
      type: "MANUAL_SPLIT_PARTS_SUCCESS";
      requestId: string;
      parts: ReturnType<typeof realizeManualSplitParts>;
    }
  | {
      type: "GENERATION_SUCCESS";
      requestId: string;
      geometry: Geom3;
      volumeInfo: number;
    }
  | {
      type: "BOX_PARTS_SUCCESS";
      requestId: string;
      geometry: BoxGeometry;
      bodyVolume: number;
      lidVolume: number;
    }
  | {
      type: "STEPPED_OPTIMIZATION_SUCCESS";
      requestId: string;
      proposals: SteppedOptimizationProposal[];
    }
  | {
      type: "STEPPED_OUTLINE_PREVIEW_SUCCESS";
      requestId: string;
      outlinePreview: GroupOutlinePreview[] | null;
      durationMs: number;
    }
  | {
      type: "STEPPED_SPLIT_PARTS_SUCCESS";
      requestId: string;
      parts: SteppedSplitPartResult<LayerGeometry>[];
    }
  | {
      type: "STORAGE_STEPPED_PART_SUCCESS";
      requestId: string;
      partId: string;
      geometry: Geom3;
      volume: number;
      assemblyOffset: [number, number, number];
    }
  | ({ type: "EXPORT_SUCCESS"; requestId: string } & STLExportResult)
  | { type: "ERROR"; requestId: string; message: string; slotId?: string };

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const req = e.data;
  const { requestId } = req;

  try {
    if (req.type === "PREPARE_MANUAL_SPLIT" || req.type === "GENERATE_MANUAL_SPLIT_PARTS") {
      const { snapshot } = req;
      const settings = snapshot.params.manualSplit;
      validateManualSplitSettings(settings);
      if (!settings.enabled || resolveStackableBoxParams(snapshot.params.stackableBox).enabled) {
        throw new Error("请对普通托盘启用拆件打印");
      }
      if (req.type === "PREPARE_MANUAL_SPLIT") {
        const source = snapshot.mode === "grid"
          ? prepareGridTrayCutSource(snapshot.params)
          : prepareCustomTrayCutSource(snapshot.params, buildCustomContouredState(snapshot.params));
        const scene = createManualSplitScene(source, settings.clearance);
        self.postMessage({ type: "MANUAL_SPLIT_SCENE_SUCCESS", requestId, scene } satisfies WorkerResponse);
      } else {
        let scene!: ManualSplitScene;
        const capture = (source: Parameters<typeof createManualSplitScene>[0]) => {
          scene = createManualSplitScene(source, settings.clearance);
        };
        const model = snapshot.mode === "grid"
          ? createTrayModel(snapshot.params, capture)
          : createCustomTrayModel(snapshot.params, buildCustomContouredState(snapshot.params), capture);
        const parts = realizeManualSplitParts(model, scene, settings);
        if (req.forPrint) {
          for (const part of parts) {
            if (part.rotation === null) throw new Error(`零件 ${part.id} 超出打印范围，请继续拆分或修改打印尺寸`);
            part.geometry = orientManualPrintPart(part.geometry, part.rotation);
          }
        }
        self.postMessage({ type: "MANUAL_SPLIT_PARTS_SUCCESS", requestId, parts } satisfies WorkerResponse);
      }
    } else if (req.type === "PLAN_MANUAL_SPLIT_ROUTE") {
      const routes = planManualSplitRoutes(req.region, req.obstacles, req.start, req.end, req.via);
      self.postMessage({ type: "MANUAL_SPLIT_ROUTE_SUCCESS", requestId, routes } satisfies WorkerResponse);
    } else if (req.type === "GENERATE_GRID") {
      const geometry = createTrayModel(req.params);
      const box = resolveStackableBoxParams(req.params.stackableBox);
      if (box.enabled) {
        postBoxPreview(requestId, box, geometry);
      } else {
        await postTrayPreview(requestId, geometry);
      }
    } else if (req.type === "GENERATE_CUSTOM") {
      const contouredState = buildCustomContouredState(req.params);
      // 生成前验证，不能仅依赖按钮禁用；同一快照只规划一次并复用。
      const plan = planCustomTrayConstruction(req.params, contouredState);
      if (plan.bottomHollowing.blocked) {
        throw new Error(
          getBottomHollowingBlockingReason(plan.bottomHollowing) ?? "底部镂空结构不适配",
        );
      }
      const geometry = createCustomTrayModel(req.params, contouredState, undefined, plan);
      const box = resolveStackableBoxParams(req.params.stackableBox);
      if (box.enabled) {
        postBoxPreview(requestId, box, geometry);
      } else {
        const volume = measureVolume(geometry);
        self.postMessage({
          type: "GENERATION_SUCCESS",
          requestId,
          geometry,
          volumeInfo: volume,
        });
      }
    } else if (req.type === "GENERATE_BASE_CONVERTER") {
      const geometry = createBaseConverterModel(req.params);
      const volume = measureVolume(geometry);
      self.postMessage({
        type: "GENERATION_SUCCESS",
        requestId,
        geometry,
        volumeInfo: volume,
      });
    } else if (req.type === "OPTIMIZE_STEPPED") {
      const proposals = generateSteppedOptimizationProposals(req.params, { variantIndex: req.variantIndex });
      self.postMessage({ type: "STEPPED_OPTIMIZATION_SUCCESS", requestId, proposals } satisfies WorkerResponse);
    } else if (req.type === "GENERATE_STEPPED") {
      const contouredState = buildSteppedContouredState(req.params);
      await postTrayPreview(requestId, createSteppedCadTrayModel(req.params, contouredState));
    } else if (req.type === "GENERATE_STEPPED_SPLIT_PARTS") {
      const contouredState = buildSteppedContouredState(req.params);
      const parts: SteppedSplitPartResult<LayerGeometry>[] = [];
      const transfer: Transferable[] = [];
      for (const part of createSteppedCadSplitParts(req.params, contouredState)) {
        const mesh = await prepareLayerMesh(part.geometry);
        if (mesh) transfer.push(mesh.positions.buffer, mesh.normals.buffer);
        parts.push(mesh ? { ...part, geometry: mesh } : part);
      }
      self.postMessage({
        type: "STEPPED_SPLIT_PARTS_SUCCESS", requestId, parts,
      } satisfies WorkerResponse, { transfer });
    } else if (req.type === "GENERATE_STEPPED_OUTLINE_PREVIEW") {
      const startedAt = performance.now();
      const contouredState = buildSteppedContouredState(req.params);
      const outlinePreview = buildSteppedOutlinePreview(
        req.params,
        contouredState,
      );
      self.postMessage({
        type: "STEPPED_OUTLINE_PREVIEW_SUCCESS",
        requestId,
        outlinePreview,
        durationMs: performance.now() - startedAt,
      });
    } else if (req.type === "GENERATE_STORAGE_STEPPED_PART") {
      const part = createStorageSteppedPartModel(req.params, req.partId);
      self.postMessage({
        type: "STORAGE_STEPPED_PART_SUCCESS",
        requestId,
        partId: part.partId,
        geometry: part.geometry,
        volume: part.volume,
        assemblyOffset: part.assemblyOffset,
      } satisfies WorkerResponse);
    } else if (req.type === "EXPORT_STL") {
      const result = await exportStl(req.geometry, req.filename, req.verifyClosed);
      self.postMessage({
        type: "EXPORT_SUCCESS",
        requestId,
        ...result,
      } satisfies WorkerResponse);
    }
  } catch (err: unknown) {
    self.postMessage({
      type: "ERROR",
      requestId,
      message: err instanceof Error ? err.message : "Unknown worker error",
      ...(err instanceof SteppedSplitSlotError && { slotId: err.slotId }),
    });
  }
};

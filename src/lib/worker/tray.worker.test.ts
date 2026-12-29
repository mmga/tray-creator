import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_TRAY_PARAMS } from "@/lib/grid-config";
import { CUSTOM_LAYOUT_DEFAULTS } from "@/lib/custom-config";
import { STEPPED_LAYOUT_DEFAULTS } from "@/lib/stepped-config";
import { BASE_CONVERTER_DEFAULTS } from "@/lib/base-converter-config";

const createTrayModel = vi.fn();
const createCustomTrayModel = vi.fn();
const createBaseConverterModel = vi.fn();
const createSteppedCadTrayModel = vi.fn();
const createSteppedCadSplitParts = vi.fn();
const buildSteppedOutlinePreview = vi.fn();
const createStorageSteppedPartModel = vi.fn();
const measureVolume = vi.fn();
const createStackableBoxLid = vi.fn();
const composeBoxAndLidPreview = vi.fn();
const createBoxSideBySidePreviewSpacing = vi.fn();

vi.mock("../tray-model", () => ({
  createTrayModel,
}));

vi.mock("../custom-tray-model", () => ({
  createCustomTrayModel,
}));

vi.mock("../base-converter-model", () => ({
  createBaseConverterModel,
}));

vi.mock("../stepped-cad-construction", () => ({
  createSteppedCadSplitParts,
  createSteppedCadTrayModel,
}));

vi.mock("../stepped-outline-preview", () => ({
  buildSteppedOutlinePreview,
}));

vi.mock("../storage-stepped-model", () => ({
  createStorageSteppedPartModel,
}));

vi.mock("../stackable-box-model", () => ({
  createStackableBoxLid,
  composeBoxAndLidPreview,
  createBoxSideBySidePreviewSpacing,
}));

vi.mock("@jscad/modeling/src/measurements", () => ({
  measureVolume,
}));

function createWorkerSelf() {
  return {
    onmessage: null as ((event: MessageEvent) => Promise<void>) | null,
    postMessage: vi.fn(),
  };
}

async function loadWorkerModule() {
  vi.resetModules();
  const workerSelf = createWorkerSelf();
  vi.stubGlobal("self", workerSelf);
  await import("./tray.worker");
  return workerSelf;
}

describe("tray worker", () => {
  it("自定义直边请求在 Worker 内构造真实轮廓", async () => {
    const workerSelf = await loadWorkerModule();
    const params = { ...CUSTOM_LAYOUT_DEFAULTS, footprintStyle: "polygonal",
      slots: [{ id: "a", x: 20, y: 20, shape: "circle", width: 25, height: 25, rotation: 0 }] };
    createCustomTrayModel.mockReturnValue({ id: "polygon" });
    await workerSelf.onmessage?.({ data: { type: "GENERATE_CUSTOM", requestId: "polygon", params } } as MessageEvent);
    expect(createCustomTrayModel).toHaveBeenCalledWith(params, expect.objectContaining({
      status: "ready", value: expect.objectContaining({ bodyCount: 1 }),
    }), undefined, expect.objectContaining({
      bottomHollowing: expect.objectContaining({ enabled: false }),
    }));
  });

  it("生成前拒绝不适配的底部镂空结构，不能回退为实心模型", async () => {
    const workerSelf = await loadWorkerModule();
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      baseThickness: 2,
      slots: [{ id: "a", x: 100, y: 100, width: 25, height: 25, rotation: 0, shape: "circle" as const }],
      bottomHollowing: {
        enabled: true, rimWidth: 2, ribWidth: 2, magnetWallThickness: 1,
        magnetDiameter: 5, magnetDepth: 2,
        magnetsBySlotId: { a: [{ id: "m1", offsetX: 0, offsetY: 0 }] },
      },
    };
    await workerSelf.onmessage?.({
      data: { type: "GENERATE_CUSTOM", requestId: "req-hollow-blocked", params },
    } as MessageEvent);
    expect(createCustomTrayModel).not.toHaveBeenCalled();
    expect(workerSelf.postMessage).toHaveBeenCalledWith({
      type: "ERROR",
      requestId: "req-hollow-blocked",
      message: expect.stringContaining("底板厚度"),
    });
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("在建模线程内生成可传回界面的真实阶梯排布建议", async () => {
    const workerSelf = await loadWorkerModule();
    const params = {
      ...STEPPED_LAYOUT_DEFAULTS, footprintStyle: "rectangular",
      slots: [40, 150].map(x => ({
        id: String(x), x, y: 80, width: 25, height: 25, rotation: 0, shape: "circle",
        groupId: STEPPED_LAYOUT_DEFAULTS.groups[0].id,
      })),
    };
    await workerSelf.onmessage?.({
      data: { type: "OPTIMIZE_STEPPED", requestId: "layout", params, variantIndex: 1 },
    } as MessageEvent);
    const message = structuredClone(workerSelf.postMessage.mock.calls[0][0]);
    expect(message).toMatchObject({ type: "STEPPED_OPTIMIZATION_SUCCESS", requestId: "layout" });
    expect(message.proposals[0].params.slots).toHaveLength(2);
    expect(message.proposals[0].metrics.width).toBeLessThan(110);
    expect(params.slots.map(slot => slot.x)).toEqual([40, 150]);
  });

  it("同一参数轮换只排布一次，改动后重新搜索，只保留最近一轮", async () => {
    const worker = await loadWorkerModule();
    const pack = vi.spyOn(await import("../stepped-optimize-shelf-packer"), "packSlotsIntoShelves");
    const trim = vi.spyOn(await import("../stepped-layout-slot-actions"), "trimSteppedBaseplate");
    const params = {
      ...STEPPED_LAYOUT_DEFAULTS, footprintStyle: "rectangular", spacing: 3,
      slots: [25, 32, 40, 50, 60, 25].map((width, i) => ({
        id: String(i), x: 20 + i * 30, y: 60, width, height: width, rotation: 0, shape: "circle",
        slotWidth: width + 0.6, groupId: STEPPED_LAYOUT_DEFAULTS.groups[0].id,
      })),
    };
    async function run(variantIndex: number, spacing = 3) {
      await worker.onmessage?.({ data: {
        type: "OPTIMIZE_STEPPED", requestId: String(variantIndex), params: structuredClone({ ...params, spacing }), variantIndex,
      } } as MessageEvent);
      const message = structuredClone(worker.postMessage.mock.calls.at(-1)![0]);
      expect(message.type).toBe("STEPPED_OPTIMIZATION_SUCCESS");
      return message.proposals[0];
    }
    try {
      const first = await run(0);
      expect(pack).toHaveBeenCalled();
      expect(trim).toHaveBeenCalledTimes(1);
      pack.mockClear();
      const next = await run(1);
      expect(first.variantIndex).toBe(0);
      expect(first.variantCount).toBeGreaterThan(1);
      expect(next).toMatchObject({ variantIndex: 1, variantCount: first.variantCount });
      expect(next.params.slots).not.toEqual(first.params.slots);
      expect(await run(first.variantCount)).toEqual(first);
      expect(pack).not.toHaveBeenCalled();
      expect(trim).toHaveBeenCalledTimes(2);
      const changed = await run(0, 5);
      expect(changed.params.spacing).toBe(5);
      expect(changed.params.slots).not.toEqual(first.params.slots);
      expect(pack).toHaveBeenCalled();
      pack.mockClear();
      expect(await run(0)).toEqual(first);
      expect(pack).toHaveBeenCalled();
    } finally {
      pack.mockRestore();
      trim.mockRestore();
    }
  });

  it("posts generation success for grid requests", async () => {
    const workerSelf = await loadWorkerModule();
    const geometry = { id: "grid-geom" };
    createTrayModel.mockReturnValue(geometry);
    measureVolume.mockReturnValue(123.4);

    await workerSelf.onmessage?.({
      data: {
        type: "GENERATE_GRID",
        requestId: "req-grid",
        params: DEFAULT_TRAY_PARAMS,
      },
    } as MessageEvent);

    expect(createTrayModel).toHaveBeenCalledWith(DEFAULT_TRAY_PARAMS);
    expect(measureVolume).toHaveBeenCalledWith(geometry);
    expect(workerSelf.postMessage).toHaveBeenCalledWith({
      type: "GENERATION_SUCCESS",
      requestId: "req-grid",
      geometry,
      volumeInfo: 123.4,
    });
  });

  it.each([
    { type: "GENERATE_GRID", params: DEFAULT_TRAY_PARAMS, create: createTrayModel },
    { type: "GENERATE_CUSTOM", params: CUSTOM_LAYOUT_DEFAULTS, create: createCustomTrayModel },
    { type: "GENERATE_STEPPED", params: STEPPED_LAYOUT_DEFAULTS, create: createSteppedCadTrayModel },
  ])("$type 分层网格传回预览缓冲区和与常规导出一致的闭合 STL", async ({ type, params, create }) => {
    const workerSelf = await loadWorkerModule();
    const { primitives } = await import("@jscad/modeling");
    const { exportStl } = await import("../stl-export");
    const { jscadToThreeGeometry } = await import("../jscad-to-three");
    const source = Object.assign(primitives.cylinder({ segments: 24 }), { isLayerMesh: true });
    create.mockReturnValue(source);
    measureVolume.mockReturnValue(12);
    await workerSelf.onmessage?.({
      data: { type, requestId: "layer", params },
    } as MessageEvent);

    const [response, options] = workerSelf.postMessage.mock.lastCall!;
    expect(response).toMatchObject({ type: "LAYER_MESH_SUCCESS", requestId: "layer", volumeInfo: 12 });
    const { positions, normals, stl } = response.geometry;
    expect(options.transfer).toEqual([positions.buffer, normals.buffer]);
    const expected = jscadToThreeGeometry(source);
    const preview = jscadToThreeGeometry(response.geometry);
    for (const name of ["position", "normal"]) {
      expect(preview.getAttribute(name).array).toBe(name === "position" ? positions : normals);
      expect(preview.getAttribute(name).array).toEqual(expected.getAttribute(name).array);
    }
    const { blob } = await exportStl(source, "layer.stl", true);
    expect(new Uint8Array(await stl.arrayBuffer())).toEqual(new Uint8Array(await blob.arrayBuffer()));
  });

  it("开口分层网格继续返回原几何供导出重试，不能缓存未通过检查的 STL", async () => {
    const workerSelf = await loadWorkerModule();
    const { primitives } = await import("@jscad/modeling");
    const geometry = Object.assign(primitives.cuboid(), { isLayerMesh: true });
    geometry.polygons.pop();
    createTrayModel.mockReturnValue(geometry);
    measureVolume.mockReturnValue(1);
    await workerSelf.onmessage?.({
      data: { type: "GENERATE_GRID", requestId: "open", params: DEFAULT_TRAY_PARAMS },
    } as MessageEvent);
    expect(workerSelf.postMessage).toHaveBeenCalledWith({
      type: "GENERATION_SUCCESS", requestId: "open", geometry, volumeInfo: 1,
    });
  });

  it("盒体响应同时保留原始打印件和旁置预览缓冲区", async () => {
    const workerSelf = await loadWorkerModule();
    const geometry = { id: "grid-geom" };
    const lid = { id: "lid-geom" };
    const { primitives } = await import("@jscad/modeling");
    const preview = primitives.cuboid();
    createTrayModel.mockReturnValue(geometry);
    createStackableBoxLid.mockReturnValue(lid);
    createBoxSideBySidePreviewSpacing.mockReturnValue(60);
    composeBoxAndLidPreview.mockReturnValue(preview);
    measureVolume.mockReturnValueOnce(100).mockReturnValueOnce(20);

    const boxParams = {
      ...DEFAULT_TRAY_PARAMS,
      stackableBox: {
        ...DEFAULT_TRAY_PARAMS.stackableBox!,
        enabled: true,
        outerWidth: 200,
        outerDepth: 150,
        outerHeight: 50,
      },
    };

    await workerSelf.onmessage?.({
      data: { type: "GENERATE_GRID", requestId: "req-box", params: boxParams },
    } as MessageEvent);

    expect(createStackableBoxLid).toHaveBeenCalled();
    expect(composeBoxAndLidPreview).toHaveBeenCalledWith(geometry, lid, 60);
    const [result, options] = workerSelf.postMessage.mock.lastCall!;
    expect(result).toMatchObject({
      type: "BOX_PARTS_SUCCESS", requestId: "req-box", bodyVolume: 100, lidVolume: 20,
      geometry: { body: geometry, lid },
    });
    expect(result.geometry.positions).toHaveLength(12 * 9);
    expect(options.transfer).toEqual([result.geometry.positions.buffer, result.geometry.normals.buffer]);
  });

  it("posts generation success for base converter requests", async () => {
    const workerSelf = await loadWorkerModule();
    const geometry = { id: "base-converter-geom" };
    createBaseConverterModel.mockReturnValue(geometry);
    measureVolume.mockReturnValue(45.6);

    await workerSelf.onmessage?.({
      data: {
        type: "GENERATE_BASE_CONVERTER",
        requestId: "req-base-converter",
        params: BASE_CONVERTER_DEFAULTS,
      },
    } as MessageEvent);

    expect(createBaseConverterModel).toHaveBeenCalledWith(
      BASE_CONVERTER_DEFAULTS,
    );
    expect(workerSelf.postMessage).toHaveBeenCalledWith({
      type: "GENERATION_SUCCESS",
      requestId: "req-base-converter",
      geometry,
      volumeInfo: 45.6,
    });
  });

  it("posts stepped generation success without debug logging", async () => {
    const workerSelf = await loadWorkerModule();
    const geometry = { id: "stepped-geom" };
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    createSteppedCadTrayModel.mockReturnValue(geometry);
    measureVolume.mockReturnValue(88);

    await workerSelf.onmessage?.({
      data: {
        type: "GENERATE_STEPPED",
        requestId: "req-stepped",
        params: {
          ...STEPPED_LAYOUT_DEFAULTS,
          debugOrientation: true,
        },
      },
    } as MessageEvent);

    expect(createSteppedCadTrayModel).toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(workerSelf.postMessage).toHaveBeenCalledWith({
      type: "GENERATION_SUCCESS",
      requestId: "req-stepped",
      geometry,
      volumeInfo: 88,
    });
  });

  it("uses the CAD height-band backend for stepped requests", async () => {
    const workerSelf = await loadWorkerModule();
    const geometry = { id: "stepped-cad-geom" };
    createSteppedCadTrayModel.mockReturnValue(geometry);
    measureVolume.mockReturnValue(66);

    await workerSelf.onmessage?.({
      data: {
        type: "GENERATE_STEPPED",
        requestId: "req-stepped-cad",
        params: STEPPED_LAYOUT_DEFAULTS,
      },
    } as MessageEvent);

    expect(createSteppedCadTrayModel).toHaveBeenCalledWith(
      STEPPED_LAYOUT_DEFAULTS,
      expect.objectContaining({ status: "ready" }),
    );
    expect(workerSelf.postMessage).toHaveBeenCalledWith({
      type: "GENERATION_SUCCESS",
      requestId: "req-stepped-cad",
      geometry,
      volumeInfo: 66,
    });
  });

  it("posts outline preview timing for stepped preview requests", async () => {
    const workerSelf = await loadWorkerModule();
    const preview = [{ key: "group-a", points: [] }];
    buildSteppedOutlinePreview.mockReturnValue(preview);
    const nowSpy = vi.spyOn(performance, "now");
    nowSpy.mockReturnValueOnce(10).mockReturnValueOnce(17.5);

    await workerSelf.onmessage?.({
      data: {
        type: "GENERATE_STEPPED_OUTLINE_PREVIEW",
        requestId: "req-preview",
        params: STEPPED_LAYOUT_DEFAULTS,
      },
    } as MessageEvent);

    expect(buildSteppedOutlinePreview).toHaveBeenCalledWith(
      STEPPED_LAYOUT_DEFAULTS,
      expect.objectContaining({ status: "ready" }),
    );
    expect(workerSelf.postMessage).toHaveBeenCalledWith({
      type: "STEPPED_OUTLINE_PREVIEW_SUCCESS",
      requestId: "req-preview",
      outlinePreview: preview,
      durationMs: 7.5,
    });
  });

  it("收纳托盘的闭合分层网格只传一次，打印坐标与装配位移分开保留", async () => {
    const workerSelf = await loadWorkerModule();
    const { primitives } = await import("@jscad/modeling");
    const geometry = Object.assign(primitives.cuboid(), { isLayerMesh: true });
    const part = { partId: "tray-2", volume: 8, assemblyOffset: [0, -40, 24] };
    createStorageSteppedPartModel.mockReturnValue({ ...part, geometry });
    await workerSelf.onmessage?.({
      data: { type: "GENERATE_STORAGE_STEPPED_PART", requestId: "tray", params: {}, partId: part.partId },
    } as MessageEvent);

    const [response, options] = workerSelf.postMessage.mock.lastCall!;
    expect(response).toMatchObject({ type: "STORAGE_STEPPED_PART_SUCCESS", requestId: "tray", ...part });
    const { positions, normals, stl } = response.geometry;
    expect(stl).toBeInstanceOf(Blob);
    expect(options.transfer).toEqual([positions.buffer, normals.buffer]);
    expect(Math.min(...positions)).toBe(-1);
    expect(Math.max(...positions)).toBe(1);
  });

  it("posts storage stepped part geometry with assembly offset", async () => {
    const workerSelf = await loadWorkerModule();
    const geometry = { id: "storage-body" };
    createStorageSteppedPartModel.mockReturnValue({
      partId: "body",
      geometry,
      volume: 456.7,
      assemblyOffset: [0, 0, 0],
    });
    const params = { interfaceVersion: 1 } as never;

    await workerSelf.onmessage?.({
      data: {
        type: "GENERATE_STORAGE_STEPPED_PART",
        requestId: "req-storage",
        params,
        partId: "body",
      },
    } as MessageEvent);

    expect(createStorageSteppedPartModel).toHaveBeenCalledWith(params, "body");
    expect(workerSelf.postMessage).toHaveBeenCalledWith({
      type: "STORAGE_STEPPED_PART_SUCCESS",
      requestId: "req-storage",
      partId: "body",
      geometry,
      volume: 456.7,
      assemblyOffset: [0, 0, 0],
    });
  });

  it("阶梯拆件只传输闭合件的缓冲区，开口件保留原几何供重试", async () => {
    const workerSelf = await loadWorkerModule();
    const { primitives } = await import("@jscad/modeling");
    const closed = Object.assign(primitives.cuboid(), { isLayerMesh: true });
    const open = Object.assign(primitives.cuboid(), { isLayerMesh: true });
    open.polygons.pop();
    createSteppedCadSplitParts.mockReturnValue([{ index: 0, geometry: closed }, { index: 1, geometry: open }]);
    await workerSelf.onmessage?.({
      data: { type: "GENERATE_STEPPED_SPLIT_PARTS", requestId: "mixed", params: STEPPED_LAYOUT_DEFAULTS },
    } as MessageEvent);
    const [response, options] = workerSelf.postMessage.mock.lastCall!;
    const { positions, normals, stl } = response.parts[0].geometry;
    expect(stl.size).toBe(84 + 12 * 50);
    expect(options.transfer).toEqual([positions.buffer, normals.buffer]);
    expect(response.parts[1].geometry).toBe(open);
  });

  it("posts stepped split parts for split preview requests", async () => {
    const workerSelf = await loadWorkerModule();
    const parts = [
      {
        index: 0,
        filenameLabel: "part_01_cad_low",
        label: "低组",
        fromHeight: 0,
        toHeight: 10,
        geometry: { id: "cad-split-geom" },
      },
    ];
    createSteppedCadSplitParts.mockReturnValue(parts);

    await workerSelf.onmessage?.({
      data: {
        type: "GENERATE_STEPPED_SPLIT_PARTS",
        requestId: "req-cad-split",
        params: STEPPED_LAYOUT_DEFAULTS,
      },
    } as MessageEvent);

    expect(createSteppedCadSplitParts).toHaveBeenCalledWith(
      STEPPED_LAYOUT_DEFAULTS,
      expect.objectContaining({ status: "ready" }),
    );
    expect(workerSelf.postMessage).toHaveBeenCalledWith({
      type: "STEPPED_SPLIT_PARTS_SUCCESS",
      requestId: "req-cad-split",
      parts,
    }, { transfer: [] });

    const { SteppedSplitSlotError } = await import("../model-ports");
    createSteppedCadSplitParts.mockImplementationOnce(() => { throw new SteppedSplitSlotError("slot-7", "装配干涉"); });
    await workerSelf.onmessage?.({
      data: { type: "GENERATE_STEPPED_SPLIT_PARTS", requestId: "bad-split", params: STEPPED_LAYOUT_DEFAULTS },
    } as MessageEvent);
    expect(workerSelf.postMessage).toHaveBeenLastCalledWith({
      type: "ERROR", requestId: "bad-split", message: "装配干涉", slotId: "slot-7",
    });
  });

  it("闭合方块与原二进制 STL 逐字节一致，空几何返回明确错误", async () => {
    const workerSelf = await loadWorkerModule();
    const { geometries, primitives } = await import("@jscad/modeling");
    const { default: serializer } = await import("@jscad/stl-serializer");
    const geometry = primitives.cuboid();
    const expected = new Blob(serializer.serialize({ binary: true }, geometry));

    await workerSelf.onmessage?.({
      data: {
        type: "EXPORT_STL",
        requestId: "req-export",
        geometry,
        filename: "tray.stl",
      },
    } as MessageEvent);

    expect(workerSelf.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "EXPORT_SUCCESS",
        requestId: "req-export",
        filename: "tray.stl",
        blob: expect.any(Blob),
      }),
    );

    const { blob, meshWarning } = workerSelf.postMessage.mock.lastCall![0];
    expect(meshWarning).toBeUndefined();
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array(await expected.arrayBuffer()));

    await workerSelf.onmessage?.({
      data: { type: "EXPORT_STL", geometry: geometries.geom3.create(), requestId: "empty", filename: "empty.stl" },
    } as MessageEvent);
    expect(workerSelf.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({
      type: "ERROR", requestId: "empty", message: expect.stringContaining("没有可导出的三角面"),
    }));
  });

  it("posts structured errors for thrown failures", async () => {
    const workerSelf = await loadWorkerModule();
    createCustomTrayModel.mockImplementation(() => {
      throw new Error("custom failed");
    });

    await workerSelf.onmessage?.({
      data: {
        type: "GENERATE_CUSTOM",
        requestId: "req-custom",
        params: CUSTOM_LAYOUT_DEFAULTS,
      },
    } as MessageEvent);

    expect(workerSelf.postMessage).toHaveBeenCalledWith({
      type: "ERROR",
      requestId: "req-custom",
      message: "custom failed",
    });
  });
});

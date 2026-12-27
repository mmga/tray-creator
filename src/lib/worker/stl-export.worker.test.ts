import { expect, it, vi } from "vitest";
import { geometries } from "@jscad/modeling";
import { CUSTOM_LAYOUT_DEFAULTS } from "../custom-config";
import { closeStlMesh } from "../stl-export";
import { createFreeSlotInstance } from "../slot-instance-factory";
import type { WorkerRequest, WorkerResponse } from "./tray.worker";

async function checkClosed(blob: Blob) {
  const view = new DataView(await blob.arrayBuffer());
  const count = view.getUint32(80, true);
  expect(count).toBeGreaterThan(0);
  expect(view.byteLength).toBe(84 + 50 * count);
  const edges = new Set<string>();
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    const vertices = [0, 1, 2].map(j => [0, 1, 2].map(k => {
      const x = view.getFloat32(84 + 50 * i + 12 + j * 12 + k * 4, true);
      low[k] = Math.min(low[k], x);
      high[k] = Math.max(high[k], x);
      return x;
    }).join(","));
    vertices.forEach((a, j) => edges.add(a + "/" + vertices[(j + 1) % 3]));
  }
  expect(edges.size).toBe(3 * count);
  expect([...edges].filter(key => !edges.has(key.split("/").reverse().join("/")))).toHaveLength(0);
  return high.map((x, i) => x - low[i]);
}

it("真实 Worker 整件导出为圆槽与椭圆槽补齐顶面接缝，不改变外形", async () => {
  const postMessage = vi.fn<(message: WorkerResponse) => void>();
  const worker = { postMessage, onmessage: null as null | ((event: MessageEvent<WorkerRequest>) => Promise<void>) };
  vi.stubGlobal("self", worker);
  try {
    await import("./tray.worker");
    async function send(data: WorkerRequest) {
      await worker.onmessage!(new MessageEvent("message", { data }));
      return postMessage.mock.lastCall![0];
    }
    const params = {
      ...CUSTOM_LAYOUT_DEFAULTS,
      slots: [
        createFreeSlotInstance({ id: "a", x: 130, y: 130, width: 60, height: 35.5, ellipseConfig: { profileExponent: 2.05 } }),
        createFreeSlotInstance({ id: "b", x: 178, y: 130, width: 25 }),
      ],
    };
    const model = await send({ type: "GENERATE_CUSTOM", params, requestId: "model" });
    if (model.type !== "GENERATION_SUCCESS") throw new Error(JSON.stringify(model));
    const result = await send({ type: "EXPORT_STL", requestId: "whole", filename: "mixed.stl", geometry: model.geometry });
    if (result.type !== "EXPORT_SUCCESS") throw new Error(JSON.stringify(result));
    expect(result.meshWarning).toBeUndefined();
    const size = await checkClosed(result.blob);
    [101, 45.9, 6].forEach((n, i) => expect(size[i]).toBeCloseTo(n, 2));

    // 默认 0.01 mm 吸附会把斜边的中间点推离直线约 0.00485 mm，超过接缝容差。
    const [a, b, c, d, p]: [number, number, number][] = [[0, 0, 0], [1200, 300, 0], [0, 900, 0], [0, 0, 900], [148.14, 37.035, 0]];
    const large = geometries.geom3.fromPoints([[a, p, c], [p, b, c], [a, d, b], [b, d, c], [c, d, a]]);
    const retry = await send({ type: "EXPORT_STL", requestId: "large", filename: "large.stl", geometry: large, verifyClosed: true });
    if (retry.type !== "EXPORT_SUCCESS") throw new Error(JSON.stringify(retry));
    expect(await checkClosed(retry.blob)).toEqual([1200, 900, 900]);
  } finally {
    vi.unstubAllGlobals();
  }
});

function tetrahedra(copies: number, offset: number) {
  // 四面体有一条边在其中一个相邻面上分为两段，每份产生三条未配对边。
  const vertices = [[0, 0, 0], [2, 0, 0], [0, 2, 0], [0, 0, 2], [1, offset, 0]];
  const faces = [[0, 4, 2], [4, 1, 2], [0, 3, 1], [1, 3, 2], [2, 3, 0]];
  const data = new DataView(new ArrayBuffer(84 + 50 * copies * faces.length));
  data.setUint32(80, copies * faces.length, true);
  for (let i = 0; i < copies; i++) {
    faces.forEach((face, j) => face.forEach((v, k) => vertices[v].forEach((x, axis) =>
      data.setFloat32(84 + 50 * (i * faces.length + j) + 12 + 12 * k + 4 * axis, x + (axis ? 0 : i * 3), true),
    )));
  }
  return new Blob([data.buffer], { type: "application/sla" });
}

it("超过 4096 条待配对边时仍可按原容差闭合，已闭合的文件保持原样", async () => {
  const repaired = await closeStlMesh(tetrahedra(1400, 0.0004));
  expect(repaired).not.toBeNull();
  await checkClosed(repaired!);
  expect(await closeStlMesh(repaired!)).toBe(repaired);
});

it("不填补超出接缝容差的缺口", async () => {
  expect(await closeStlMesh(tetrahedra(2, 0.004))).toBeNull();
});

it("拒绝补缝后翻转的薄三角面", async () => {
  const view = new DataView(await tetrahedra(1, 0).arrayBuffer());
  for (let i = 0; i < 5; i++) {
    for (let j = 0; j < 3; j++) {
      const start = 84 + 50 * i + 12 + j * 12;
      if (view.getFloat32(start + 8, true) === 2) view.setFloat32(start + 8, 0.001, true);
      if (view.getFloat32(start, true) === 1) view.setFloat32(start + 8, 0.0025, true);
    }
  }
  expect(await closeStlMesh(new Blob([view]))).toBeNull();
});

it("移除完全共线的零面积面，仍要求剩余部分闭合", async () => {
  const raw = new Uint8Array(await tetrahedra(1, 0).arrayBuffer());
  const data = new Uint8Array(raw.length + 50);
  data.set(raw);
  const view = new DataView(data.buffer);
  view.setUint32(80, 6, true);
  for (let i = 0; i < 3; i++) view.setFloat32(raw.length + 12 + 12 * i, 10 + i, true);
  const result = await closeStlMesh(new Blob([data]));
  expect(result).not.toBeNull();
  expect(await checkClosed(result!)).toEqual([2, 2, 2]);
  expect(await closeStlMesh(new Blob([new Uint8Array(84 + 50)]))).toBeNull();
});

import { expect, it, vi } from "vitest";
import { geometries, primitives } from "@jscad/modeling";
import { CUSTOM_LAYOUT_DEFAULTS } from "../custom-config";
import { closeStlMesh, exportStl } from "../stl-export";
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
  } finally {
    vi.unstubAllGlobals();
  }
});

it("拒绝整体反向的闭合网格，保留封闭空腔的反向内壁", async () => {
  const outside = primitives.cuboid({ size: [10, 10, 10] });
  const cavity = geometries.geom3.invert(primitives.cuboid());
  const hollow = geometries.geom3.create([...outside.polygons, ...cavity.polygons]);
  const inward = geometries.geom3.invert(hollow);
  await expect(exportStl(hollow, "hollow.stl", true)).resolves.toHaveProperty("blob");
  await expect(exportStl(inward, "inward.stl", true)).rejects.toThrow(/朝向/);
  expect((await exportStl(inward, "inward.stl")).meshWarning).toBe(true);
});

it("大模型重试时保持斜边和五边形中心点精度，仍拒绝超出容差的缺口", async () => {
  // 默认 0.01 mm 吸附会把斜边的中间点推离直线约 0.00485 mm，超过接缝容差。
  const [a, b, c, d, p]: [number, number, number][] = [[0, 0, 0], [1200, 300, 0], [0, 900, 0], [0, 0, 900], [148.14, 37.035, 0]];
  // 五边形底面需要新增中心点，其高度不应被模型默认的粗网格吸附。
  const base = [[1000, 700], [1000, 710], [1010, 720], [1020, 710], [1020, 700]]
    .map(([x, y]): [number, number, number] => [x, y, 1.234]);
  const tip: [number, number, number] = [1010, 710, 10];
  const large = geometries.geom3.fromPoints([
    [a, c, p], [p, c, b], [a, b, d], [b, c, d], [c, a, d],
    base, ...base.map((v, i) => [base[(i + 1) % base.length], v, tip]),
  ]);
  const retry = await exportStl(large, "large.stl", true);
  expect(await checkClosed(retry.blob)).toEqual([1200, 900, 900]);
  const view = new DataView(await retry.blob.arrayBuffer());
  const heights = new Set<number>();
  for (let i = 84; i < view.byteLength; i += 50) {
    for (let z = i + 20; z <= i + 44; z += 12) heights.add(view.getFloat32(z, true));
  }
  expect([...heights].filter(z => z > 1 && z < 2)).toEqual([Math.fround(1.234)]);

  const gap: [number, number, number] = [148.14, 37.044, 0];
  const broken = geometries.geom3.fromPoints([[a, c, gap], [gap, c, b], [a, b, d], [b, c, d], [c, a, d]]);
  await expect(exportStl(broken, "broken.stl", true)).rejects.toThrow("STL 网格未闭合");

  // 粗网格会将 37.004 抹成 37，不能把超出容差的开边误判为已闭合。
  const hidden: [number, number, number] = [148, 37.004, 0];
  const masked = geometries.geom3.fromPoints([[a, c, hidden], [hidden, c, b], [a, b, d], [b, c, d], [c, a, d]]);
  await expect(exportStl(masked, "masked.stl", true)).rejects.toThrow("STL 网格未闭合");
  expect(await exportStl(masked, "masked.stl")).toMatchObject({ filename: "masked.stl", meshWarning: true });
});

function tetrahedra(copies: number, offset: number) {
  // 四面体有一条边在其中一个相邻面上分为两段，每份产生三条未配对边。
  const vertices = [[0, 0, 0], [2, 0, 0], [0, 2, 0], [0, 0, 2], [1, offset, 0]];
  const faces = [[0, 2, 4], [4, 2, 1], [0, 1, 3], [1, 2, 3], [2, 0, 3]];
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

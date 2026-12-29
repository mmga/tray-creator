import { booleans, measurements } from "@jscad/modeling";
import { expect, it } from "vitest";
import { DEFAULT_TRAY_PARAMS } from "./grid-config";
import { subtractCutters } from "./model-utils";
import { createTrayModel, prepareGridTrayCutSource } from "./tray-model";

it("5×5 网格同一工序批量开槽比逐槽切削更快", { timeout: 30_000 }, () => {
  const params = { ...DEFAULT_TRAY_PARAMS, rows: 5, columns: 5 };
  function measure(batch: boolean) {
    const { body, grooves } = prepareGridTrayCutSource(params);
    const start = performance.now();
    const tray = batch ? subtractCutters(body, grooves) : booleans.subtract(body, ...grooves);
    const ms = performance.now() - start;
    return { ms, volume: measurements.measureVolume(tray) };
  }
  expect(measure(true).volume).toBeCloseTo(measure(false).volume, 4);
  const sequential: number[] = [], batched: number[] = [];
  for (let i = 0; i < 5; i++) {
    for (const batch of [i % 2 === 0, i % 2 !== 0]) {
      (batch ? batched : sequential).push(measure(batch).ms);
    }
  }
  const before = sequential.sort((a, b) => a - b)[2];
  const after = batched.sort((a, b) => a - b)[2];
  console.info(`5×5 网格开槽中位耗时，逐槽 ${before.toFixed(1)} ms，批量 ${after.toFixed(1)} ms`);
  expect(after).toBeLessThan(before);
});

it("5×4 网格的 80 个桩孔按槽构面，体积与拆件切削相符且建模更快", { timeout: 30_000 }, () => {
  const holes = [-5, 5].flatMap(x => [-5, 5].map(y => ({ id: `${x},${y}`, offsetX: x, offsetY: y })));
  const params = {
    ...DEFAULT_TRAY_PARAMS, rows: 4, columns: 5, slotDiameter: 25.4, spacing: 3,
    baseHoleStructure: "magnet-post-hole" as const,
    magnetPostHoles: {
      schemaVersion: 1 as const, defaultPattern: { diameter: 4, depth: 1.5, holes }, overridesByTargetId: {},
    },
  };
  function measure(split: boolean) {
    const start = performance.now();
    const model = createTrayModel(params, split ? () => {} : undefined);
    return { ms: performance.now() - start, volume: measurements.measureVolume(model) };
  }
  expect(Math.abs(measure(false).volume / measure(true).volume - 1)).toBeLessThan(1e-5);
  const cuts: number[] = [], cells: number[] = [];
  for (let i = 0; i < 5; i++) {
    for (const split of [i % 2 === 0, i % 2 !== 0]) (split ? cuts : cells).push(measure(split).ms);
  }
  const before = cuts.sort((a, b) => a - b)[2], after = cells.sort((a, b) => a - b)[2];
  console.info(`80 孔网格建模中位耗时，切削 ${before.toFixed(1)} ms，按槽构面 ${after.toFixed(1)} ms`);
  expect(after).toBeLessThan(before);
});

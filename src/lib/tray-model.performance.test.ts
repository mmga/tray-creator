import { booleans, measurements } from "@jscad/modeling";
import { expect, it } from "vitest";
import { DEFAULT_TRAY_PARAMS } from "./grid-config";
import { subtractCutters } from "./model-utils";
import { prepareGridTrayCutSource } from "./tray-model";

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

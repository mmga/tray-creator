import { expect, it } from "vitest";
import stl from "@jscad/stl-serializer";
import { exportSTEP } from "replicad";
import fixture from "@/test/fixtures/contoured-ellipse-hollowing.json";
import type { CustomLayoutParams } from "@/types/custom-tray";
import { buildCustomContouredState } from "./custom-contoured-footprint";
import { createCustomTrayModel } from "./custom-tray-model";
import { closeManualSplitStl } from "./manual-split-stl";
import { loadStepKernel } from "./step/step-kernel";
import { prepareStepConstruction, realizeStepTray, validateStepSolid } from "./step/step-realization";

const params = fixture as CustomLayoutParams;

it.each([20, 40, 60, 100, 150])("四个椭圆在 %i mm 平滑半径下共同形成无折返的轮廓", smoothingRadius => {
  const state = buildCustomContouredState({ ...params, smoothingRadius });
  expect(state.status).toBe("ready");
  if (state.status !== "ready") throw new Error("轮廓构造失败");
  expect(state.value.bodyCount).toBe(1);
  expect(state.value.bounds!.maxY - state.value.bounds!.minY).toBeCloseTo(100.6, 0);
  const ring = state.value.bodies[0].outerOutline;
  for (const [i, p] of ring.entries()) {
    const a = ring.at(i - 1)!, b = ring[(i + 1) % ring.length];
    const dx = p.x - a.x, dy = p.y - a.y, ex = b.x - p.x, ey = b.y - p.y;
    expect(Math.abs(Math.atan2(dx * ey - dy * ex, dx * ex + dy * ey))).toBeLessThan(Math.PI / 8);
  }
});

it("保留主动断连并按实体关联槽位", () => {
  const separated = { ...params, disconnectDistance: 1, slots: params.slots.map((slot, i) => ({
    ...slot, x: slot.x + (i > 1 ? 180 : 0),
  })) };
  const state = buildCustomContouredState(separated);
  expect(state.status).toBe("ready");
  if (state.status !== "ready") return;
  expect(state.value.bodyCount).toBe(2);
  expect(state.value.bodies.map(body => body.slotIds)).toEqual([["slot-1", "slot-2"], ["slot-3", "slot-4"]]);
});

it("近相切且零边距的椭圆保留实际槽形", () => {
  const slots = params.slots.slice(0, 2).map((slot, i) => ({ ...slot, x: 50 + i * 52.61 }));
  const state = buildCustomContouredState({ ...params, slots, spacing: 0, smoothingRadius: 20 });
  expect(state.status).toBe("ready");
  if (state.status !== "ready") return;
  for (const slot of slots) expect(state.value.containsExpandedCircle(slot.x, slot.y, 26.29)).toBe(true);
});

it("保持 60 mm 平滑半径导出样件的镂空实体", async () => {
  const state = buildCustomContouredState(params);
  if (state.status !== "ready") throw new Error("轮廓构造失败");
  const ring = state.value.bodies[0].outerOutline;
  // 该样件的弧面沿一圈连续相接，旧轮廓最长弦约 2.76 mm。
  const maxChordLength = Math.max(...ring.map((point, i) => {
    const next = ring[(i + 1) % ring.length];
    return Math.hypot(next.x - point.x, next.y - point.y);
  }));
  expect(maxChordLength).toBeLessThan(1.7);
  const shape = createCustomTrayModel(params, state);
  const binary = new Blob(stl.serialize({ binary: true }, shape));
  expect(await closeManualSplitStl(binary)).not.toBeNull();
  await loadStepKernel();
  const solid = realizeStepTray(prepareStepConstruction({ mode: "custom", params }));
  try {
    expect(validateStepSolid(solid, "四槽镂空样件").solidCount).toBe(1);
    const step = exportSTEP([{ shape: solid, name: "tray_custom" }], { unit: "MM", modelUnit: "MM" });
    expect((await step.text()).startsWith("ISO-10303-21;")).toBe(true);
  } finally {
    solid.delete();
  }
}, 60_000);

import { expect, it } from "vitest";
import { prepareFlatMagnetHoleApplication } from "./flat-magnet-hole-application";
import { DEFAULT_TRAY_PARAMS } from "./grid-config";
import { CUSTOM_LAYOUT_DEFAULTS } from "./custom-config";
import { getBottomHollowingConfig } from "./custom-bottom-hollowing";

const snapshot = { mode: "grid" as const, params: {
  ...DEFAULT_TRAY_PARAMS, rows: 1, columns: 2, baseHoleStructure: "magnetic-base-hole" as const,
} };
const pattern = { diameter: 5, depth: 2, holes: [{ id: "offset", offsetX: 4, offsetY: 0 }] };

it("清空保留各自规格和磁吸孔，恢复默认按实际非零孔确认启用，重复操作不提交", () => {
  const zero = { ...pattern, diameter: 4, holes: [] };
  const original = { ...snapshot, params: { ...snapshot.params, magnetPostHoles: {
    schemaVersion: 1 as const,
    defaultPattern: pattern,
    overridesByTargetId: { "grid-0-0": { ...pattern, diameter: 4 } },
  } } };
  const clear = { operation: "clear" as const, targetIds: ["grid-0-0"] };
  const cleared = prepareFlatMagnetHoleApplication(original, clear);
  if (cleared.status !== "ready") throw new Error(cleared.status);
  expect(cleared.candidate.params.baseHoleStructure).toBe("magnetic-base-hole");
  expect(cleared.candidate.params.magnetPostHoles?.overridesByTargetId).toEqual({ "grid-0-0": zero });
  expect(prepareFlatMagnetHoleApplication(cleared.candidate, clear)).toEqual(cleared);
  const restore = { operation: "restore" as const, targetIds: clear.targetIds };
  expect(prepareFlatMagnetHoleApplication(cleared.candidate, restore)).toEqual({
    status: "confirm", otherHoleCount: 1, replacesMagneticBaseHoles: true,
  });
  const restored = prepareFlatMagnetHoleApplication(cleared.candidate, { ...restore, confirmActivation: true });
  if (restored.status !== "ready") throw new Error(restored.status);
  expect(restored.candidate.params.baseHoleStructure).toBe("magnet-post-hole");
  expect(restored.candidate.params.magnetPostHoles).toEqual({
    schemaVersion: 1, defaultPattern: pattern, overridesByTargetId: {},
  });
  const repeated = prepareFlatMagnetHoleApplication(restored.candidate, restore);
  expect(repeated.status === "ready" && repeated.candidate).toBe(restored.candidate);
  expect(prepareFlatMagnetHoleApplication(original, { ...restore, targetIds: ["missing"] }).status).toBe("invalid");
  const emptyDefault = prepareFlatMagnetHoleApplication({ ...original, params: {
    ...original.params, magnetPostHoles: { ...original.params.magnetPostHoles, defaultPattern: zero },
  } }, restore);
  expect(emptyDefault).toMatchObject({ status: "ready", candidate: { params: {
    baseHoleStructure: "magnetic-base-hole", magnetPostHoles: { overridesByTargetId: {} },
  } } });
});

it("镂空清空和恢复只作用于本结构，不激活普通底板", () => {
  const ordinary = { schemaVersion: 1 as const, defaultPattern: pattern, overridesByTargetId: {} };
  const hollowing = { ...ordinary, defaultPattern: { ...pattern, holes: [{ ...pattern.holes[0], offsetX: -2 }] } };
  const params = {
    ...CUSTOM_LAYOUT_DEFAULTS, baseThickness: 5, baseHoleStructure: "none" as const,
    slots: [{ id: "a", x: 50, y: 50, shape: "circle" as const, width: 32, height: 32, rotation: 0 }],
    magnetPostHoles: ordinary,
    bottomHollowing: { ...getBottomHollowingConfig(CUSTOM_LAYOUT_DEFAULTS), enabled: true, magnetPostHoles: hollowing },
  };
  const request = { targetIds: ["a"], hollowing: true };
  const cleared = prepareFlatMagnetHoleApplication({ mode: "custom", params }, { ...request, operation: "clear" });
  if (cleared.status !== "ready" || cleared.candidate.mode !== "custom") throw new Error(JSON.stringify(cleared));
  expect(cleared.candidate.params.bottomHollowing?.magnetPostHoles?.overridesByTargetId.a.holes).toEqual([]);
  const restored = prepareFlatMagnetHoleApplication(cleared.candidate, { ...request, operation: "restore" });
  if (restored.status !== "ready" || restored.candidate.mode !== "custom") throw new Error(JSON.stringify(restored));
  expect(restored.candidate.params.bottomHollowing?.magnetPostHoles).toEqual(hollowing);
  expect(restored.candidate.params.magnetPostHoles).toBe(ordinary);
  expect(restored.candidate.params.baseHoleStructure).toBe("none");
  const invalid = prepareFlatMagnetHoleApplication({ mode: "custom", params }, {
    ...request, operation: "append", pattern: { ...pattern, holes: [{ ...pattern.holes[0], offsetX: 1000 }] },
  });
  expect(invalid).toMatchObject({ status: "invalid", locations: [{ slotId: "a", holeNumber: 2 }] });
});

it("首次应用必须确认所有者级激活，并报告未选中槽位的孔数", () => {
  const request = { operation: "replace" as const, pattern, targetIds: ["grid-0-0"] };
  expect(prepareFlatMagnetHoleApplication(snapshot, request)).toEqual({
    status: "confirm", otherHoleCount: 1, replacesMagneticBaseHoles: true,
  });
  const result = prepareFlatMagnetHoleApplication(snapshot, { ...request, confirmActivation: true });
  expect(result).toMatchObject({ status: "ready", candidate: { params: { baseHoleStructure: "magnet-post-hole" } } });
  expect(snapshot.params.baseHoleStructure).toBe("magnetic-base-hole");
});

it("清除休眠孔位不会激活，越界批次不会产生可提交候选", () => {
  expect(prepareFlatMagnetHoleApplication(snapshot, {
    operation: "replace", targetIds: ["grid-0-0"], pattern: { ...pattern, holes: [] },
  })).toMatchObject({ status: "ready", candidate: { params: { baseHoleStructure: "magnetic-base-hole" } } });
  expect(prepareFlatMagnetHoleApplication(snapshot, {
    operation: "replace", targetIds: ["grid-0-0", "grid-0-1"],
    pattern: { ...pattern, holes: [{ ...pattern.holes[0], offsetX: 10000 }] },
  })).toMatchObject({ status: "invalid", plan: { blocked: true } });
});

it("首次启用时，未选中槽位的休眠孔越界会阻止整盘应用", () => {
  const dormantSnapshot = { ...snapshot, params: {
    ...snapshot.params,
    magnetPostHoles: {
      schemaVersion: 1 as const,
      defaultPattern: pattern,
      overridesByTargetId: {
        "grid-0-1": { ...pattern, holes: [{ ...pattern.holes[0], offsetX: 10000 }] },
      },
    },
  } };

  expect(prepareFlatMagnetHoleApplication(dormantSnapshot, {
    operation: "replace", targetIds: ["grid-0-0"], pattern,
  })).toMatchObject({
    status: "invalid", plan: { blocked: true }, locations: [{ slotId: "grid-0-1", holeNumber: 1 }],
  });
});

it("追加同名孔后按最终孔序同时定位两个冲突孔", () => {
  const params = { ...snapshot.params, magnetPostHoles: {
    schemaVersion: 1 as const, defaultPattern: pattern, overridesByTargetId: {},
  } };
  const result = prepareFlatMagnetHoleApplication({ mode: "grid", params }, {
    operation: "append", targetIds: ["grid-0-1"], pattern,
  });
  expect(result).toMatchObject({ status: "invalid", locations: [
    { slotId: "grid-0-1", holeNumber: 1 }, { slotId: "grid-0-1", holeNumber: 2 },
  ] });
  expect(result).not.toHaveProperty("candidate");
  expect(params.magnetPostHoles.overridesByTargetId).toEqual({});
});

it("零孔追加校验目标和样式，但跳过现有孔位的几何校验", () => {
  const activeSnapshot = { ...snapshot, params: {
    ...snapshot.params,
    baseHoleStructure: "magnet-post-hole" as const,
    magnetPostHoles: {
      schemaVersion: 1 as const,
      defaultPattern: { ...pattern, holes: [{ ...pattern.holes[0], offsetX: 10000 }] },
      overridesByTargetId: {},
    },
  } };
  const request = {
    operation: "append" as const, targetIds: ["grid-0-0"], pattern: { ...pattern, holes: [] },
  };

  const result = prepareFlatMagnetHoleApplication(activeSnapshot, request);
  expect(result.status === "ready" && result.candidate).toBe(activeSnapshot);
  expect(prepareFlatMagnetHoleApplication(activeSnapshot, { ...request, targetIds: ["missing"] }))
    .toMatchObject({ status: "invalid" });
  expect(prepareFlatMagnetHoleApplication(activeSnapshot, { ...request, pattern: { ...request.pattern, diameter: 0 } }))
    .toMatchObject({ status: "invalid" });
});

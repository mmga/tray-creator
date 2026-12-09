import { expect, it } from "vitest";
import { prepareFlatMagnetHoleApplication } from "./flat-magnet-hole-application";
import { DEFAULT_TRAY_PARAMS } from "./grid-config";

const snapshot = { mode: "grid" as const, params: {
  ...DEFAULT_TRAY_PARAMS, rows: 1, columns: 2, baseHoleStructure: "magnetic-base-hole" as const,
} };
const pattern = { diameter: 5, depth: 2, holes: [{ id: "offset", offsetX: 4, offsetY: 0 }] };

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
  })).toMatchObject({ status: "invalid", plan: { blocked: true } });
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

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

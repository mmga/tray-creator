import { describe, expect, it } from "vitest";
import {
  booleans,
  extrusions,
  geometries,
  measurements,
  transforms,
} from "@jscad/modeling";
import type { Geom2, Geom3 } from "@jscad/modeling/src/geometries/types";
import { measureBoundingBox } from "@jscad/modeling/src/measurements";
import traySteppedCadUserReproFixture from "@/lib/fixtures/tray-stepped-cad-user-repro.json";
import {
  createSteppedCadSplitParts,
  createSteppedCadTrayModel,
  buildSteppedCadFeatureGraph,
} from "@/test/contoured-state";
import { insetGeom2 } from "@/lib/outline-geometry";
import { jscadToThreeGeometry } from "@/lib/jscad-to-three";
import { exportStl } from "@/lib/stl-export";
import type { SteppedLayoutParams } from "@/types/custom-tray";
import twoHeightRecessFixture from "@/lib/fixtures/tray-stepped-cad-two-height-recess.json";
import downloadedTwoHeightRecessFixture from "@/lib/fixtures/tray-stepped-cad-download-two-height-recess.json";

const { subtract, union } = booleans;
const { extrudeLinear } = extrusions;
const { measureVolume } = measurements;
const { rotateZ, translate } = transforms;
const DEG_TO_RAD = Math.PI / 180;
const FEATURE_EPSILON = 0.02;
const GROOVE_INSET = 1;
const MERGED_GROUP_IDS = new Set([
  "e110a00d-a7f7-4537-9c39-6f0c2322d197",
  "7c91d837-1004-4251-a08d-b02723c0b491",
]);

const USER_REPRO_PARAMS =
  traySteppedCadUserReproFixture.params as unknown as SteppedLayoutParams;
const DOWNLOADED_REPRO_PARAMS =
  twoHeightRecessFixture.params as unknown as SteppedLayoutParams;
const DOWNLOADED_RAW_REPRO_PARAMS =
  downloadedTwoHeightRecessFixture.params as unknown as SteppedLayoutParams;

function buildExpectedMergedPartGeometry(grooveDepth: number) {
  const graph = buildSteppedCadFeatureGraph(USER_REPRO_PARAMS);
  const mergedGroups = graph.groups.filter((group) =>
    MERGED_GROUP_IDS.has(group.groupId),
  );
  const mergedBaseHeight = Math.max(
    0,
    ...graph.groups
      .filter(
        (group) =>
          !MERGED_GROUP_IDS.has(group.groupId) &&
          group.columnHeight < Math.min(...mergedGroups.map((item) => item.columnHeight)),
      )
      .map((group) => group.columnHeight),
  );
  const mergedSolids = mergedGroups.map((group) =>
    translate(
      [0, 0, mergedBaseHeight],
      extrudeLinear(
        { height: group.columnHeight - mergedBaseHeight },
        group.footprint,
      ),
    )
  );
  let mergedBody =
    mergedSolids.length === 1 ? mergedSolids[0] : union(...mergedSolids);

  if (grooveDepth > 0) {
    const mergedHeights = new Set(mergedGroups.map((group) => group.columnHeight));
    const tenonFootprintSource: Geom2 =
      mergedGroups.length === 1
        ? mergedGroups[0].footprint
        : (union(...mergedGroups.map((group) => group.footprint)) as Geom2);
    let tenonFootprint: Geom2 = tenonFootprintSource;
    try {
      tenonFootprint =
        insetGeom2(tenonFootprintSource, GROOVE_INSET) ?? tenonFootprintSource;
    } catch {
      tenonFootprint = tenonFootprintSource;
    }
    const tenon = translate(
      [0, 0, mergedBaseHeight - grooveDepth],
      extrudeLinear(
        { height: grooveDepth + FEATURE_EPSILON },
        tenonFootprint,
      ),
    );
    mergedBody = union(mergedBody, tenon);

    const pocketFootprints = new Map<number, Geom2>();
    for (const group of graph.groups.filter((item) => !MERGED_GROUP_IDS.has(item.groupId))) {
      const groupBaseHeight = Math.max(
        0,
        ...graph.groups
          .filter(
            (candidate) =>
              candidate.groupId !== group.groupId &&
              candidate.columnHeight < group.columnHeight,
          )
          .map((candidate) => candidate.columnHeight),
      );
      if (!mergedHeights.has(groupBaseHeight)) {
        continue;
      }

      const existing = pocketFootprints.get(groupBaseHeight);
      pocketFootprints.set(
        groupBaseHeight,
        existing ? (union(existing, group.footprint) as Geom2) : group.footprint,
      );
    }

    for (const [interfaceHeight, pocketFootprintSource] of pocketFootprints.entries()) {
      let pocketFootprint: Geom2 = pocketFootprintSource;
      try {
        pocketFootprint =
          insetGeom2(pocketFootprintSource, GROOVE_INSET) ?? pocketFootprintSource;
      } catch {
        pocketFootprint = pocketFootprintSource;
      }
      const pocketDepth = Math.min(grooveDepth, interfaceHeight - mergedBaseHeight);
      const pocket = translate(
        [0, 0, interfaceHeight - pocketDepth],
        extrudeLinear(
          { height: pocketDepth + FEATURE_EPSILON },
          pocketFootprint,
        ),
      );
      mergedBody = subtract(mergedBody, pocket);
    }
  }

  const mergedSlotHoles = graph.slotHoles
    .filter((slotHole) => MERGED_GROUP_IDS.has(slotHole.groupId))
    .map((slotHole) =>
      translate(
        [slotHole.cx, slotHole.cy, slotHole.topHeight - slotHole.depth],
        rotateZ(
          slotHole.rotation * DEG_TO_RAD,
          extrudeLinear(
            { height: slotHole.depth + FEATURE_EPSILON },
            slotHole.profile,
          ),
        ),
      )
    );

  return mergedSlotHoles.length > 0
    ? subtract(mergedBody, ...mergedSlotHoles)
    : mergedBody;
}

function expectGeometryRoughlyMatches(actual: Geom3, expected: Geom3) {
  const expectedVolume = Math.abs(measureVolume(expected));
  // 权威轮廓使用最终槽型快照（该夹具中比 nominal diameter 大 0.4 mm），
  // 分层 profile 的布尔分区与直接 union 会产生很小的离散化体积差；同时仍严格核对 bounds。
  expect(
    Math.abs(measureVolume(actual) - measureVolume(expected)) /
      Math.max(expectedVolume, 1),
  ).toBeLessThan(0.005);

  const actualBounds = measureBoundingBox(actual);
  const expectedBounds = measureBoundingBox(expected);

  expect(Math.abs(actualBounds[0][0] - expectedBounds[0][0])).toBeLessThan(0.01);
  expect(Math.abs(actualBounds[0][1] - expectedBounds[0][1])).toBeLessThan(0.01);
  expect(Math.abs(actualBounds[0][2] - expectedBounds[0][2])).toBeLessThan(0.01);
  expect(Math.abs(actualBounds[1][0] - expectedBounds[1][0])).toBeLessThan(0.01);
  expect(Math.abs(actualBounds[1][1] - expectedBounds[1][1])).toBeLessThan(0.01);
  expect(Math.abs(actualBounds[1][2] - expectedBounds[1][2])).toBeLessThan(0.01);
}

function expectBoundsRoughlyMatch(actual: Geom3, expected: Geom3) {
  const actualBounds = measureBoundingBox(actual);
  const expectedBounds = measureBoundingBox(expected);

  expect(Math.abs(actualBounds[0][0] - expectedBounds[0][0])).toBeLessThan(0.01);
  expect(Math.abs(actualBounds[0][1] - expectedBounds[0][1])).toBeLessThan(0.01);
  expect(Math.abs(actualBounds[0][2] - expectedBounds[0][2])).toBeLessThan(0.01);
  expect(Math.abs(actualBounds[1][0] - expectedBounds[1][0])).toBeLessThan(0.01);
  expect(Math.abs(actualBounds[1][1] - expectedBounds[1][1])).toBeLessThan(0.01);
  expect(Math.abs(actualBounds[1][2] - expectedBounds[1][2])).toBeLessThan(0.01);
}

function polygonArea2d(polygon: { vertices: number[][] }) {
  let area = 0;
  for (let i = 0; i < polygon.vertices.length; i += 1) {
    const current = polygon.vertices[i];
    const next = polygon.vertices[(i + 1) % polygon.vertices.length];
    area += (current[0] ?? 0) * (next[1] ?? 0);
    area -= (next[0] ?? 0) * (current[1] ?? 0);
  }
  return Math.abs(area) / 2;
}

function countSmallHorizontalFacesNear(
  geometry: { polygons: { vertices: number[][] }[] },
  z: number,
) {
  return geometry.polygons.filter((polygon) => {
    if (polygon.vertices.length < 3) {
      return false;
    }

    const onPlane = polygon.vertices.every(
      (vertex) => Math.abs((vertex[2] ?? 0) - z) < 0.001,
    );

    return onPlane && polygonArea2d(polygon) < 5;
  }).length;
}

function countHorizontalFacesNear(
  geometry: { polygons: { vertices: number[][] }[] },
  z: number,
) {
  return geometry.polygons.filter((polygon) => {
    if (polygon.vertices.length < 3) {
      return false;
    }

    return polygon.vertices.every(
      (vertex) => Math.abs((vertex[2] ?? 0) - z) < 0.01,
    );
  }).length;
}

function sumHorizontalFaceAreaNear(
  geometry: { polygons: { vertices: number[][] }[] },
  z: number,
) {
  return geometry.polygons
    .filter((polygon) => {
      if (polygon.vertices.length < 3) {
        return false;
      }

      return polygon.vertices.every(
        (vertex) => Math.abs((vertex[2] ?? 0) - z) < 0.01,
      );
    })
    .reduce((total, polygon) => total + polygonArea2d(polygon), 0);
}

function findMergedPart(grooveDepth: number) {
  return createSteppedCadSplitParts({
    ...USER_REPRO_PARAMS,
    splitGrooveDepth: grooveDepth,
  }).find(
    (part) =>
      part.label.includes("组 2") &&
      part.label.includes("组 4") &&
      part.fromHeight === 10 &&
      part.toHeight === 35,
  );
}

describe("stepped cad user repro", { timeout: 90000 }, () => {
  it("历史多高度整件保留磁吸孔并能闭合导出", async () => {
    const plainModel = createSteppedCadTrayModel({
      ...USER_REPRO_PARAMS,
      enableBaseHole: false,
    });
    const magnetModel = createSteppedCadTrayModel({
      ...USER_REPRO_PARAMS,
      baseHoleStructure: "magnetic-base-hole",
    });

    // 此历史件的主槽彼此独立，按设计截面核对，避免漏掉整片材料仍能闭合。
    const graph = buildSteppedCadFeatureGraph(USER_REPRO_PARAMS);
    const stock = graph.layers.reduce((sum, layer) =>
      sum + measurements.measureArea(layer.footprint) * (layer.toHeight - layer.fromHeight), 0);
    const cuts = graph.slotHoles.reduce((sum, slot) =>
      sum + measurements.measureArea(slot.profile) * slot.depth, 0);
    expect(Math.abs(measureVolume(plainModel) - (stock - cuts))).toBeLessThan(1);
    expect(measureVolume(magnetModel)).toBeLessThan(measureVolume(plainModel));
    expect(() => jscadToThreeGeometry(magnetModel)).not.toThrow();
    await exportStl(plainModel, "整件.stl", true);
    await exportStl(magnetModel, "磁吸整件.stl", true);
  });

  it("历史多高度装配的各分件都能预览并闭合导出", async () => {
    const parts = createSteppedCadSplitParts(USER_REPRO_PARAMS);

    expect(parts.length).toBeGreaterThan(0);
    for (const part of parts) {
      expect(() => jscadToThreeGeometry(part.geometry)).not.toThrow();
      await exportStl(part.geometry, part.filenameLabel + ".stl", true);
    }
  });

  it("changes split geometry when the groove depth changes", () => {
    const plainParts = createSteppedCadSplitParts({
      ...USER_REPRO_PARAMS,
      splitGrooveDepth: 0,
    });
    const groovedParts = createSteppedCadSplitParts({
      ...USER_REPRO_PARAMS,
      splitGrooveDepth: 2,
    });

    expect(plainParts).toHaveLength(groovedParts.length);

    const highestPlainPart = [...plainParts].sort(
      (left, right) => right.toHeight - left.toHeight,
    )[0];
    const highestGroovedPart = [...groovedParts].sort(
      (left, right) => right.toHeight - left.toHeight,
    )[0];

    const [[, , plainMinZ]] = measureBoundingBox(highestPlainPart.geometry);
    const [[, , groovedMinZ]] = measureBoundingBox(highestGroovedPart.geometry);

    expect(groovedMinZ).toBeLessThan(plainMinZ);
  });

  it("rebuilds merged split groups as one unified body using whole-model geometry semantics", () => {
    const plainParts = createSteppedCadSplitParts({
      ...USER_REPRO_PARAMS,
      splitGrooveDepth: 0,
    });
    const mergedPart = findMergedPart(0);

    expect(plainParts).toHaveLength(3);
    expect(mergedPart).toBeDefined();
    expect(mergedPart?.fromHeight).toBe(10);
    expect(mergedPart?.toHeight).toBe(35);

    expectGeometryRoughlyMatches(
      mergedPart!.geometry,
      buildExpectedMergedPartGeometry(0),
    );
  });

  it("builds merged split group bottom tenons from the unified merged footprint", () => {
    const mergedPart = findMergedPart(2);

    expect(mergedPart).toBeDefined();
    expect(mergedPart?.fromHeight).toBe(10);
    expect(mergedPart?.toHeight).toBe(35);

    expectBoundsRoughlyMatch(
      mergedPart!.geometry,
      buildExpectedMergedPartGeometry(2),
    );
  });

  it("历史多高度分件的定位销、装配槽和合并榫头能闭合导出", async () => {
    const plainParts = createSteppedCadSplitParts({
      ...USER_REPRO_PARAMS,
      enableSplitRecess: true,
      enableSplitLocators: true,
      splitGrooveDepth: 0,
    });
    const groovedParts = createSteppedCadSplitParts({
      ...USER_REPRO_PARAMS,
      enableSplitRecess: true,
      enableSplitLocators: true,
      splitGrooveDepth: 2,
    });

    expect(plainParts).toHaveLength(groovedParts.length);

    const lowestGroovedPart = [...groovedParts].sort(
      (left, right) => left.fromHeight - right.fromHeight,
    )[0];
    const highestPlainPart = [...plainParts].sort(
      (left, right) => right.toHeight - left.toHeight,
    )[0];
    const highestGroovedPart = [...groovedParts].sort(
      (left, right) => right.toHeight - left.toHeight,
    )[0];

    for (const part of groovedParts) {
      await exportStl(part.geometry, part.filenameLabel + ".stl", true);
    }
    const [[, , plainHighMinZ]] = measureBoundingBox(highestPlainPart.geometry);
    const [[, , groovedHighMinZ]] = measureBoundingBox(highestGroovedPart.geometry);

    expect(groovedHighMinZ).toBeLessThan(plainHighMinZ - 1.5);
    expect(
      countHorizontalFacesNear(
        lowestGroovedPart.geometry as unknown as {
          polygons: { vertices: number[][] }[];
        },
        8,
      ),
    ).toBeGreaterThan(0);
  });

  it("keeps CAD split assembly interfaces from fragmenting into tiny coplanar faces", () => {
    const parts = createSteppedCadSplitParts({
      ...USER_REPRO_PARAMS,
      baseHoleStructure: "magnetic-base-hole",
      splitGrooveDepth: 2,
    });
    const group1Part = parts.find((part) => part.label === "组 1");
    const mergedPart = parts.find(
      (part) =>
        part.label.includes("组 2") &&
        part.label.includes("组 4") &&
        part.fromHeight === 10 &&
        part.toHeight === 35,
    );

    expect(group1Part).toBeDefined();
    expect(mergedPart).toBeDefined();
    expect(
      countSmallHorizontalFacesNear(
        group1Part!.geometry as unknown as { polygons: { vertices: number[][] }[] },
        10,
      ),
    ).toBeLessThan(1200);
    expect(
      countSmallHorizontalFacesNear(
        mergedPart!.geometry as unknown as { polygons: { vertices: number[][] }[] },
        8,
      ),
    ).toBeLessThan(350);
  });

  it("双高度装配整件每层都有闭合轮廓并能闭合导出", async () => {
    const graph = buildSteppedCadFeatureGraph(DOWNLOADED_RAW_REPRO_PARAMS);
    for (const layer of graph.layers) {
      expect(geometries.geom2.toOutlines(layer.footprint)).toHaveLength(1);
    }
    await exportStl(createSteppedCadTrayModel(DOWNLOADED_RAW_REPRO_PARAMS), "双高度.stl", true);
  });

  it("双高度装配下件保留底层材料并能闭合导出", async () => {
    const groovedParts = createSteppedCadSplitParts({
      ...DOWNLOADED_REPRO_PARAMS,
      splitGrooveDepth: 2,
      enableSplitRecess: true,
      enableSplitLocators: false,
    });
    const lowPart = groovedParts.find((part) => part.label === "组 2");

    expect(lowPart).toBeDefined();
    const geometry = lowPart!.geometry;
    // 底面必须和整件一致，包括高层突出低组轮廓的部分。槽口和外壳面积不变。
    const bottom = sumHorizontalFaceAreaNear(createSteppedCadTrayModel(DOWNLOADED_REPRO_PARAMS), 0);
    expect(bottom).toBeCloseTo(9752.989, 2);
    expect(sumHorizontalFaceAreaNear(geometry, 0)).toBeCloseTo(bottom, 2);
    const shell = 3732.936;
    expect(sumHorizontalFaceAreaNear(geometry, 18)).toBeCloseTo(bottom - shell, 1);
    expect(sumHorizontalFaceAreaNear(geometry, 20)).toBeCloseTo(2086.62, 1);
    // 分层轮廓面积乘厚度，减去两个主槽和两个正 64 边形磁吸腔的理论体积。
    expect(measureVolume(geometry)).toBeCloseTo(bottom * 18 + shell * 2 - 4938.935 - 1195.100, 1);
    await exportStl(geometry, "下件.stl", true);
  });

  it("keeps the downloaded two-height recess upper tab as the full outline footprint", () => {
    const plainParts = createSteppedCadSplitParts({
      ...DOWNLOADED_RAW_REPRO_PARAMS,
      splitGrooveDepth: 0,
      enableSplitRecess: true,
      enableSplitLocators: false,
    });
    const groovedParts = createSteppedCadSplitParts({
      ...DOWNLOADED_RAW_REPRO_PARAMS,
      splitGrooveDepth: 2,
      enableSplitRecess: true,
      enableSplitLocators: false,
    });
    const plainHighPart = plainParts.find(
      (part) => part.label === "组 1" && part.fromHeight === 20 && part.toHeight === 31,
    );
    const groovedHighPart = groovedParts.find(
      (part) => part.label === "组 1" && part.fromHeight === 20 && part.toHeight === 31,
    );

    expect(plainHighPart).toBeDefined();
    expect(groovedHighPart).toBeDefined();

    const [[, , plainHighMinZ]] = measureBoundingBox(plainHighPart!.geometry);
    const [[, , groovedHighMinZ]] = measureBoundingBox(groovedHighPart!.geometry);
    const plainBottomArea = sumHorizontalFaceAreaNear(
      plainHighPart!.geometry as unknown as { polygons: { vertices: number[][] }[] },
      plainHighMinZ,
    );
    const groovedBottomArea = sumHorizontalFaceAreaNear(
      groovedHighPart!.geometry as unknown as { polygons: { vertices: number[][] }[] },
      groovedHighMinZ,
    );

    expect(groovedHighMinZ).toBeLessThan(plainHighMinZ - 1.5);
    expect(groovedBottomArea).toBeGreaterThan(plainBottomArea * 0.8);
  });
});

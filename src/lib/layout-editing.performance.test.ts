import { expect, it } from "vitest";
import { createGridBaseHoleConstructionPlan } from "@/lib/base-hole-planning";
import { planGridTrayConstruction } from "@/lib/flat-tray-construction";
import { createOldWorldGridSlotSnapshot, DEFAULT_TRAY_PARAMS, findOldWorldRectangularPreset } from "@/lib/grid-config";
import { buildCanvasCollisionState } from "@/lib/canvas-collision-model";
import { calculateEffectiveBaseplate } from "@/lib/canvas-slot-geometry";
import { calculateCanvasDragSnap } from "@/lib/canvas-snap-engine";
import { createFreeSlotInstance } from "@/lib/slot-instance-factory";
import { buildSteppedPerfFixture, STEPPED_PERF_FIXTURE_SIZES } from "@/lib/stepped-perf-fixtures";
import { generateSteppedOptimizationProposals } from "@/lib/stepped-global-optimize";
import { createDefaultStorageSteppedParams } from "@/lib/storage-stepped-config";
import { validateStorageSteppedParams } from "@/lib/storage-stepped-plan";
import { applyStorageSteppedTrayPreset } from "@/lib/storage-stepped-presets";

function measure(label: string, run: () => unknown, iterations = 50) {
  for (let i = 0; i < Math.min(10, iterations); i++) run();
  const samples = Array.from({ length: 7 }, () => {
    const start = performance.now();
    for (let i = 0; i < iterations; i++) run();
    return (performance.now() - start) / iterations;
  }).sort((a, b) => a - b);
  console.info(`${label}，每次中位耗时 ${samples[3].toFixed(3)} ms`);
}

it("30×30 网格按每槽八孔规划并检查底壁、侧壁和间距", () => {
  const holes = Array.from({ length: 8 }, (_, i) => ({
    id: String(i), offsetX: 7.5 * Math.cos(i * Math.PI / 4), offsetY: 7.5 * Math.sin(i * Math.PI / 4),
  }));
  const params = {
    ...DEFAULT_TRAY_PARAMS, rows: 30, columns: 30, holeDiameter: 25, slotDiameter: 25.4, spacing: 3,
    cornerRadius: 4, baseThickness: 3, holeDepth: 3, baseHoleStructure: "magnet-post-hole" as const,
    magnetPostHoles: {
      schemaVersion: 1 as const, defaultPattern: { diameter: 4, depth: 1.5, holes }, overridesByTargetId: {},
    },
  };
  const run = () => planGridTrayConstruction(params).baseHoles;
  const plan = run();
  expect(plan.blocked).toBe(false);
  expect(plan.instructions).toHaveLength(7200);
  measure("7200 个磁铁桩孔规划及校验", run, 1);
});

it("30×30 双铁片网格的底孔规划", () => {
  const params = {
    ...DEFAULT_TRAY_PARAMS,
    ...createOldWorldGridSlotSnapshot(findOldWorldRectangularPreset("old-world-30x60")!),
    rows: 30, columns: 30, dualMagneticBaseHoles: true,
  };
  const run = () => createGridBaseHoleConstructionPlan(params);
  const plan = run();
  expect(plan.instructions).toHaveLength(1800);
  expect(plan.blocked).toBe(false);
  measure("1800 个磁吸孔规划及校验", run);
});

it.each(STEPPED_PERF_FIXTURE_SIZES)("%i 槽的阶梯紧凑排布", { timeout: 30_000 }, count => {
  const params = buildSteppedPerfFixture(count);
  const run = () => generateSteppedOptimizationProposals(params);
  expect(run()[0].params.slots).toHaveLength(count);
  measure(`${count} 槽紧凑排布`, run, 1);
});

it.each([
  ...STEPPED_PERF_FIXTURE_SIZES.map(count => ({ count, mixed: false })),
  { count: 50 as const, mixed: true },
])("$count 槽拖动时计算吸附、碰撞和有效底板，含椭圆 $mixed", ({ count, mixed }) => {
  const { slots: original, spacing, trayWidth, trayDepth } = buildSteppedPerfFixture(count);
  const slots = mixed ? original.map((slot, i) => i % 2 ? slot : {
    ...createFreeSlotInstance({ ...slot, width: 36, height: 18, rotation: i * 13 }),
    groupId: slot.groupId,
  }) : original;
  const [first] = slots;
  const dragOrigins = new Map([[first.id, first]]);
  const run = () => {
    const snap = calculateCanvasDragSnap({
      slots, draggingSlotId: first.id, dragOrigins, trayWidth, trayDepth,
      startMouse: first, currentMouse: { x: first.x + 2, y: first.y + 1 },
    })!;
    const moved = [{ ...first, x: snap.finalX, y: snap.finalY }, ...slots.slice(1)];
    const collisions = buildCanvasCollisionState(moved, spacing, undefined, {
      maxSpacing: spacing + 1,
      getPairSpacing: (a, b) => a.groupId === b.groupId ? spacing : spacing + 1,
    });
    return { collisions, bounds: calculateEffectiveBaseplate(moved, trayDepth, spacing) };
  };
  const { collisions, bounds } = run();
  expect(collisions.collisionMap.size).toBe(count);
  expect(bounds.width).toBeGreaterThan(0);
  measure(`${count} ${mixed ? "混合" : "圆"}槽拖动计算`, run);
});

it.each(["圆", "椭圆"])("收纳托盘交错布局的完整参数校验，%s槽", shape => {
  let id = 0;
  const params = applyStorageSteppedTrayPreset(
    createDefaultStorageSteppedParams("standard"), 0, "circle-32-ten-staggered",
    { createId: () => `slot-${++id}` },
  );
  const tray = params.trays[0];
  if (shape === "椭圆") {
    tray.slots = tray.slots.map((slot, i) =>
      createFreeSlotInstance({ ...slot, width: 26, height: 15, rotation: i * 17 }),
    );
  }
  const run = () => validateStorageSteppedParams(params);
  expect(run().errors).toEqual([]);
  measure(`收纳 ${tray.slots.length} ${shape}槽校验`, run);
});

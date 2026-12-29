import { describe, expect, it, vi } from "vitest";
import * as footprints from "@/lib/stepped-contoured-footprint";
import { getEllipseBoundingBox, getSlotHalfSpan } from "@/lib/canvas-slot-geometry";
import { buildCanvasCollisionState, getHeightGroupSpacing, HEIGHT_GROUP_PROTECTION_MM } from "@/lib/canvas-collision-model";
import { STEPPED_LAYOUT_DEFAULTS } from "@/lib/stepped-config";
import { buildSteppedBridgeWarning } from "@/lib/stepped-bridge-warning";
import { calculateSteppedEffectiveDimensions, steppedContouredStateForTest } from "@/test/contoured-state";
import { buildSteppedCadFeatureGraph, findCoveredSteppedSlots, inspectRectangularSteppedSlots } from "@/lib/stepped-cad-feature-graph";
import { buildSteppedPerfFixture } from "@/lib/stepped-perf-fixtures";
import { normalizeSlotsToOrigin } from "@/lib/stepped-optimize-slot-geometry";
import {
  generateSteppedOptimizationProposals,
} from "@/lib/stepped-global-optimize";

function createParams() {
  return {
    ...STEPPED_LAYOUT_DEFAULTS,
    trayWidth: 260,
    trayDepth: 260,
    groups: [
      {
        ...STEPPED_LAYOUT_DEFAULTS.groups[0],
        id: "group-1",
        name: "前排",
        bottomHeight: 10,
      },
      {
        ...STEPPED_LAYOUT_DEFAULTS.groups[0],
        id: "group-2",
        name: "后排",
        color: "#3b82f6",
        bottomHeight: 18,
      },
    ],
    spacing: 5,
    smoothingRadius: 12,
    disconnectDistance: 0,
    slots: [
      {
        id: "slot-1",
        x: 40,
        y: 40,
        shape: "circle" as const,
        width: 60,
        height: 60,
        rotation: 0,
        groupId: "group-2",
      },
      {
        id: "slot-2",
        x: 170,
        y: 30,
        shape: "circle" as const,
        width: 50,
        height: 50,
        rotation: 0,
        groupId: "group-2",
      },
      {
        id: "slot-3",
        x: 50,
        y: 165,
        shape: "circle" as const,
        width: 32,
        height: 32,
        rotation: 0,
        groupId: "group-1",
      },
      {
        id: "slot-4",
        x: 165,
        y: 170,
        shape: "circle" as const,
        width: 25,
        height: 25,
        rotation: 0,
        groupId: "group-1",
      },
    ],
  };
}

describe("stepped global optimize", () => {
  it("平移到原点时不能因各槽分别舍入而缩短临界净距", () => {
    const [slot] = createParams().slots;
    const slots = [120, 150.402].map((x, i) => ({
      ...slot, id: String(i), width: 25, height: 25, slotWidth: 25.401, x, y: 50,
    }));
    const normalized = normalizeSlotsToOrigin(slots, 5.001);
    expect(normalized[0].x).toBeCloseTo(25.401 / 2, 8);
    expect(normalized[1].x - normalized[0].x).toBeCloseTo(30.402, 8);
    expect(buildCanvasCollisionState(normalized, 5.001).collisionErrorCount).toBe(0);
  });

  it.each(["rectangular", "contoured"] as const)("%s 会搜索不遮挡下层的排布，轮换方案也保持开口", footprintStyle => {
    const params = { ...buildSteppedPerfFixture(20), footprintStyle };
    const before = structuredClone(params);
    for (const variantIndex of [0, 1]) {
      const [proposal] = generateSteppedOptimizationProposals(params, { variantIndex });
      const state = steppedContouredStateForTest(proposal.params);
      expect(findCoveredSteppedSlots(proposal.params, state)).toEqual([]);
      expect(proposal.metrics.isOversized).toBe(false);
      expect(proposal.params.slots.map(slot => slot.id).sort()).toEqual(params.slots.map(slot => slot.id).sort());
    }
    expect(params).toEqual(before);
  });

  it("历史上层轮廓无法避让时在应用前说明遮挡", () => {
    const params = createParams();
    const [proposal] = generateSteppedOptimizationProposals({
      ...params, footprintStyle: "rectangular", traySizingMode: "fixed",
      groups: [params.groups[0], {
        ...params.groups[1],
        legacyRectangularFootprint: { centerX: 130, centerY: 130, width: 260, depth: 260 },
      }],
    });
    expect(findCoveredSteppedSlots(proposal.params)).toHaveLength(2);
    expect(proposal.description).toContain("2 个槽口被上层遮挡");
  });

  it.each(["rectangular", "contoured"] as const)(
    "%s 的 50 个槽错行排布能保留开口和间距，并放入打印范围",
    { timeout: 15_000 },
    footprintStyle => {
      const params = { ...buildSteppedPerfFixture(50), footprintStyle };
      const [proposal] = generateSteppedOptimizationProposals(params);
      expect(proposal.metrics.isOversized).toBe(false);
      expect(proposal.params.slots).toHaveLength(50);
      expect(findCoveredSteppedSlots(proposal.params, steppedContouredStateForTest(proposal.params))).toEqual([]);
      const heights = new Map(params.groups.map(group => [group.id, group.bottomHeight]));
      const canvas = buildCanvasCollisionState(proposal.params.slots, params.spacing, undefined, {
        maxSpacing: params.spacing + HEIGHT_GROUP_PROTECTION_MM,
        getPairSpacing: (a, b) => getHeightGroupSpacing(params.spacing, heights.get(a.groupId), heights.get(b.groupId)),
      });
      expect(canvas.collisionErrorCount).toBe(0);
    },
  );

  it("同一轮排布中单槽包围盒不会随候选数量和高度层数重复构造", () => {
    const params = createParams();
    const build = vi.spyOn(footprints, "constructSteppedContouredFootprintsOutcome");
    try {
      generateSteppedOptimizationProposals(params);
      const singles = build.mock.calls.flatMap(([input]) => {
        const requests = input.plan.requests;
        if (requests.length !== 1 || requests[0].slots.length !== 1) return [];
        return [requests[0].slots[0].id];
      });
      expect(singles).toHaveLength(new Set(singles).size);
    } finally {
      build.mockRestore();
    }
  });

  it("紧凑排布在同行和换行后都满足画布的跨高度保护间距", () => {
    const params = createParams();
    const heights = new Map(params.groups.map(group => [group.id, group.bottomHeight]));
    const slots = Array.from({ length: 10 }, (_, i) => ({
      ...params.slots[i % 4], id: String(i), width: 25, height: 25,
    }));
    const [proposal] = generateSteppedOptimizationProposals({ ...params, slots, footprintStyle: "rectangular" });
    const arranged = proposal.params.slots;
    expect(new Set(arranged.map(slot => slot.y)).size).toBeGreaterThan(1);
    const state = buildCanvasCollisionState(arranged, params.spacing, undefined, {
      maxSpacing: params.spacing + HEIGHT_GROUP_PROTECTION_MM,
      getPairSpacing: (a, b) => getHeightGroupSpacing(params.spacing, heights.get(a.groupId), heights.get(b.groupId)),
    });
    expect(state.collisionErrorCount).toBe(0);
  });

  it("分组不同但等高的旋转椭圆只保留一次外扩和基础间距", () => {
    const params = createParams();
    const slots = [params.slots[0], params.slots[2]].map((slot, i) => ({
      ...slot, shape: "ellipse" as const, width: 48, height: 25, rotation: i ? 30 : -30,
      outerOffset: 0.2, profileExponent: 2.6,
    }));
    const [proposal] = generateSteppedOptimizationProposals({
      ...params, slots, footprintStyle: "rectangular",
      groups: params.groups.map(group => ({ ...group, bottomHeight: 10 })),
    });
    const [a, b] = proposal.params.slots;
    const channel = Math.abs(a.x - b.x) - getSlotHalfSpan(a, "x") - getSlotHalfSpan(b, "x");
    expect(channel).toBeGreaterThanOrEqual(params.spacing - 1e-6);
    expect(channel).toBeLessThan(params.spacing + 0.002);
  });

  it("returns a deterministic compact-only proposal", { timeout: 15_000 }, () => {
    const params = createParams();

    const first = generateSteppedOptimizationProposals(params, { variantIndex: 0 });
    const second = generateSteppedOptimizationProposals(params, { variantIndex: 0 });

    expect(first).toEqual(second);
    expect(first).toHaveLength(1);
    expect(first[0]?.kind).toBe("compact");
    expect(first[0]?.id).toBe("compact");
  });

  it("cycles through different compact layouts when the variant index changes", () => {
    const params = createParams();
    const first = generateSteppedOptimizationProposals(params, { variantIndex: 0 });
    const second = generateSteppedOptimizationProposals(params, { variantIndex: 1 });

    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(second[0]?.params).not.toEqual(first[0]?.params);
  });

  it("preserves stepped identities and computes collision-free trimmed layouts", () => {
    const params = createParams();
    const [proposal] = generateSteppedOptimizationProposals(params);

    expect(proposal).toBeTruthy();
    expect(proposal.params).not.toHaveProperty("activeGroupId");
    expect(proposal.params.groups).toEqual(params.groups);
    expect(proposal.params.slots).toHaveLength(params.slots.length);
    expect(proposal.params.slots.map((slot) => slot.id).sort()).toEqual(
      params.slots.map((slot) => slot.id).sort(),
    );
    expect(
      proposal.params.slots.map((slot) => `${slot.id}:${slot.groupId}`).sort(),
    ).toEqual(
      params.slots.map((slot) => `${slot.id}:${slot.groupId}`).sort(),
    );

    const collisionState = buildCanvasCollisionState(
      proposal.params.slots,
      proposal.params.spacing,
    );
    expect(collisionState.collisionErrorCount).toBe(0);

    const dims = calculateSteppedEffectiveDimensions(proposal.params);
    expect(proposal.metrics.width).toBe(dims.width);
    expect(proposal.metrics.depth).toBe(dims.depth);
    expect(proposal.metrics.area).toBe(dims.width * dims.depth);
    expect(proposal.params.trayWidth).toBe(dims.width);
    expect(proposal.params.trayDepth).toBe(dims.depth);
    expect(proposal.metrics.hasBridgeWarning).toBe(
      buildSteppedBridgeWarning(proposal.params, steppedContouredStateForTest(proposal.params)) !== null,
    );
  });

  it("prefers a horizontal footprint close to a 5:2 ratio", () => {
    const [proposal] = generateSteppedOptimizationProposals(createParams());
    const ratio = proposal.metrics.width / proposal.metrics.depth;

    expect(proposal.metrics.width).toBeGreaterThan(proposal.metrics.depth);
    expect(ratio).toBeGreaterThan(1.8);
    expect(ratio).toBeLessThan(3.2);
  });

  it("allows groups to share rows while preserving every slot's group identity", () => {
    const [proposal] = generateSteppedOptimizationProposals(createParams());

    expect(proposal.description).toContain("全部凹槽间自由排列");
    expect(
      new Set(proposal.params.slots.map((slot) => slot.groupId)),
    ).toEqual(new Set(["group-1", "group-2"]));
    expect(
      proposal.params.slots.some((slot, index, slots) =>
        slots.some(
          (other, otherIndex) =>
            otherIndex !== index &&
            other.groupId !== slot.groupId &&
            Math.abs(other.y - slot.y) <= 0.05,
        ),
      ),
    ).toBe(true);
  });

  function fixed(count: number, width: number, depth: number, radius = 0) {
    const params = createParams();
    return {
      ...params, footprintStyle: "rectangular" as const, traySizingMode: "fixed" as const,
      trayWidth: width, trayDepth: depth, cornerRadius: radius,
      slots: Array.from({ length: count }, (_, i) => ({
        ...params.slots[3], id: "c" + i, x: 35 + 40 * i, y: 60, slotWidth: 25.6,
      })),
    };
  }

  it("固定板的建议尺寸、面积和超限状态包含伸出的历史上层", () => {
    const params = fixed(4, 210, 120);
    const [proposal] = generateSteppedOptimizationProposals({
      ...params,
      groups: params.groups.map((group, i) => ({
        ...group, legacyRectangularFootprint: {
          centerX: i ? 135.4 : 105, centerY: i ? 90 : 30, width: i ? 250 : 210, depth: 60,
        },
      })),
      slots: params.slots.map((slot, i) => ({ ...slot, groupId: params.groups[i % 2].id })),
    });
    expect(proposal.params.trayWidth).toBe(210);
    expect(proposal.metrics).toMatchObject({ width: 260.4, depth: 120, isOversized: true });
    expect(proposal.metrics.area).toBeCloseTo(31248);
  });

  it("固定底板无可用排布时不把原设计包装为可应用的建议", () => {
    const params = { ...createParams(), footprintStyle: "rectangular" as const,
      traySizingMode: "fixed" as const, trayWidth: 80, trayDepth: 80 };
    const before = structuredClone(params);
    expect(generateSteppedOptimizationProposals(params)).toEqual([]);
    expect(params).toEqual(before);
    expect(generateSteppedOptimizationProposals(fixed(4, 66.2, 66.2, 30))).toEqual([]);
  });

  it.each([4, 6, 8])("自动矩形的主选和轮换方案不得让 %s 个槽口切穿底板圆角", count => {
    const params = { ...fixed(count, 260, 260, 30), traySizingMode: "auto" as const, spacing: 3 };
    const before = structuredClone(params);
    expect(inspectRectangularSteppedSlots(params)?.clipped).toEqual([]);
    for (const variantIndex of [0, 1, 2, 3, 4]) {
      const [proposal] = generateSteppedOptimizationProposals(params, { variantIndex });
      expect(proposal.params.slots).toHaveLength(count);
      expect(proposal.params.cornerRadius).toBe(30);
      expect(inspectRectangularSteppedSlots(proposal.params)).toMatchObject({ clipped: [], blockingReason: null });
      expect(proposal.metrics.isOversized).toBe(false);
    }
    expect(params).toEqual(before);
  });

  it("自动矩形的候选都切穿圆角时给出可操作提示，保留原布局", () => {
    const params = { ...fixed(10, 260, 260, 30), traySizingMode: "auto" as const, spacing: 3 };
    const before = structuredClone(params);
    expect(() => generateSteppedOptimizationProposals(params)).toThrow(/未找到.*圆角/);
    expect(params).toEqual(before);
  });

  it("在固定尺寸内校验完整边距，不能因摘要取整吞掉真实欠量", () => {
    const params = fixed(2, 66.2, 50);
    expect(generateSteppedOptimizationProposals(params)).toHaveLength(1);
    params.slots[0].slotWidth += 0.001;
    expect(generateSteppedOptimizationProposals(params)).toEqual([]);
  });

  it("同一行的磁吸孔贴边时跳过该候选，仍能按其他行宽排布", () => {
    const params = {
      ...fixed(3, 86.8, 120, 4), boundarySpacingIndependent: true, boundarySpacing: 0,
      baseHoleStructure: "magnetic-base-hole" as const, smallBaseHoleSize: "25" as const,
    };
    const [proposal] = generateSteppedOptimizationProposals(params);
    const graph = buildSteppedCadFeatureGraph(proposal.params);
    expect(graph.baseHoles).toHaveLength(3);
    expect(new Set(proposal.params.slots.map(slot => slot.y)).size).toBeGreaterThan(1);
    expect(() => generateSteppedOptimizationProposals({ ...params, trayDepth: 50 }))
      .toThrow(/底板孔位不适配.*侧壁/);
  });

  it.each([6, 8])("三列贴边且单列太长时继续搜索两列，保留 %s 个磁吸腔", (count) => {
    const params = {
      ...fixed(count, 86.8, 120, 4), boundarySpacingIndependent: true, boundarySpacing: 0,
      baseHoleStructure: "magnetic-base-hole" as const, smallBaseHoleSize: "25" as const,
    };
    const [proposal] = generateSteppedOptimizationProposals(params);
    expect(new Set(proposal.params.slots.map(slot => slot.x)).size).toBe(2);
    expect(buildSteppedCadFeatureGraph(proposal.params).baseHoles).toHaveLength(count);
  });

  it("新桩孔排布不能推荐已被孔位计划拒绝的候选", () => {
    const params = {
      ...fixed(2, 120, 110), baseHoleStructure: "magnet-post-hole" as const,
      magnetPostHoles: {
        schemaVersion: 1 as const,
        defaultPattern: { diameter: 5, depth: 2, holes: [{ id: "out", offsetX: 30, offsetY: 0 }] },
        overridesByTargetId: {},
      },
    };
    expect(() => generateSteppedOptimizationProposals(params)).toThrow("底板孔位不适配");
  });

  it("先排到固定底板的实际位置再校验磁吸孔，窄板也能单列排列", () => {
    const params = {
      ...fixed(4, 50, 160, 4), baseHoleStructure: "magnetic-base-hole" as const,
      smallBaseHoleSize: "25" as const,
    };
    const [proposal] = generateSteppedOptimizationProposals(params);
    expect(proposal.metrics).toMatchObject({ width: 50, depth: 160 });
    for (const slot of proposal.params.slots) expect(slot.x).toBeCloseTo(25, 6);
    const ys = proposal.params.slots.map(slot => slot.y);
    expect(Math.min(...ys) + Math.max(...ys)).toBeCloseTo(160, 6);
  });

  it("keeps each packed row centered to favor symmetrical layouts", () => {
    const [proposal] = generateSteppedOptimizationProposals(createParams());
    const groupBounds = new Map<string, { minX: number; maxX: number }>();
    const rowsByGroup = new Map<string, Map<string, typeof proposal.params.slots>>();

    proposal.params.slots.forEach((slot) => {
      const { halfW } = getEllipseBoundingBox(
        slot.width,
        slot.height,
        slot.rotation,
      );
      const existingBounds = groupBounds.get(slot.groupId);
      const nextMinX = slot.x - halfW;
      const nextMaxX = slot.x + halfW;
      if (existingBounds) {
        existingBounds.minX = Math.min(existingBounds.minX, nextMinX);
        existingBounds.maxX = Math.max(existingBounds.maxX, nextMaxX);
      } else {
        groupBounds.set(slot.groupId, { minX: nextMinX, maxX: nextMaxX });
      }

      const rowKey = slot.y.toFixed(3);
      const groupRows = rowsByGroup.get(slot.groupId) ?? new Map();
      const row = groupRows.get(rowKey);
      if (row) {
        row.push(slot);
      } else {
        groupRows.set(rowKey, [slot]);
      }
      rowsByGroup.set(slot.groupId, groupRows);
    });

    rowsByGroup.forEach((groupRows, groupId) => {
      const bounds = groupBounds.get(groupId);
      expect(bounds).toBeTruthy();
      const groupCenterX = ((bounds?.minX ?? 0) + (bounds?.maxX ?? 0)) / 2;

      groupRows.forEach((rowSlots) => {
        const left = Math.min(
          ...rowSlots.map((slot) => {
            const { halfW } = getEllipseBoundingBox(
              slot.width,
              slot.height,
              slot.rotation,
            );
            return slot.x - halfW;
          }),
        );
        const right = Math.max(
          ...rowSlots.map((slot) => {
            const { halfW } = getEllipseBoundingBox(
              slot.width,
              slot.height,
              slot.rotation,
            );
            return slot.x + halfW;
          }),
        );

        expect(Math.abs((left + right) / 2 - groupCenterX)).toBeLessThanOrEqual(
          0.05,
        );
      });
    });
  });
});

import { describe, expect, it } from "vitest";
import { buildCanvasCollisionState } from "@/lib/canvas-collision-model";

describe("canvas collision model", () => {
  it.each([2, 2.6, 4])("旋转超椭圆按真实切点检测 0.001 mm 欠距，指数 %s", profileExponent => {
    const first = {
      id: "a", x: 60, y: 40, shape: "ellipse" as const,
      width: 40, height: 20, rotation: 17, outerOffset: 0.2, profileExponent,
    };
    // 在相邻两个旧采样点的正中取切点，沿该点的单位外法线放第二个槽。
    const t = Math.PI / 12, angle = first.rotation * Math.PI / 180;
    const x = 20 * Math.cos(t) ** (2 / profileExponent);
    const y = 10 * Math.sin(t) ** (2 / profileExponent);
    const nx = (x / 20) ** (profileExponent - 1) / 20;
    const ny = (y / 10) ** (profileExponent - 1) / 10;
    const probe = (gap: number) => {
      const dx = 2 * x + (gap + 0.4) * nx / Math.hypot(nx, ny);
      const dy = 2 * y + (gap + 0.4) * ny / Math.hypot(nx, ny);
      const second = { ...first, id: "b",
        x: first.x + dx * Math.cos(angle) - dy * Math.sin(angle),
        y: first.y + dx * Math.sin(angle) + dy * Math.cos(angle),
      };
      return buildCanvasCollisionState([first, second], 5).collisionErrorCount;
    };
    expect(probe(5)).toBe(0);
    expect(probe(4.999)).toBe(1);
  });

  it("外扩为零的旋转长椭圆轴向极值落在采样点之间时不会漏掉冲突", () => {
    const a = { id: "a", x: 0, y: 0, shape: "ellipse" as const,
      width: 60, height: 20, rotation: 27, profileExponent: 2, outerOffset: 0 };
    const angle = a.rotation * Math.PI / 180;
    const half = Math.hypot(30 * Math.cos(angle), 10 * Math.sin(angle));
    const y = (30 ** 2 - 10 ** 2) * Math.sin(angle) * Math.cos(angle) / half;
    const b = { ...a, x: 2 * half + 3 - 0.001, y: 2 * y, id: "b" };
    expect(buildCanvasCollisionState([a, b], 3).collisionErrorCount).toBe(1);
  });

  it("按零间距的实际净距区分相切、重叠和已分开，使用成品直径与旋转后的槽形", () => {
    const a = { id: "a", x: 20, y: 30, shape: "circle" as const, width: 25, height: 25, slotWidth: 25.6, rotation: 0 };
    const b = { ...a, id: "b", x: 45.6 };
    const oval = { ...b, shape: "ellipse" as const, width: 40, height: 20, outerOffset: 0.6,
      profileExponent: 2.6, rotation: 90, x: 43.4 };
    for (const slot of [b, oval]) {
      const pair = (x: number) => buildCanvasCollisionState([a, { ...slot, x }], 0);
      expect(pair(slot.x)).toMatchObject({ collisionErrorCount: 0, connectorPairs: [],
        touchingPairs: [{ firstId: "a", secondId: "b" }] });
      expect(pair(slot.x - 0.001)).toMatchObject({ collisionErrorCount: 1, touchingPairs: [] });
      expect(pair(slot.x + 0.001)).toMatchObject({ collisionErrorCount: 0, touchingPairs: [] });
      expect(buildCanvasCollisionState([a, slot], 0, undefined, { maxSpacing: 1, getPairSpacing: () => 1 }))
        .toMatchObject({ collisionErrorCount: 1, touchingPairs: [] });
    }
  });

  it("按圆槽成品快照识别斜向欠距，允许恰好相切", () => {
    const first = {
      id: "a", x: 0, y: 0, shape: "circle" as const,
      width: 25, height: 25, slotWidth: 25.4, rotation: 0,
    };
    const probe = (distance: number, rotation: number) => buildCanvasCollisionState([
      first, { ...first, id: "b", slotWidth: 32.4, rotation,
        x: distance / Math.SQRT2, y: distance / Math.SQRT2 },
    ], 5);
    for (const rotation of [0, 17, 90]) {
      expect(probe(33.8, rotation).collisionErrorCount).toBe(1);
      expect(probe(33.9, rotation).collisionErrorCount).toBe(0);
    }
  });

  it("returns empty collision state when there are no slots", () => {
    expect(buildCanvasCollisionState([], 5)).toMatchObject({
      collisionErrorCount: 0,
      connectorPairs: [],
    });
  });

  it("builds overlap maps, connector pairs, and involved ids", () => {
    const state = buildCanvasCollisionState(
      [
        {
          id: "slot-1",
          x: 30,
          y: 30,
          width: 25,
          height: 25,
          rotation: 0,
          shape: "circle",
        },
        {
          id: "slot-2",
          x: 50,
          y: 30,
          width: 25,
          height: 25,
          rotation: 0,
          shape: "circle",
        },
        {
          id: "slot-3",
          x: 120,
          y: 30,
          width: 25,
          height: 25,
          rotation: 0,
          shape: "circle",
        },
      ] as const,
      5,
    );

    expect(state.collisionErrorCount).toBe(1);
    expect(state.collisionMap.get("slot-1")?.overlapIds).toEqual(["slot-2"]);
    expect(state.collisionMap.get("slot-2")?.overlapIds).toEqual(["slot-1"]);
    expect(state.collisionMap.get("slot-3")?.overlapIds).toEqual([]);
    expect(state.connectorPairs).toEqual([
      {
        key: "slot-1|slot-2",
        firstId: "slot-1",
        secondId: "slot-2",
      },
    ]);
    expect(Array.from(state.involvedIds)).toEqual(["slot-1", "slot-2"]);
    expect(state.slotById.get("slot-3")?.x).toBe(120);
  });

  it("counts each boundary-violating slot once without creating overlap connectors", () => {
    const state = buildCanvasCollisionState(
      [
        {
          id: "outside",
          x: 20,
          y: 20,
          width: 20,
          height: 20,
          rotation: 0,
          shape: "circle" as const,
        },
      ],
      5,
      undefined,
      {
        getBoundaryReasons: () => ["超出固定托盘可用区域"],
      },
    );

    expect(state.collisionErrorCount).toBe(1);
    expect(state.connectorPairs).toEqual([]);
    expect(state.collisionMap.get("outside")?.boundaryReasons).toEqual([
      "超出固定托盘可用区域",
    ]);
  });

  it("supports wider pair spacing for protected height-group boundaries", () => {
    const slots = [
      {
        id: "low",
        x: 30,
        y: 30,
        width: 25,
        height: 25,
        rotation: 0,
        shape: "circle",
      },
      {
        id: "high",
        x: 60.7,
        y: 30,
        width: 25,
        height: 25,
        rotation: 0,
        shape: "circle",
      },
    ] as const;

    expect(buildCanvasCollisionState(slots, 5).collisionErrorCount).toBe(0);

    const protectedState = buildCanvasCollisionState(slots, 5, undefined, {
      maxSpacing: 6,
      getPairSpacing: () => 6,
    });

    expect(protectedState.collisionErrorCount).toBe(1);
    expect(protectedState.collisionMap.get("low")?.overlapIds).toEqual([
      "high",
    ]);
  });
});

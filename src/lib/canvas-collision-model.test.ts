import { describe, expect, it } from "vitest";
import { buildCanvasCollisionState } from "@/lib/canvas-collision-model";

describe("canvas collision model", () => {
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

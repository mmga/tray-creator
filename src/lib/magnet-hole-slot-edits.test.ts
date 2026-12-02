import { expect, it } from "vitest";
import { applyMagnetHoleSlotMirrors, copyMagnetHoleSlotPatterns, pruneMagnetHoleTargets } from "./magnet-hole-slot-edits";
import type { MagnetHoleLayout } from "@/types/magnet-post-hole";

it("槽位镜像保持实际尺寸、复制换 ID，删除清理目标覆盖", () => {
  const layout: MagnetHoleLayout = {
    schemaVersion: 1,
    defaultPattern: { diameter: 5, depth: 2, holes: [{ id: "hole", offsetX: 4, offsetY: 2, depth: 1.5 }] },
    overridesByTargetId: {},
  };
  const source = { id: "slot", x: 10, y: 0, rotation: 0 };
  const mirrored = { ...source, x: -10 };
  const mirror = { mode: "mirror-x" as const, axisValue: 0 };
  const mirrorResult = applyMagnetHoleSlotMirrors(layout, [source], [mirrored], [{ ...mirrored, mirror }])!;
  expect(mirrorResult.overridesByTargetId.slot.holes[0])
    .toEqual({ id: "hole", offsetX: -4, offsetY: 2, depth: 1.5 });
  const copied = copyMagnetHoleSlotPatterns(mirrorResult, [mirrored], [{ ...mirrored, id: "copy" }],
    [{ sourceSlotId: "slot" }], { createId: () => "new-hole" })!;
  expect(copied.overridesByTargetId.copy.holes[0])
    .toEqual({ id: "new-hole", offsetX: -4, offsetY: 2, depth: 1.5 });
  expect(pruneMagnetHoleTargets(copied, ["copy"])?.overridesByTargetId).not.toHaveProperty("slot");
});

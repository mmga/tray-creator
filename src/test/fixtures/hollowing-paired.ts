import { CUSTOM_BOTTOM_HOLLOWING_DEFAULTS, CUSTOM_LAYOUT_DEFAULTS } from "@/lib/custom-config";
import { createFreeSlotInstance } from "@/lib/slot-instance-factory";
import type { CustomLayoutParams } from "@/types/custom-tray";

// 第一槽无磁孔，后两槽各一对偏心孔。旧网格闭合，但第三槽的磁铁座边缘有反向薄片。
export const hollowingPairedParams: CustomLayoutParams = {
  ...CUSTOM_LAYOUT_DEFAULTS,
  traySizingMode: "fixed", trayWidth: 120, trayDepth: 50, cornerRadius: 4,
  baseThickness: 3, holeDepth: 3, baseHoleStructure: "none",
  slots: [20, 60, 100].map((x, i) => createFreeSlotInstance({ id: String(i), x, y: 25, width: 25 })),
  bottomHollowing: {
    ...CUSTOM_BOTTOM_HOLLOWING_DEFAULTS,
    enabled: true,
    magnetPostHoles: {
      schemaVersion: 1,
      defaultPattern: { diameter: 4, depth: 1.5, holes: [
        { id: "one", offsetX: 4, offsetY: 4 },
        { id: "two", offsetX: -4, offsetY: -4 },
      ] },
      overridesByTargetId: { "0": { diameter: 4, depth: 1.5, holes: [] } },
    },
  },
};

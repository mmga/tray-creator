import { useMemo } from "react";
import { AlignCenterHorizontal, FlipHorizontal, Move } from "lucide-react";
import type { FreeSlot, SteppedSlot } from "@/types/custom-tray";
import type { CanvasCollisionSpacingOptions } from "@/lib/canvas-collision-model";
import type { FixedCustomTrayUsableArea } from "@/lib/custom-layout-math";
import type { SymmetryInsertSlot, SymmetrySlot } from "@/lib/layout-symmetry";
import type { CanvasSlotUpdate } from "@/lib/canvas-types";
import AlignPanel from "./canvas/AlignPanel";
import EditSidebar from "./canvas/EditSidebar";
import MirrorPanel from "./canvas/MirrorPanel";
import TransformPanel from "./canvas/TransformPanel";

interface AlignmentToolbarProps {
  selectedIds: Set<string>;
  slots: Array<FreeSlot | SteppedSlot>;
  selectedSlots?: SymmetrySlot[];
  unselectedSlots?: Array<FreeSlot | SteppedSlot>;
  onUpdateSlots: (updates: CanvasSlotUpdate[]) => void;
  onTransformPreview?: (preview: ReadonlyMap<string, CanvasSlotUpdate> | undefined) => void;
  onInsertSlots?: (slots: SymmetryInsertSlot[]) => void;
  onSymmetryUnmatched?: (unmatchedIds: string[]) => void;
  enableCopyPreview: boolean;
  spacing: number;
  trayWidth: number;
  trayDepth: number;
  distributionArea?: FixedCustomTrayUsableArea;
  getPairSpacing?: CanvasCollisionSpacingOptions<FreeSlot>["getPairSpacing"];
  activeTabId: string | null;
  onActiveTabChange: (tabId: string | null) => void;
}

export default function AlignmentToolbar({
  selectedIds,
  slots,
  selectedSlots,
  unselectedSlots,
  onUpdateSlots,
  onTransformPreview,
  onInsertSlots,
  onSymmetryUnmatched,
  enableCopyPreview,
  spacing,
  trayWidth,
  trayDepth,
  distributionArea,
  getPairSpacing,
  activeTabId,
  onActiveTabChange,
}: AlignmentToolbarProps) {
  const selected = useMemo(
    () => selectedSlots ?? (slots.filter((slot) => selectedIds.has(slot.id)) as SymmetrySlot[]),
    [selectedIds, selectedSlots, slots],
  );
  const unselected = useMemo(
    () => unselectedSlots ?? slots.filter((slot) => !selectedIds.has(slot.id)),
    [selectedIds, slots, unselectedSlots],
  );
  const tabs = [
    {
      id: "transform",
      label: "变换",
      summary: "定位、平移与旋转",
      icon: Move,
      content: (
        <TransformPanel
          selectedSlots={selected}
          trayWidth={trayWidth}
          trayDepth={trayDepth}
          onUpdateSlots={onUpdateSlots}
          onPreview={onTransformPreview}
        />
      ),
    },
    {
      id: "align",
      label: "对齐",
      summary: "边缘对齐与等距排布",
      icon: AlignCenterHorizontal,
      content: (
        <AlignPanel
          selectedSlots={selected}
          onUpdateSlots={onUpdateSlots}
          spacing={spacing}
          distributionArea={distributionArea}
          getPairSpacing={getPairSpacing}
        />
      ),
    },
    {
      id: "mirror",
      label: "镜像",
      summary: "按托盘中心轴翻转或复制选区",
      icon: FlipHorizontal,
      content: (
        <MirrorPanel
          allSlots={slots}
          selectedSlots={selected}
          unselectedSlots={unselected}
          onUpdateSlots={onUpdateSlots}
          onInsertSlots={onInsertSlots}
          onSymmetryUnmatched={onSymmetryUnmatched}
          enableCopyPreview={enableCopyPreview}
          spacing={spacing}
          getPairSpacing={getPairSpacing}
          trayWidth={trayWidth}
          trayDepth={trayDepth}
        />
      ),
    },
  ];

  return (
    <EditSidebar
      tabs={tabs}
      activeTabId={activeTabId}
      onTabChange={onActiveTabChange}
      selectionCount={selected.length}
    />
  );
}

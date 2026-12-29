"use client";

import type {
  FreeSlot,
  GroupOutlinePreview,
  SlotGroup,
  SteppedSlot,
} from "@/types/custom-tray";
import type { CanvasSlotUpdate } from "@/lib/canvas-types";
import type { CanvasCollisionState } from "@/lib/canvas-collision-model";
import type { SymmetryInsertSlot } from "@/lib/layout-symmetry";
import type { FixedCustomTrayUsableArea } from "@/lib/custom-layout-math";
import type { CustomBottomHollowingDisplay } from "@/lib/custom-bottom-hollowing";

export type LayoutEditorSlot = FreeSlot | SteppedSlot;

export interface LayoutEditorViewportModel {
  trayFrame: {
    width: number;
    depth: number;
    spacing: number;
    boundarySpacing: number;
    cornerRadius: number;
    sideBevelWidth: number;
    showEffectiveBaseplate: boolean;
    showMaxBuildBoundary: boolean;
    /** 贴合轮廓和阶梯的成品外形可能超出槽位外接框。 */
    outputSize?: { width: number; depth: number };
    fixedUsableArea?: FixedCustomTrayUsableArea;
  };
  slots: LayoutEditorSlot[];
  overlays: {
    collisionState?: CanvasCollisionState<LayoutEditorSlot>;
    boundaryLabels?: ReadonlyMap<string, string>;
    focusedGroupId?: string | null;
    groupOutlines?: GroupOutlinePreview[] | null;
    slotGroups?: SlotGroup[] | null;
    footprintWarnings?: readonly string[];
    magnetPostHoles?: readonly { key: string; x: number; y: number; radius: number }[];
    /** 底部镂空的真实保留区、镂空区与孔位叠层。 */
    bottomHollowing?: (CustomBottomHollowingDisplay & {
      /** 结构校验定位：用于高亮具体槽位与磁铁。 */
      errorSlotIds?: readonly string[];
      errorMagnetIds?: readonly string[];
    }) | null;
  };
  interactions: {
    slotHeightById?: Record<string, number>;
    slotMoveScopeResolver?: (
      draggingId: string,
      selectedIds: string[],
    ) => string[];
    /** 编辑磁铁槽状态：孔位命中优先于槽位拖动。 */
    magnetEditing?: {
      selected: { slotId: string; magnetId: string } | null;
      /** 工作态局部偏移写入；连续编辑期间只产生一条撤销记录。 */
      updateOffset: (
        slotId: string,
        magnetId: string,
        offsetX: number,
        offsetY: number,
      ) => void;
      /** 离散提交（键盘微调），独立于连续事务。 */
      commitOffset: (
        slotId: string,
        magnetId: string,
        offsetX: number,
        offsetY: number,
      ) => void;
      selectMagnet: (selection: { slotId: string; magnetId: string } | null) => void;
      removeMagnet: (slotId: string, magnetId: string) => void;
    };
  };
}

export interface LayoutEditorViewportCommands {
  updateSlotPosition: (id: string, x: number, y: number) => void;
  removeSlots: (ids: string[]) => void;
  updateSlotRotation?: (id: string, rotation: number) => void;
  updateMultipleSlots?: (updates: CanvasSlotUpdate[]) => void;
  liveUpdateMultipleSlots?: (updates: CanvasSlotUpdate[]) => void;
  insertSlots?: (slots: SymmetryInsertSlot[]) => void;
  duplicateSlots?: (ids: string[]) => string[] | void;
  undo?: () => void;
  redo?: () => void;
  saveSnapshot?: () => void;
  beginContinuousEdit?: () => boolean | void;
  commitContinuousEdit?: () => void;
  cancelContinuousEdit?: () => void;
  selectionChanged?: (ids: string[]) => void;
  editInteractionChanged?: (isInteracting: boolean) => void;
}

import * as React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildCanvasCollisionState } from "@/lib/canvas-collision-model";
import { ELLIPSE_SLOT_DEFINITIONS } from "@/lib/slot-definitions";
import AlignPanel from "@/components/canvas/AlignPanel";
import { CanvasOverlayLayer } from "@/components/canvas/CanvasOverlayLayer";
import { CanvasSlotLayer } from "@/components/canvas/CanvasSlotLayer";
import { CanvasStatusBar } from "@/components/canvas/CanvasStatusBar";
import MirrorPanel from "@/components/canvas/MirrorPanel";
import type {
  FreeSlot,
  GroupOutlinePreview,
  SlotGroup,
  SteppedSlot,
} from "@/types/custom-tray";

const { toastMock } = vi.hoisted(() => ({
  toastMock: vi.fn(),
}));

vi.mock("@/hooks/useToast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

function createSteppedSlot(overrides: Partial<SteppedSlot> = {}): SteppedSlot {
  return {
    id: "slot-1",
    x: 40,
    y: 50,
    shape: "ellipse",
    width: 40,
    height: 20,
    rotation: 170,
    groupId: "group-1",
    ...overrides,
  };
}

function createGroup(overrides: Partial<SlotGroup> = {}): SlotGroup {
  return {
    id: "group-1",
    name: "组 1",
    color: "#3b82f6",
    bottomHeight: 10,
    useGroupSmoothingRadius: false,
    groupSmoothingRadius: 60,
    useGroupDisconnectDistance: false,
    groupDisconnectDistance: 0,
    ...overrides,
  };
}

describe("MirrorPanel", { timeout: 15000 }, () => {
  beforeEach(() => {
    toastMock.mockReset();
  });

  it("mirrors selected slots and reports out-of-bounds and spacing collisions", () => {
    const selectedSlots: FreeSlot[] = [
      {
        id: "slot-1",
        x: 10,
        y: 50,
        shape: "circle",
        width: 25,
        height: 25,
        rotation: 0,
      },
    ];
    const unselectedSlots: FreeSlot[] = [
      {
        id: "slot-2",
        x: 90,
        y: 50,
        shape: "circle",
        width: 25,
        height: 25,
        rotation: 0,
      },
    ];
    const onUpdateSlots = vi.fn();

    render(
      <MirrorPanel
        allSlots={[...selectedSlots, ...unselectedSlots]}
        selectedSlots={selectedSlots}
        unselectedSlots={unselectedSlots}
        onUpdateSlots={onUpdateSlots}
        enableCopyPreview={false}
        spacing={6}
        trayWidth={100}
        trayDepth={100}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "左右镜像移动" }));

    expect(onUpdateSlots).toHaveBeenCalledWith([
      {
        id: "slot-1",
        x: 90,
        y: 50,
        rotation: 180,
        mirror: { mode: "mirror-x", axisValue: 50 },
      },
    ]);
    expect(toastMock).toHaveBeenNthCalledWith(
      1,
      "info",
      expect.stringContaining("超出托盘边界"),
    );
    expect(toastMock).toHaveBeenNthCalledWith(
      2,
      "info",
      expect.stringContaining("间距冲突"),
    );
  });

  it("镜像移动和复制都沿用源槽的跨高度间距", () => {
    const source = createSteppedSlot({ x: 20, width: 20, height: 20, shape: "circle" });
    const other = { ...source, id: "upper", x: 54, groupId: "group-2" };
    const onInsertSlots = vi.fn();
    render(<MirrorPanel
      allSlots={[source, other]} selectedSlots={[source]} unselectedSlots={[other]}
      onUpdateSlots={vi.fn()} onInsertSlots={onInsertSlots} enableCopyPreview={false}
      spacing={5} trayWidth={100} trayDepth={100}
      getPairSpacing={(a, b, gap) => a.id !== b.id ? gap + 1 : gap}
    />);
    fireEvent.click(screen.getByRole("button", { name: "左右镜像复制" }));
    expect(onInsertSlots).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "左右镜像移动" }));
    expect(toastMock).toHaveBeenCalledWith("info", expect.stringContaining("间距冲突"));
  });

  it("previews mirror-copy issues and inserts only valid mirrored slots", async () => {
    const selectedSlots: FreeSlot[] = [
      {
        id: "slot-1",
        x: 20,
        y: 50,
        shape: "circle",
        width: 25,
        height: 25,
        rotation: 0,
      },
      {
        id: "slot-2",
        x: 35,
        y: 80,
        shape: "circle",
        width: 20,
        height: 20,
        rotation: 0,
      },
    ];
    const existingDuplicate: FreeSlot = {
      id: "slot-3",
      x: 100,
      y: 50,
      shape: "circle",
      width: 25,
      height: 25,
      rotation: 180,
    };
    const onInsertSlots = vi.fn();

    const { container } = render(
      <MirrorPanel
        allSlots={[...selectedSlots, existingDuplicate]}
        selectedSlots={selectedSlots}
        unselectedSlots={[existingDuplicate]}
        onUpdateSlots={vi.fn()}
        onInsertSlots={onInsertSlots}
        enableCopyPreview={true}
        spacing={4}
        trayWidth={120}
        trayDepth={100}
      />,
    );

    await waitFor(() => {
      expect(
        container.querySelector('[data-symmetry-preview="mirror-x"]'),
      ).toHaveTextContent("左右重合1");
    });

    fireEvent.click(screen.getByRole("button", { name: "左右镜像复制" }));

    expect(onInsertSlots).toHaveBeenCalledWith([
      expect.objectContaining({
        x: 85,
        y: 80,
        shape: "circle",
        width: 20,
        height: 20,
        rotation: 180,
      }),
    ]);
    expect(toastMock).toHaveBeenCalledWith(
      "info",
      expect.stringContaining("1 个副本与现有槽位重合"),
    );
  });

  it("renders safe mirror-copy previews when both axes can insert cleanly", async () => {
    const selectedSlots: FreeSlot[] = [
      {
        id: "slot-1",
        x: 30,
        y: 30,
        shape: "ellipse",
        width: 24,
        height: 16,
        rotation: 10,
      },
    ];

    const { container } = render(
      <MirrorPanel
        allSlots={selectedSlots}
        selectedSlots={selectedSlots}
        unselectedSlots={[]}
        onUpdateSlots={vi.fn()}
        onInsertSlots={vi.fn()}
        enableCopyPreview={true}
        spacing={4}
        trayWidth={120}
        trayDepth={100}
      />,
    );

    await waitFor(() => {
      expect(
        container.querySelector('[data-symmetry-preview="mirror-x"]'),
      ).toHaveTextContent("左右安全");
      expect(
        container.querySelector('[data-symmetry-preview="mirror-y"]'),
      ).toHaveTextContent("上下安全");
    });

    expect(
      container.querySelector('[data-symmetry-preview="mirror-x"]'),
    ).toHaveClass("border-[#2a3a25]");
    expect(
      container.querySelector('[data-symmetry-preview="mirror-y"]'),
    ).toHaveClass("border-[#2a3a25]");
  });

  it("skips only spacing-collision copies while inserting remaining mirrored slots", () => {
    const selectedSlots: FreeSlot[] = [
      {
        id: "slot-1",
        x: 20,
        y: 40,
        shape: "circle",
        width: 20,
        height: 20,
        rotation: 0,
      },
      {
        id: "slot-2",
        x: 35,
        y: 80,
        shape: "circle",
        width: 20,
        height: 20,
        rotation: 0,
      },
    ];
    const collisionOnlySlot: FreeSlot = {
      id: "slot-3",
      x: 85,
      y: 80,
      shape: "circle",
      width: 20,
      height: 20,
      rotation: 0,
    };
    const onInsertSlots = vi.fn();

    render(
      <MirrorPanel
        allSlots={[...selectedSlots, collisionOnlySlot]}
        selectedSlots={selectedSlots}
        unselectedSlots={[collisionOnlySlot]}
        onUpdateSlots={vi.fn()}
        onInsertSlots={onInsertSlots}
        enableCopyPreview={false}
        spacing={4}
        trayWidth={120}
        trayDepth={100}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "左右镜像复制" }));

    expect(onInsertSlots).toHaveBeenCalledWith([
      expect.objectContaining({
        x: 100,
        y: 40,
        shape: "circle",
        width: 20,
        height: 20,
        rotation: 180,
      }),
    ]);
    expect(toastMock).toHaveBeenCalledWith(
      "info",
      expect.stringContaining("1 个副本会产生间距冲突"),
    );
    expect(toastMock).not.toHaveBeenCalledWith(
      "info",
      expect.stringContaining("与现有槽位重合"),
    );
  });

  it("checks symmetry and reports a symmetric layout", () => {
    const selectedSlots: FreeSlot[] = [
      {
        id: "slot-1",
        x: 20,
        y: 50,
        shape: "circle",
        width: 20,
        height: 20,
        rotation: 0,
      },
      {
        id: "slot-2",
        x: 80,
        y: 50,
        shape: "circle",
        width: 20,
        height: 20,
        rotation: 0,
      },
    ];

    const onSymmetryUnmatched = vi.fn();
    render(
      <MirrorPanel
        allSlots={selectedSlots}
        selectedSlots={selectedSlots}
        unselectedSlots={[]}
        onUpdateSlots={vi.fn()}
        onSymmetryUnmatched={onSymmetryUnmatched}
        enableCopyPreview={false}
        spacing={4}
        trayWidth={100}
        trayDepth={100}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "检查左右对称" }));

    expect(toastMock).toHaveBeenCalledWith(
      "success",
      expect.stringContaining("左右对称"),
    );
    expect(onSymmetryUnmatched).not.toHaveBeenCalled();
  });

  it("checks symmetry and warns about unmatched slots", () => {
    const selectedSlots: FreeSlot[] = [
      {
        id: "slot-1",
        x: 20,
        y: 50,
        shape: "circle",
        width: 20,
        height: 20,
        rotation: 0,
      },
      {
        id: "slot-2",
        x: 30,
        y: 50,
        shape: "circle",
        width: 20,
        height: 20,
        rotation: 0,
      },
    ];

    const onSymmetryUnmatched = vi.fn();
    render(
      <MirrorPanel
        allSlots={selectedSlots}
        selectedSlots={selectedSlots}
        unselectedSlots={[]}
        onUpdateSlots={vi.fn()}
        onSymmetryUnmatched={onSymmetryUnmatched}
        enableCopyPreview={false}
        spacing={4}
        trayWidth={100}
        trayDepth={100}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "检查左右对称" }));

    expect(toastMock).toHaveBeenCalledWith(
      "info",
      expect.stringContaining("2 个槽位未形成左右对称"),
    );
    expect(onSymmetryUnmatched).toHaveBeenCalledWith([
      "slot-1",
      "slot-2",
    ]);
  });
});

describe("AlignPanel", { timeout: 15000 }, () => {
  it("disables all actions when fewer than two slots are selected", () => {
    render(
      <AlignPanel
        selectedSlots={[
          {
            id: "slot-1",
            x: 20,
            y: 20,
            shape: "circle",
            width: 25,
            height: 25,
            rotation: 0,
          },
        ]}
        onUpdateSlots={vi.fn()}
        spacing={6}
      />,
    );

    expect(screen.getByRole("button", { name: "左对齐" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "水平居中对齐" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "垂直居中对齐" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "右对齐" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "顶部对齐" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "底部对齐" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "排成一排" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "排成一列" })).toBeDisabled();
    expect(screen.getByText("排布间距自动使用当前槽距 6 mm。")).toBeInTheDocument();
  });

  it("aligns selected slots and arranges them into rows or columns", () => {
    const selectedSlots: FreeSlot[] = [
      {
        id: "slot-1",
        x: 20,
        y: 20,
        shape: "circle",
        width: 25,
        height: 25,
        rotation: 0,
      },
      {
        id: "slot-2",
        x: 60,
        y: 60,
        shape: "circle",
        width: 25,
        height: 25,
        rotation: 0,
      },
      {
        id: "slot-3",
        x: 100,
        y: 30,
        shape: "circle",
        width: 25,
        height: 25,
        rotation: 0,
      },
    ];
    const onUpdateSlots = vi.fn();

    render(
      <AlignPanel
        selectedSlots={selectedSlots}
        onUpdateSlots={onUpdateSlots}
        spacing={6}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "左对齐" }));
    expect(onUpdateSlots).toHaveBeenLastCalledWith([
      { id: "slot-1", x: 20, y: 20 },
      { id: "slot-2", x: 20, y: 60 },
      { id: "slot-3", x: 20, y: 30 },
    ]);

    fireEvent.click(screen.getAllByRole("button", { name: /中/ })[0]!);
    expect(onUpdateSlots).toHaveBeenLastCalledWith([
      { id: "slot-1", x: 60, y: 20 },
      { id: "slot-2", x: 60, y: 60 },
      { id: "slot-3", x: 60, y: 30 },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "右对齐" }));
    expect(onUpdateSlots).toHaveBeenLastCalledWith([
      { id: "slot-1", x: 100, y: 20 },
      { id: "slot-2", x: 100, y: 60 },
      { id: "slot-3", x: 100, y: 30 },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "顶部对齐" }));
    expect(onUpdateSlots).toHaveBeenLastCalledWith([
      { id: "slot-1", x: 20, y: 60 },
      { id: "slot-2", x: 60, y: 60 },
      { id: "slot-3", x: 100, y: 60 },
    ]);

    fireEvent.click(screen.getAllByRole("button", { name: /中/ })[1]!);
    expect(onUpdateSlots).toHaveBeenLastCalledWith([
      { id: "slot-1", x: 20, y: 40 },
      { id: "slot-2", x: 60, y: 40 },
      { id: "slot-3", x: 100, y: 40 },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "底部对齐" }));
    expect(onUpdateSlots).toHaveBeenLastCalledWith([
      { id: "slot-1", x: 20, y: 20 },
      { id: "slot-2", x: 60, y: 20 },
      { id: "slot-3", x: 100, y: 20 },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "排成一排" }));
    expect(onUpdateSlots).toHaveBeenLastCalledWith([
      { id: "slot-1", x: expect.closeTo(28.4, 5), y: 40 },
      { id: "slot-2", x: 60, y: 40 },
      { id: "slot-3", x: expect.closeTo(91.6, 5), y: 40 },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "排成一列" }));
    expect(onUpdateSlots).toHaveBeenLastCalledWith([
      { id: "slot-1", x: 60, y: expect.closeTo(8.4, 5) },
      { id: "slot-3", x: 60, y: 40 },
      { id: "slot-2", x: 60, y: expect.closeTo(71.6, 5) },
    ]);
  });
});

describe("CanvasSlotLayer", { timeout: 15000 }, () => {
  it("renders the shared 75x42 ellipse definition with the same 2D label", () => {
    const definition = ELLIPSE_SLOT_DEFINITIONS[1]!;
    const slot = createSteppedSlot({
      width: definition.width,
      height: definition.height,
      slotDefinitionId: definition.id,
      outerOffset: definition.outerOffset,
      profileExponent: definition.profileExponent,
    });

    const { container } = render(
      <svg>
        <CanvasSlotLayer
          slots={[slot]}
          trayDepth={100}
          spacing={5}
          zoom={1}
          selectedIds={new Set([slot.id])}
          hoveredId={null}
          draggingId={null}
          steppedGroupMetaById={null}
          collisionState={buildCanvasCollisionState([slot], 5)}
          isSpacePressed={false}
          onSlotPointerDown={vi.fn()}
          onSlotPointerEnter={vi.fn()}
          onSlotPointerLeave={vi.fn()}
          onSlotRotatePointerDown={vi.fn()}
        />
      </svg>,
    );

    expect(container).toHaveTextContent("75x42");
  });

  it("renders selected stepped slots with readable labels and forwards pointer handlers", () => {
    const slot = createSteppedSlot();
    const steppedGroupMetaById = new Map([[slot.groupId, createGroup()]]);
    const collisionState = buildCanvasCollisionState([slot], 5);
    const onSlotPointerDown = vi.fn();
    const onSlotPointerEnter = vi.fn();
    const onSlotPointerLeave = vi.fn();
    const onSlotRotatePointerDown = vi.fn((event: React.PointerEvent) => {
      event.stopPropagation();
    });

    const { container } = render(
      <svg>
        <CanvasSlotLayer
          slots={[slot]}
          trayDepth={100}
          spacing={5}
          zoom={1}
          selectedIds={new Set([slot.id])}
          hoveredId={null}
          draggingId={null}
          focusedGroupId="group-2"
          steppedGroupMetaById={steppedGroupMetaById}
          collisionState={collisionState}
          isSpacePressed={false}
          onSlotPointerDown={onSlotPointerDown}
          onSlotPointerEnter={onSlotPointerEnter}
          onSlotPointerLeave={onSlotPointerLeave}
          onSlotRotatePointerDown={onSlotRotatePointerDown}
        />
      </svg>,
    );

    const translatedGroup = container.querySelector(
      'g[transform="translate(40, 50)"]',
    );
    const rotateHandle = container.querySelector("g.cursor-pointer");
    const labelGroup = container.querySelector('g[transform="rotate(10)"]');

    expect(translatedGroup).toHaveStyle({ opacity: "0.18" });
    expect(container.querySelector('path[fill="#f97316"]')).not.toBeNull();
    expect(labelGroup).not.toBeNull();
    expect(container).toHaveTextContent("40x20");
    expect(rotateHandle).not.toBeNull();

    fireEvent.pointerEnter(translatedGroup!);
    fireEvent.pointerLeave(translatedGroup!);
    fireEvent.pointerDown(translatedGroup!);
    fireEvent.pointerDown(rotateHandle!);

    expect(onSlotPointerEnter).toHaveBeenCalledWith(slot.id);
    expect(onSlotPointerLeave).toHaveBeenCalledWith(slot.id);
    expect(onSlotPointerDown).toHaveBeenCalledWith(expect.anything(), slot.id);
    expect(onSlotRotatePointerDown).toHaveBeenCalledWith(
      expect.anything(),
      slot,
    );
  });

  it("renders a flashing border for symmetry-highlighted slot ids", () => {
    const slot = createSteppedSlot();
    const collisionState = buildCanvasCollisionState([slot], 5);

    const { container } = render(
      <svg>
        <CanvasSlotLayer
          slots={[slot]}
          trayDepth={100}
          spacing={5}
          zoom={1}
          selectedIds={new Set()}
          hoveredId={null}
          draggingId={null}
          steppedGroupMetaById={null}
          collisionState={collisionState}
          isSpacePressed={false}
          symmetryHighlightIds={new Set([slot.id])}
          onSlotPointerDown={vi.fn()}
          onSlotPointerEnter={vi.fn()}
          onSlotPointerLeave={vi.fn()}
          onSlotRotatePointerDown={vi.fn()}
        />
      </svg>,
    );

    const highlight = container.querySelector('[data-symmetry-highlight="true"]');
    expect(highlight).not.toBeNull();
    expect(highlight?.querySelector("animate")).not.toBeNull();
  });

  it("does not render symmetry highlight when id is not in the set", () => {
    const slot = createSteppedSlot();
    const collisionState = buildCanvasCollisionState([slot], 5);

    const { container } = render(
      <svg>
        <CanvasSlotLayer
          slots={[slot]}
          trayDepth={100}
          spacing={5}
          zoom={1}
          selectedIds={new Set()}
          hoveredId={null}
          draggingId={null}
          steppedGroupMetaById={null}
          collisionState={collisionState}
          isSpacePressed={false}
          symmetryHighlightIds={new Set(["some-other-id"])}
          onSlotPointerDown={vi.fn()}
          onSlotPointerEnter={vi.fn()}
          onSlotPointerLeave={vi.fn()}
          onSlotRotatePointerDown={vi.fn()}
        />
      </svg>,
    );

    expect(
      container.querySelector('[data-symmetry-highlight="true"]'),
    ).toBeNull();
  });
});

describe("CanvasStatusBar", () => {
  it("单选坐标和角度保留到三位小数，与变换面板的精度一致", () => {
    render(<CanvasStatusBar trayWidth={100} trayDepth={80} zoom={1} requiredSpacing={5}
      selectedSlots={[createSteppedSlot({ x: 15.125, y: 30.4567, rotation: 27.5 })]} />);
    expect(screen.getByText(/X:15.125 Y:30.457 \| R:27.5°/)).toBeInTheDocument();
  });

  it("shows the boundary distance when exactly two slots are selected", () => {
    const slots: FreeSlot[] = [
      {
        id: "slot-1",
        x: 20,
        y: 40,
        shape: "circle",
        width: 20,
        height: 20,
        slotWidth: 20,
        slotHeight: 20,
        rotation: 0,
      },
      {
        id: "slot-2",
        x: 55,
        y: 40,
        shape: "circle",
        width: 20,
        height: 20,
        slotWidth: 20,
        slotHeight: 20,
        rotation: 0,
      },
    ];

    const { container } = render(
      <CanvasStatusBar
        trayWidth={100}
        trayDepth={80}
        zoom={1}
        selectedSlots={slots}
        requiredSpacing={5}
        collisionErrorCount={2}
        footprintWarnings={["轮廓已拆分"]}
      />,
    );

    expect(screen.getByRole("status", { name: "布局碰撞错误：2" })).toHaveTextContent("ERRORS: 2");
    expect(screen.getByText("贴合轮廓警告：轮廓已拆分")).toBeInTheDocument();
    expect(screen.getByText("圆槽净距 15 mm")).toBeInTheDocument();
    expect(screen.getByText("要求 ≥ 5 mm")).toBeInTheDocument();
    expect(screen.getByText("投影 X:15.0 Y:0.0")).toBeInTheDocument();
    expect(screen.getByText("CANVAS: 100mm × 80mm")).toHaveClass(
      "hidden",
      "sm:inline",
    );
    expect(screen.getByText("已选 2 槽")).toHaveClass(
      "max-w-full",
      "truncate",
    );
    expect(container.firstElementChild).toHaveClass("min-w-0", "gap-2");
  });
});

describe("CanvasOverlayLayer", { timeout: 15000 }, () => {
  it.each([1, 2])("折角标记正确翻转坐标、保持屏幕大小且不拦截编辑操作，缩放 %s", zoom => {
    const points = [{ x: 10, y: 20 }, { x: 60, y: 20 }, { x: 30, y: 60 }];
    const { container } = render(
      <svg>
        <CanvasOverlayLayer
          trayWidth={100} trayDepth={80} zoom={zoom}
          minX={0} minY={0} viewW={100} viewH={80}
          showEffectiveBaseplate={false}
          effectiveBaseplate={{ hasSlots: false, x: 0, y: 0, width: 0, height: 0 }}
          symmetryAxes={null} collisionState={buildCanvasCollisionState([], 5)} guideLines={[]}
          outlinePreview={[
            { key: "polygon", groupId: "polygon", color: "#8b7355", bottomHeight: 0, points, cornerMarkers: points },
            { key: "contoured", groupId: "contoured", color: "#22c55e", bottomHeight: 0, points },
          ]}
        />
      </svg>,
    );
    expect(container.querySelectorAll("[data-polygon-corner]")).toHaveLength(3);
    const marker = container.querySelector('[data-polygon-corner="1"]');
    expect(marker).toHaveAttribute("cx", "10");
    expect(marker).toHaveAttribute("cy", "60");
    expect(marker).toHaveAttribute("r", String(3 / zoom));
    expect(marker?.parentElement).toHaveAttribute("pointer-events", "none");
    expect(marker).toHaveTextContent("折角 1（忽略圆角）");
  });

  it("renders effective baseplate, symmetry guides, collision links, and focused outlines", () => {
    const slots: SteppedSlot[] = [
      createSteppedSlot({
        id: "slot-1",
        x: 20,
        y: 30,
        width: 25,
        height: 25,
        rotation: 0,
        groupId: "group-1",
      }),
      createSteppedSlot({
        id: "slot-2",
        x: 40,
        y: 30,
        width: 25,
        height: 25,
        rotation: 0,
        groupId: "group-2",
      }),
    ];
    const collisionState = buildCanvasCollisionState(slots, 5);
    const outlinePreview: GroupOutlinePreview[] = [
      {
        key: "group-1-outline",
        groupId: "group-1",
        color: "#22c55e",
        bottomHeight: 10,
        points: [
          { x: 10, y: 20 },
          { x: 30, y: 20 },
          { x: 20, y: 40 },
        ],
      },
      {
        key: "group-2-outline",
        groupId: "group-2",
        color: "#c8a84e",
        bottomHeight: 16,
        points: [
          { x: 40, y: 30 },
          { x: 60, y: 30 },
          { x: 50, y: 45 },
        ],
      },
    ];

    const { container } = render(
      <svg>
        <CanvasOverlayLayer
          trayWidth={120}
          trayDepth={100}
          zoom={1}
          minX={-20}
          minY={-20}
          viewW={160}
          viewH={140}
          showEffectiveBaseplate={true}
          effectiveBaseplate={{
            hasSlots: true,
            x: 5,
            y: 10,
            width: 80,
            height: 60,
          }}
          cornerRadius={6}
          sideBevelWidth={4}
          symmetryAxes={{ vertical: 60, horizontal: 25 }}
          collisionState={collisionState}
          focusedGroupId="group-1"
          guideLines={[
            { axis: "x", value: 15 },
            { axis: "y", value: 35 },
          ]}
          outlinePreview={outlinePreview}
        />
      </svg>,
    );

    expect(
      container.querySelector('rect[stroke="#8b7355"]'),
    ).toHaveAttribute("rx", "6");
    expect(
      container.querySelector('rect[data-bevel-edge="upper"]'),
    ).toHaveAttribute("x", "9");
    expect(
      container.querySelector('rect[data-bevel-edge="upper"]'),
    ).toHaveAttribute("rx", "2");
    expect(container.textContent).not.toContain("下沿");
    expect(
      container.querySelector('line[data-symmetry-axis="mirror-x"]'),
    ).toHaveAttribute("x1", "60");
    expect(
      container.querySelector('line[data-symmetry-axis="mirror-y"]'),
    ).toHaveAttribute("y1", "75");
    expect(container.querySelectorAll('line[stroke="#38bdf8"]')).toHaveLength(4);
    expect(container.querySelector('line[stroke="#ef4444"]')).toHaveAttribute(
      "opacity",
      "0.5",
    );
    expect(container.querySelector('path[stroke="#22c55e"]')).toHaveAttribute(
      "stroke-opacity",
      "0.85",
    );
    expect(container.querySelector('path[stroke="#22c55e"]')).toHaveAttribute(
      "d",
      "M 10.00 80.00 L 30.00 80.00 L 20.00 60.00 Z",
    );
    expect(container.querySelector('path[stroke="#c8a84e"]')).toHaveAttribute(
      "stroke-opacity",
      "0.16",
    );
  });

  it("uses the tray-outline dash style while retaining fixed-area status colors", () => {
    const slot: FreeSlot = {
      id: "outside",
      x: 10,
      y: 10,
      shape: "circle",
      width: 20,
      height: 20,
      rotation: 0,
    };
    const fixedUsableArea = {
      x: 8,
      y: 8,
      width: 84,
      depth: 64,
      cornerRadius: 4,
    };
    const renderOverlay = (collisionState: ReturnType<typeof buildCanvasCollisionState>) => (
      <svg>
        <CanvasOverlayLayer
          trayWidth={100}
          trayDepth={80}
          zoom={1}
          minX={0}
          minY={0}
          viewW={100}
          viewH={80}
          showEffectiveBaseplate={false}
          effectiveBaseplate={{ hasSlots: false, x: 0, y: 0, width: 0, height: 0 }}
          fixedUsableArea={fixedUsableArea}
          symmetryAxes={null}
          collisionState={collisionState}
          guideLines={[]}
        />
      </svg>
    );
    const { container, rerender } = render(
      renderOverlay(buildCanvasCollisionState([], 5)),
    );

    const fixedArea = container.querySelector('[data-fixed-usable-area="true"]');
    expect(fixedArea).toHaveAttribute("stroke", "#d6a84f");
    expect(fixedArea).toHaveAttribute("stroke-width", "0.2");
    expect(fixedArea).toHaveAttribute("stroke-dasharray", "0.5 0.5");

    rerender(
      renderOverlay(
        buildCanvasCollisionState([slot], 5, undefined, {
          getBoundaryReasons: () => ["超出固定托盘可用区域"],
        }),
      ),
    );
    expect(
      container.querySelector('[data-fixed-usable-area="true"]'),
    ).toHaveAttribute("stroke", "#ef4444");
  });

  it("uses a single fixed-tray outline when the usable area has no inset", () => {
    const { container } = render(
      <svg>
        <CanvasOverlayLayer
          trayWidth={100}
          trayDepth={80}
          zoom={1}
          minX={0}
          minY={0}
          viewW={100}
          viewH={80}
          showEffectiveBaseplate={false}
          effectiveBaseplate={{ hasSlots: false, x: 0, y: 0, width: 0, height: 0 }}
          fixedUsableArea={{
            x: 0,
            y: 0,
            width: 100,
            depth: 80,
            cornerRadius: 4,
          }}
          symmetryAxes={null}
          collisionState={buildCanvasCollisionState([], 0)}
          guideLines={[]}
        />
      </svg>,
    );

    expect(container.querySelectorAll("rect")).toHaveLength(1);
    expect(container.querySelector("rect")).toHaveAttribute("stroke", "#d6a84f");
    expect(container.querySelector('[data-fixed-usable-area="true"]')).toBeNull();
  });
});

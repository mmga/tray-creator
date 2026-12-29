import { act, fireEvent, renderHook } from "@testing-library/react";
import type * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useCanvasKeyboard } from "@/hooks/useCanvasKeyboard";
import type { FreeSlot } from "@/types/custom-tray";

function createSlot(id: string, x: number, y: number): FreeSlot {
  return {
    id,
    x,
    y,
    shape: "circle",
    width: 20,
    height: 20,
    rotation: 0,
  };
}

function dispatchKeyboardEvent(
  type: "keydown" | "keyup",
  init: KeyboardEventInit,
  target: EventTarget = window,
) {
  const event = new KeyboardEvent(type, {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

describe("useCanvasKeyboard", () => {
  const onUpdateSlot = vi.fn();
  const onUpdateSlots = vi.fn();
  const onRemoveSlot = vi.fn();
  const onRemoveSlots = vi.fn();
  const onDuplicateSlots = vi.fn();
  const onUndo = vi.fn();
  const onCancelInteraction = vi.fn();
  const setSelectedIds = vi.fn();
  const setIsRotating = vi.fn();
  const setIsSpacePressed = vi.fn();
  const setIsPanning = vi.fn();
  const setShowHints = vi.fn();

  let selectedIdsRef: React.RefObject<Set<string>>;
  let slotsRef: React.RefObject<FreeSlot[]>;

  beforeEach(() => {
    onUpdateSlot.mockReset();
    onUpdateSlots.mockReset();
    onRemoveSlot.mockReset();
    onRemoveSlots.mockReset();
    onDuplicateSlots.mockReset();
    onUndo.mockReset();
    onCancelInteraction.mockReset();
    setSelectedIds.mockReset();
    setIsRotating.mockReset();
    setIsSpacePressed.mockReset();
    setIsPanning.mockReset();
    setShowHints.mockReset();

    selectedIdsRef = { current: new Set(["slot-1", "slot-2"]) } as React.RefObject<Set<string>>;
    slotsRef = {
      current: [createSlot("slot-1", 10, 20), createSlot("slot-2", 30, 40)],
    } as React.RefObject<FreeSlot[]>;
  });

  it("moves selected slots with arrow keys and ignores interactive targets", () => {
    renderHook(() =>
      useCanvasKeyboard({
        selectedIdsRef,
        slotsRef,
        onUpdateSlot,
        onUpdateSlots,
        onRemoveSlot,
        onDuplicateSlots,
        onUndo,
        setSelectedIds,
        setIsRotating,
        setIsSpacePressed,
        setIsPanning,
        setShowHints,
      }),
    );

    act(() => {
      dispatchKeyboardEvent("keydown", { code: "ArrowRight" });
    });

    expect(onUpdateSlots).toHaveBeenCalledWith([
      { id: "slot-1", x: 10.1, y: 20 },
      { id: "slot-2", x: 30.1, y: 40 },
    ]);
    expect(onUpdateSlot).not.toHaveBeenCalled();

    const input = document.createElement("input");
    document.body.appendChild(input);

    act(() => {
      dispatchKeyboardEvent("keydown", { code: "ArrowLeft" }, input);
    });

    expect(onUpdateSlots).toHaveBeenCalledTimes(1);

    const button = document.createElement("button");
    document.body.appendChild(button);

    act(() => {
      dispatchKeyboardEvent("keydown", { code: "ArrowLeft" }, button);
      dispatchKeyboardEvent("keydown", { code: "Delete" }, button);
    });

    expect(onUpdateSlots).toHaveBeenCalledTimes(1);
    expect(onRemoveSlot).not.toHaveBeenCalled();
    act(() => {
      dispatchKeyboardEvent("keydown", { code: "ArrowUp", shiftKey: true });
      dispatchKeyboardEvent("keydown", { code: "ArrowLeft", altKey: true });
      dispatchKeyboardEvent("keydown", { code: "ArrowRight", ctrlKey: true });
      dispatchKeyboardEvent("keydown", { code: "ArrowDown", shiftKey: true }, input);
    });
    expect(onUpdateSlots).toHaveBeenCalledTimes(2);
    expect(onUpdateSlots).toHaveBeenLastCalledWith([
      { id: "slot-1", x: 10, y: 21 },
      { id: "slot-2", x: 30, y: 41 },
    ]);
    input.remove();
    button.remove();
  });

  it("重做支持 Ctrl/⌘+Shift+Z 和 Ctrl+Y，避开输入框、拖动和浏览器快捷键", () => {
    const onRedo = vi.fn();
    let busy = false;
    renderHook(() => useCanvasKeyboard({
      selectedIdsRef, slotsRef, onUpdateSlot, onRemoveSlot, onUndo, onRedo,
      setSelectedIds, setIsRotating, setIsSpacePressed, setIsPanning, setShowHints,
      isPointerBusy: () => busy,
    }));
    const input = document.body.appendChild(document.createElement("input"));
    const chord = { key: "Z", ctrlKey: true, shiftKey: true };
    expect(dispatchKeyboardEvent("keydown", chord).defaultPrevented).toBe(true);
    dispatchKeyboardEvent("keydown", { key: "z", metaKey: true, shiftKey: true });
    dispatchKeyboardEvent("keydown", { key: "y", ctrlKey: true });
    expect(dispatchKeyboardEvent("keydown", chord, input).defaultPrevented).toBe(false);
    input.remove();
    dispatchKeyboardEvent("keydown", { key: "y", metaKey: true });
    dispatchKeyboardEvent("keydown", { ...chord, altKey: true });
    busy = true;
    dispatchKeyboardEvent("keydown", chord);
    expect(onRedo).toHaveBeenCalledTimes(3);
    expect(onUndo).not.toHaveBeenCalled();
  });

  it("拖动时保留取消和撤销，阻止同时移动、删除或打开帮助", () => {
    renderHook(() => useCanvasKeyboard({
      selectedIdsRef, slotsRef, onUpdateSlot, onUpdateSlots, onRemoveSlot, onRemoveSlots,
      onUndo, onCancelInteraction, setSelectedIds, setIsRotating, setIsSpacePressed,
      setIsPanning, setShowHints, isPointerBusy: () => true,
    }));
    fireEvent.keyDown(window, { code: "ArrowRight", shiftKey: true });
    fireEvent.keyDown(window, { code: "Delete" });
    fireEvent.keyDown(window, { key: "?" });
    fireEvent.keyDown(window, { key: "z", metaKey: true });
    fireEvent.keyDown(window, { code: "Escape" });
    expect(onUpdateSlots).not.toHaveBeenCalled();
    expect(onRemoveSlots).not.toHaveBeenCalled();
    expect(setShowHints).not.toHaveBeenCalled();
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onCancelInteraction).toHaveBeenCalledTimes(1);
  });

  it("routes delete, duplicate, undo, escape, and hint toggles through the expected handlers", () => {
    onDuplicateSlots.mockReturnValue(["copy-1", "copy-2"]);

    renderHook(() =>
      useCanvasKeyboard({
        selectedIdsRef,
        slotsRef,
        onUpdateSlot,
        onUpdateSlots,
        onRemoveSlot,
        onRemoveSlots,
        onDuplicateSlots,
        onUndo,
        onCancelInteraction,
        setSelectedIds,
        setIsRotating,
        setIsSpacePressed,
        setIsPanning,
        setShowHints,
      }),
    );

    act(() => {
      dispatchKeyboardEvent("keydown", { key: "c", ctrlKey: true });
      dispatchKeyboardEvent("keydown", { key: "v", ctrlKey: true });
      dispatchKeyboardEvent("keydown", { key: "z", ctrlKey: true });
      dispatchKeyboardEvent("keydown", { code: "Delete" });
      dispatchKeyboardEvent("keydown", { code: "Escape" });
      dispatchKeyboardEvent("keydown", { key: "?", shiftKey: true });
    });

    expect(onDuplicateSlots).toHaveBeenCalledWith(["slot-1", "slot-2"]);
    expect(setSelectedIds).toHaveBeenCalledWith(new Set(["copy-1", "copy-2"]));
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onRemoveSlots).toHaveBeenCalledWith(["slot-1", "slot-2"]);
    expect(onRemoveSlot).not.toHaveBeenCalled();
    expect(onCancelInteraction).toHaveBeenCalledTimes(1);
    expect(setSelectedIds).toHaveBeenCalledWith(new Set());
    expect(setIsRotating).toHaveBeenCalledWith(false);
    expect(setShowHints).toHaveBeenCalledTimes(1);
    expect(setShowHints.mock.calls[0][0](false)).toBe(true);
  });

  it("tracks the space key lifecycle and does nothing while disabled", () => {
    const { rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useCanvasKeyboard({
          enabled,
          selectedIdsRef,
          slotsRef,
          onUpdateSlot,
          onRemoveSlot,
          onDuplicateSlots,
          onUndo,
          setSelectedIds,
          setIsRotating,
          setIsSpacePressed,
          setIsPanning,
          setShowHints,
        }),
      {
        initialProps: { enabled: true },
      },
    );

    let keyDownEvent!: KeyboardEvent;
    let keyUpEvent!: KeyboardEvent;
    act(() => {
      keyDownEvent = dispatchKeyboardEvent("keydown", { code: "Space" });
      keyUpEvent = dispatchKeyboardEvent("keyup", { code: "Space" });
    });

    expect(setIsSpacePressed).toHaveBeenNthCalledWith(1, true);
    expect(setIsSpacePressed).toHaveBeenNthCalledWith(2, false);
    expect(setIsPanning).toHaveBeenCalledWith(false);
    expect(keyDownEvent.defaultPrevented).toBe(true);
    expect(keyUpEvent.defaultPrevented).toBe(true);

    act(() => {
      dispatchKeyboardEvent("keydown", { code: "Space" });
      window.dispatchEvent(new Event("blur"));
    });

    expect(setIsSpacePressed).toHaveBeenNthCalledWith(3, true);
    expect(setIsSpacePressed).toHaveBeenNthCalledWith(4, false);
    expect(setIsPanning).toHaveBeenCalledTimes(2);

    act(() => {
      dispatchKeyboardEvent("keydown", { code: "Space" });
    });
    rerender({ enabled: false });

    expect(setIsSpacePressed).toHaveBeenNthCalledWith(5, true);
    expect(setIsSpacePressed).toHaveBeenNthCalledWith(6, false);
    expect(setIsPanning).toHaveBeenCalledTimes(3);

    act(() => {
      dispatchKeyboardEvent("keydown", { code: "ArrowUp" });
    });

    expect(onUpdateSlot).not.toHaveBeenCalled();
  });

  it("prevents browser copy and paste only when handling selected slots", () => {
    onDuplicateSlots.mockReturnValue(["copy-1"]);
    renderHook(() =>
      useCanvasKeyboard({
        selectedIdsRef,
        slotsRef,
        onUpdateSlot,
        onRemoveSlot,
        onDuplicateSlots,
        setSelectedIds,
        setIsRotating,
        setIsSpacePressed,
        setIsPanning,
        setShowHints,
      }),
    );

    let copyEvent!: KeyboardEvent;
    let pasteEvent!: KeyboardEvent;
    act(() => {
      copyEvent = dispatchKeyboardEvent("keydown", { key: "c", ctrlKey: true });
      pasteEvent = dispatchKeyboardEvent("keydown", { key: "v", ctrlKey: true });
    });

    expect(copyEvent.defaultPrevented).toBe(true);
    expect(pasteEvent.defaultPrevented).toBe(true);
    expect(onDuplicateSlots).toHaveBeenCalledWith(["slot-1", "slot-2"]);
  });
});

describe("useCanvasKeyboard 磁铁编辑状态", () => {
  it("编辑磁铁槽时删除键只删除当前磁铁，不删除所属槽位", () => {
    const onRemoveSlot = vi.fn();
    const onRemoveMagnet = vi.fn();
    const selectedIdsRef = { current: new Set(["slot-1"]) };
    const selectedMagnetRef = { current: { slotId: "slot-1", magnetId: "magnet-1" } };
    renderHook(() =>
      useCanvasKeyboard({
        selectedIdsRef: selectedIdsRef as never,
        slotsRef: { current: [] } as never,
        selectedMagnetRef: selectedMagnetRef as never,
        onRemoveMagnet,
        onUpdateSlot: vi.fn(),
        onRemoveSlot,
        setSelectedIds: vi.fn(),
        setIsRotating: vi.fn(),
        setIsSpacePressed: vi.fn(),
        setIsPanning: vi.fn(),
        setShowHints: vi.fn(),
      }),
    );
    fireEvent.keyDown(window, { code: "Delete", key: "Delete" });
    expect(onRemoveMagnet).toHaveBeenCalledWith("slot-1", "magnet-1");
    expect(onRemoveSlot).not.toHaveBeenCalled();
  });

  it("方向键微调当前磁铁而不是槽位", () => {
    const onNudgeMagnet = vi.fn();
    const onUpdateSlot = vi.fn();
    const selectedIdsRef = { current: new Set(["slot-1"]) };
    const selectedMagnetRef = { current: { slotId: "slot-1", magnetId: "magnet-1" } };
    renderHook(() =>
      useCanvasKeyboard({
        selectedIdsRef: selectedIdsRef as never,
        slotsRef: { current: [] } as never,
        selectedMagnetRef: selectedMagnetRef as never,
        onNudgeMagnet,
        onRemoveMagnet: vi.fn(),
        onUpdateSlot,
        onRemoveSlot: vi.fn(),
        setSelectedIds: vi.fn(),
        setIsRotating: vi.fn(),
        setIsSpacePressed: vi.fn(),
        setIsPanning: vi.fn(),
        setShowHints: vi.fn(),
      }),
    );
    fireEvent.keyDown(window, { code: "ArrowRight", key: "ArrowRight" });
    expect(onNudgeMagnet).toHaveBeenCalledWith(0.1, 0);
    fireEvent.keyDown(window, { code: "ArrowDown", shiftKey: true });
    expect(onNudgeMagnet).toHaveBeenLastCalledWith(0, -1);
    expect(onUpdateSlot).not.toHaveBeenCalled();
  });

  it("输入框内编辑时间时不截获删除键", () => {
    const onRemoveMagnet = vi.fn();
    renderHook(() =>
      useCanvasKeyboard({
        selectedIdsRef: { current: new Set(["slot-1"]) } as never,
        slotsRef: { current: [] } as never,
        selectedMagnetRef: { current: { slotId: "slot-1", magnetId: "magnet-1" } } as never,
        onRemoveMagnet,
        onUpdateSlot: vi.fn(),
        onRemoveSlot: vi.fn(),
        setSelectedIds: vi.fn(),
        setIsRotating: vi.fn(),
        setIsSpacePressed: vi.fn(),
        setIsPanning: vi.fn(),
        setShowHints: vi.fn(),
      }),
    );
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    fireEvent.keyDown(input, { code: "Delete", key: "Delete" });
    expect(onRemoveMagnet).not.toHaveBeenCalled();
    input.remove();
  });

  it("Escape 退出磁铁编辑并清除选中", () => {
    const onClearMagnetSelection = vi.fn();
    renderHook(() =>
      useCanvasKeyboard({
        selectedIdsRef: { current: new Set<string>() } as never,
        slotsRef: { current: [] } as never,
        selectedMagnetRef: { current: { slotId: "slot-1", magnetId: "magnet-1" } } as never,
        onClearMagnetSelection,
        onRemoveMagnet: vi.fn(),
        onUpdateSlot: vi.fn(),
        onRemoveSlot: vi.fn(),
        setSelectedIds: vi.fn(),
        setIsRotating: vi.fn(),
        setIsSpacePressed: vi.fn(),
        setIsPanning: vi.fn(),
        setShowHints: vi.fn(),
      }),
    );
    fireEvent.keyDown(window, { code: "Escape", key: "Escape" });
    expect(onClearMagnetSelection).toHaveBeenCalled();
  });
});

"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import type { FreeSlot } from "@/types/custom-tray";

interface UseCanvasKeyboardOptions {
  enabled?: boolean;
  isPointerBusy?: () => boolean;
  selectedIdsRef: React.RefObject<Set<string>>;
  slotsRef: React.RefObject<FreeSlot[]>;
  /** 编辑磁铁槽状态下的当前磁铁；非空时 Delete/方向键只作用于该磁铁。 */
  selectedMagnetRef?: React.RefObject<{ slotId: string; magnetId: string } | null>;
  onRemoveMagnet?: (slotId: string, magnetId: string) => void;
  onNudgeMagnet?: (dx: number, dy: number) => void;
  onClearMagnetSelection?: () => void;
  onUpdateSlot: (id: string, x: number, y: number) => void;
  onUpdateSlots?: (updates: { id: string; x: number; y: number }[]) => void;
  onRemoveSlot: (id: string) => void;
  onRemoveSlots?: (ids: string[]) => void;
  onDuplicateSlots?: (ids: string[]) => string[] | void;
  onUndo?: () => void;
  onRedo?: () => void;
  onCancelInteraction?: () => void;
  onSelectAll?: () => void;
  onFocusSelection?: () => void;
  setSelectedIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  setIsRotating: React.Dispatch<React.SetStateAction<boolean>>;
  setIsSpacePressed: React.Dispatch<React.SetStateAction<boolean>>;
  setIsPanning: React.Dispatch<React.SetStateAction<boolean>>;
  setShowHints: React.Dispatch<React.SetStateAction<boolean>>;
}

const INTERACTIVE_TARGET_SELECTOR = [
  "input",
  "textarea",
  "select",
  "button",
  "a[href]",
  "summary",
  "[role='button']",
  "[role='slider']",
  "[role='switch']",
  "[role='tab']",
  "[role='dialog']",
  "[role='alertdialog']",
].join(",");

function isInteractiveKeyboardTarget(target: EventTarget | null): boolean {
  return target instanceof Element && (
    (target instanceof HTMLElement && target.isContentEditable)
    || target.closest(INTERACTIVE_TARGET_SELECTOR) !== null
  );
}

/**
 * 画布键盘事件 hook
 *
 * 处理：Delete/Backspace 删除、撤销与重做、方向键微调、
 * Space 平移、Esc 取消、? 快捷键提示
 */
export function useCanvasKeyboard({
  enabled = true,
  isPointerBusy,
  selectedIdsRef,
  slotsRef,
  selectedMagnetRef,
  onRemoveMagnet,
  onNudgeMagnet,
  onClearMagnetSelection,
  onUpdateSlot,
  onUpdateSlots,
  onRemoveSlot,
  onRemoveSlots,
  onDuplicateSlots,
  onUndo,
  onRedo,
  onCancelInteraction,
  onSelectAll,
  onFocusSelection,
  setSelectedIds,
  setIsRotating,
  setIsSpacePressed,
  setIsPanning,
  setShowHints,
}: UseCanvasKeyboardOptions) {
  const clipboardRef = useRef<string[]>([]);
  const spaceShortcutActiveRef = useRef(false);

  const releaseSpaceShortcut = useEffectEvent(() => {
    if (!spaceShortcutActiveRef.current) return;
    spaceShortcutActiveRef.current = false;
    setIsSpacePressed(false);
    setIsPanning(false);
  });

  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || isInteractiveKeyboardTarget(event.target)) {
      return;
    }

    const command = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (command && key === "z" && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      onUndo?.();
      return;
    }
    if (event.code === "Escape") {
      event.preventDefault();
      onCancelInteraction?.();
      onClearMagnetSelection?.();
      setSelectedIds(new Set());
      setIsRotating(false);
      return;
    }
    if (isPointerBusy?.()) return;

    if (onRedo && !event.altKey && (
      (command && event.shiftKey && key === "z") ||
      (event.ctrlKey && !event.metaKey && !event.shiftKey && key === "y")
    )) {
      event.preventDefault();
      onRedo();
      return;
    }

    if (!event.altKey && !event.shiftKey) {
      if (command && key === "a" && onSelectAll) {
        event.preventDefault();
        onSelectAll();
        return;
      }
      if (!command && key === "f" && onFocusSelection) {
        event.preventDefault();
        onFocusSelection();
        return;
      }
    }

    if (event.code === "Space") {
      event.preventDefault();
      if (!event.repeat) {
        spaceShortcutActiveRef.current = true;
        setIsSpacePressed(true);
      }
    }

    const magnet = selectedMagnetRef?.current ?? null;
    if (!command && !event.altKey && event.code.startsWith("Arrow") && (magnet || selectedIdsRef.current.size)) {
      event.preventDefault();
      let dx = 0;
      let dy = 0;
      const step = event.shiftKey ? 1 : 0.1;
      if (event.code === "ArrowLeft") dx = -step;
      if (event.code === "ArrowRight") dx = step;
      if (event.code === "ArrowUp") dy = step;
      if (event.code === "ArrowDown") dy = -step;
      if (magnet) {
        onNudgeMagnet?.(dx, dy);
        return;
      }

      const updates = slotsRef.current
        .filter(slot => selectedIdsRef.current.has(slot.id))
        .map(({ id, x, y }) => ({ id, x: x + dx, y: y + dy }));
      if (onUpdateSlots) onUpdateSlots(updates);
      else updates.forEach(({ id, x, y }) => onUpdateSlot(id, x, y));
      return;
    }

    if (command && event.key === "c") {
      if (selectedIdsRef.current.size > 0) {
        event.preventDefault();
        clipboardRef.current = Array.from(selectedIdsRef.current);
      }
      return;
    }

    if (command && event.key === "v") {
      if (clipboardRef.current.length > 0 && onDuplicateSlots) {
        event.preventDefault();
        const newIds = onDuplicateSlots(clipboardRef.current);
        if (newIds) {
          setSelectedIds(new Set(newIds));
        }
      }
      return;
    }

    if (event.code === "Delete" || event.code === "Backspace") {
      // 编辑磁铁槽时删除键只删除当前磁铁，不删除所属槽位。
      if (magnet && onRemoveMagnet) {
        event.preventDefault();
        onRemoveMagnet(magnet.slotId, magnet.magnetId);
        return;
      }
      if (selectedIdsRef.current.size > 0) {
        event.preventDefault();
        const ids = Array.from(selectedIdsRef.current);
        if (onRemoveSlots) onRemoveSlots(ids);
        else ids.forEach((id) => onRemoveSlot(id));
        setSelectedIds(new Set());
      }
    }

    if (event.key === "?" || (event.key === "/" && event.shiftKey)) {
      event.preventDefault();
      setShowHints((prev: boolean) => !prev);
    }
  });

  const handleKeyUp = useEffectEvent((event: KeyboardEvent) => {
    if (event.code === "Space" && spaceShortcutActiveRef.current) {
      event.preventDefault();
      releaseSpaceShortcut();
    }
  });

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      handleKeyDown(event);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      handleKeyUp(event);
    };
    const onBlur = () => {
      releaseSpaceShortcut();
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      releaseSpaceShortcut();
    };
  }, [enabled]);
}

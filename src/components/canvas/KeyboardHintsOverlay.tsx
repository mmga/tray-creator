"use client";

import { useEffect, useEffectEvent, useId, useRef } from "react";
import { X } from "lucide-react";

const shortcuts = [
    ["点选后拖动", "移动所选凹槽"],
    ["Ctrl/⌘ + 点选", "增加或取消选择"],
    ["空白处拖动", "框选，按住 Ctrl/⌘ 追加"],
    ["Ctrl/⌘ + A", "全选当前画布的凹槽"],
    ["F", "聚焦选区"],
    ["↑ ↓ ← →", "微调位置（0.1mm）"],
    ["Shift + 方向键", "每次移动 1 mm"],
    ["Alt + 拖动", "锁定水平或竖直方向"],
    ["Shift + 拖动", "暂停吸附，可与 Alt 同用"],
    ["Shift + 旋转", "按 15° 吸附"],
    ["Ctrl/⌘ + C / V", "复制 / 粘贴选中凹槽"],
    ["Delete", "删除选中凹槽"],
    ["Ctrl/⌘ + Z", "撤销"],
    ["Ctrl/⌘ + Shift + Z", "重做，也可按 Ctrl + Y"],
    ["空格 + 拖动", "平移画布，也可用鼠标中键"],
    ["滚轮 / 双指", "以指针或双指中点缩放"],
    ["Esc", "取消操作或清除选择"],
];

interface KeyboardHintsOverlayProps {
    showHints: boolean;
    onClose: () => void;
}

export function KeyboardHintsOverlay({ showHints, onClose }: KeyboardHintsOverlayProps) {
    const titleId = useId();
    const closeButtonRef = useRef<HTMLButtonElement>(null);
    const closeOverlay = useEffectEvent(() => onClose());

    useEffect(() => {
        if (!showHints) return;

        const previouslyFocused = document.activeElement;
        closeButtonRef.current?.focus();

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Tab") {
                event.preventDefault();
                closeButtonRef.current?.focus();
                return;
            }
            if (event.key !== "Escape" && event.key !== "?" && !(event.key === "/" && event.shiftKey)) return;
            event.preventDefault();
            closeOverlay();
        };
        window.addEventListener("keydown", handleKeyDown);

        return () => {
            window.removeEventListener("keydown", handleKeyDown);
            if (
                (previouslyFocused instanceof HTMLElement || previouslyFocused instanceof SVGElement)
                && document.contains(previouslyFocused)
            ) {
                previouslyFocused.focus();
            }
        };
    }, [showHints]);

    if (!showHints) return null;

    return (
        <div
            className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm pointer-events-auto"
            role="presentation"
            onClick={(event) => {
                if (event.target === event.currentTarget) onClose();
            }}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                className="relative max-h-full overflow-y-auto bg-[#12110e] border border-[#2e2a24] rounded-sm p-4 sm:p-6 max-w-sm shadow-xl"
            >
                <button
                    ref={closeButtonRef}
                    type="button"
                    aria-label="关闭快捷键帮助"
                    onClick={onClose}
                    className="absolute right-2 top-2 flex size-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-[#1c1a16] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                >
                    <X aria-hidden="true" className="size-4" />
                </button>
                <h3 id={titleId} className="text-sm font-bold text-primary tracking-[0.15em] mb-4 text-center">
                    快捷键
                </h3>
                <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 text-[11px]">
                    {shortcuts.map(([key, action]) => (
                        <div key={key} className="contents">
                            <dt className="rounded border border-[#3d372e] bg-[#1c1a16] px-1.5 py-0.5 text-center font-mono text-[#ddbe82]">
                                <kbd>{key}</kbd>
                            </dt>
                            <dd className="text-[#c4b69f]">{action}</dd>
                        </div>
                    ))}
                </dl>
                <p className="text-[10px] text-muted-foreground/50 text-center mt-4">
                    按 Esc、? 或点击外部关闭
                </p>
            </div>
        </div>
    );
}

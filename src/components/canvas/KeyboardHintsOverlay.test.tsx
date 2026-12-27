import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { KeyboardHintsOverlay } from "./KeyboardHintsOverlay";

describe("KeyboardHintsOverlay", () => {
    it("提供对话框语义，并将焦点移入及归还给触发按钮", () => {
        const onClose = vi.fn();
        const trigger = document.createElement("button");
        document.body.appendChild(trigger);
        trigger.focus();

        const { rerender } = render(
            <KeyboardHintsOverlay showHints onClose={onClose} />,
        );

        expect(screen.getByRole("dialog", { name: "快捷键" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "关闭快捷键帮助" })).toHaveFocus();
        expect(screen.getByText("微调位置（0.1mm）")).toBeInTheDocument();

        trigger.focus();
        fireEvent.keyDown(window, { key: "Tab" });
        expect(screen.getByRole("button", { name: "关闭快捷键帮助" })).toHaveFocus();

        rerender(<KeyboardHintsOverlay showHints={false} onClose={onClose} />);
        expect(trigger).toHaveFocus();
        trigger.remove();
    });

    it("支持关闭按钮、背景、问号和 Escape 关闭", () => {
        const onClose = vi.fn();
        const { rerender } = render(
            <KeyboardHintsOverlay showHints onClose={onClose} />,
        );

        fireEvent.click(screen.getByRole("button", { name: "关闭快捷键帮助" }));
        fireEvent.click(screen.getByRole("presentation"));
        fireEvent.keyDown(window, { key: "Escape" });
        fireEvent.keyDown(window, { key: "?" });
        expect(onClose).toHaveBeenCalledTimes(4);

        rerender(<KeyboardHintsOverlay showHints={false} onClose={onClose} />);
        fireEvent.keyDown(window, { key: "Escape" });
        expect(onClose).toHaveBeenCalledTimes(4);
    });
});

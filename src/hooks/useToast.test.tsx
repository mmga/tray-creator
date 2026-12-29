import { Profiler } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, Toaster, useToast } from "@/hooks/useToast";

const triggerRenderSpy = vi.fn();

function ToastTrigger() {
  const { toast } = useToast();
  return (
    <>
      <button type="button" onClick={() => toast("info", "测试消息")}>
        添加通知
      </button>
      <button type="button" onClick={() => toast("error", "测试错误")}>
        添加错误
      </button>
      <button type="button" onClick={() => toast("error", "测试消息")}>
        添加同文错误
      </button>
      <button type="button" onClick={() => toast("success", "测试成功")}>
        添加成功
      </button>
    </>
  );
}

function renderToasts() {
  return render(
    <ToastProvider>
      <Profiler id="toast-trigger" onRender={triggerRenderSpy}>
        <ToastTrigger />
      </Profiler>
      <Toaster />
    </ToastProvider>,
  );
}

describe("ToastProvider", () => {
  beforeEach(() => {
    triggerRenderSpy.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("重复通知只保留一条，按末次触发计时，同文错误独立关闭", () => {
    vi.useFakeTimers();
    renderToasts();
    const add = screen.getByRole("button", { name: "添加通知" });
    fireEvent.click(add);
    fireEvent.click(screen.getByRole("button", { name: "添加同文错误" }));
    act(() => vi.advanceTimersByTime(3000));
    fireEvent.click(add);
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent("测试消息");
    expect(vi.getTimerCount()).toBe(2);
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("测试消息");
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.queryByRole("status")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears the auto-dismiss timer when a toast is dismissed manually", () => {
    vi.useFakeTimers();
    const clearTimeoutSpy = vi.spyOn(window, "clearTimeout");
    renderToasts();

    fireEvent.click(screen.getByRole("button", { name: "添加通知" }));
    expect(screen.getByRole("status")).toHaveTextContent("测试消息");
    fireEvent.click(screen.getByRole("button", { name: "关闭通知：测试消息" }));

    expect(screen.queryByText("测试消息")).not.toBeInTheDocument();
    expect(clearTimeoutSpy).toHaveBeenCalledTimes(1);
  });

  it("clears every outstanding timer when the provider unmounts", () => {
    vi.useFakeTimers();
    const clearTimeoutSpy = vi.spyOn(window, "clearTimeout");
    const { unmount } = renderToasts();
    fireEvent.click(screen.getByRole("button", { name: "添加通知" }));
    fireEvent.click(screen.getByRole("button", { name: "添加错误" }));

    unmount();

    expect(clearTimeoutSpy).toHaveBeenCalledTimes(2);
  });

  it("does not rerender action-only consumers when toast state changes", () => {
    renderToasts();
    expect(triggerRenderSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "添加通知" }));

    expect(screen.getByText("测试消息")).toBeInTheDocument();
    expect(triggerRenderSpy).toHaveBeenCalledTimes(1);
  });

  it("手机弹窗可单独压缩成功通知，不将导出提醒和错误归为成功", () => {
    renderToasts();
    fireEvent.click(screen.getByRole("button", { name: "添加成功" }));
    fireEvent.click(screen.getByRole("button", { name: "添加通知" }));
    fireEvent.click(screen.getByRole("button", { name: "添加错误" }));
    expect(screen.getByText("测试成功").closest('[role="status"]')).toHaveAttribute("data-toast", "success");
    expect(screen.getByText("测试消息").closest('[role="status"]')).toHaveAttribute("data-toast", "info");
    expect(screen.getByRole("alert")).toHaveAttribute("data-toast", "error");
  });

  it("仅将错误通知作为紧急告警播报", () => {
    const { container } = renderToasts();

    fireEvent.click(screen.getByRole("button", { name: "添加通知" }));
    fireEvent.click(screen.getByRole("button", { name: "添加错误" }));

    expect(screen.getByRole("status")).toHaveTextContent("测试消息");
    expect(screen.getByRole("alert")).toHaveTextContent("测试错误");
    expect(container.querySelector('[aria-label="通知"]')).toHaveClass(
      "left-4",
      "right-4",
      "max-w-[calc(100vw-2rem)]",
      "sm:left-auto",
      "sm:max-w-sm",
    );
  });
});

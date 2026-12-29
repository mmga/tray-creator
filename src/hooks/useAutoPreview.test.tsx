import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAutoPreview } from "@/hooks/useAutoPreview";

describe("useAutoPreview", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("自动预览触发前手动锻造再取消，仅等待新参数", () => {
    vi.useFakeTimers();
    const onGenerate = vi.fn();
    const { rerender } = renderHook(({ trigger, isGenerating }) =>
      useAutoPreview(trigger, { enabled: true, isGenerating, isBlocked: false, onGenerate }),
      { initialProps: { trigger: 1, isGenerating: false } },
    );
    rerender({ trigger: 1, isGenerating: true });
    rerender({ trigger: 1, isGenerating: false });
    act(() => vi.advanceTimersByTime(1000));
    expect(onGenerate).not.toHaveBeenCalled();
    rerender({ trigger: 2, isGenerating: false });
    act(() => vi.advanceTimersByTime(500));
    expect(onGenerate).toHaveBeenCalledOnce();
  });

  it("does not regenerate the same parameters whenever generation becomes idle", () => {
    vi.useFakeTimers();
    const onGenerate = vi.fn();
    const initialTrigger = { revision: 1 };
    const { rerender } = renderHook(
      ({ trigger, isGenerating }) =>
        useAutoPreview(trigger, {
          enabled: true,
          isGenerating,
          isBlocked: false,
          onGenerate,
          delayMs: 300,
        }),
      {
        initialProps: {
          trigger: initialTrigger,
          isGenerating: false,
        },
      },
    );

    act(() => vi.advanceTimersByTime(300));
    expect(onGenerate).toHaveBeenCalledTimes(1);

    rerender({ trigger: initialTrigger, isGenerating: true });
    rerender({ trigger: initialTrigger, isGenerating: false });
    act(() => vi.advanceTimersByTime(300));
    expect(onGenerate).toHaveBeenCalledTimes(1);

    rerender({ trigger: { revision: 2 }, isGenerating: false });
    act(() => vi.advanceTimersByTime(300));
    expect(onGenerate).toHaveBeenCalledTimes(2);
  });
});

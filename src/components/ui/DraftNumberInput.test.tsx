import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DraftNumberInput } from "@/components/ui/DraftNumberInput";

describe("DraftNumberInput", () => {
  it("尺寸草稿一次提交，保留超过微调步长的精度，退出和无效值不写入", () => {
    const onValueChange = vi.fn();
    const renderInput = (value: number) => <DraftNumberInput commitOnBlur value={value}
      min={30} max={5000} step={0.1} onValueChange={onValueChange} />;
    const { rerender } = render(renderInput(85.8));
    const input = screen.getByRole("spinbutton");
    const type = (value: string) => fireEvent.change(input, { target: { value } });
    act(() => input.focus());
    for (const part of ["2", "23", "235", "235.3", "235.37"]) type(part);
    expect(onValueChange).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input).not.toHaveFocus();
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith(235.37);
    rerender(renderInput(235.37));
    for (const invalid of ["", "29", "5001", "235.37"]) {
      type(invalid);
      fireEvent.blur(input);
      expect(input).toHaveValue(235.37);
    }
    act(() => input.focus());
    type("250");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue(235.37);
    expect(input).not.toHaveFocus();
    type("275");
    rerender(renderInput(300));
    fireEvent.blur(input);
    expect(input).toHaveValue(300);
    expect(onValueChange).toHaveBeenCalledTimes(1);
  });

  it("keeps an empty editing draft without committing zero", () => {
    const onValueChange = vi.fn();
    render(
      <DraftNumberInput
        aria-label="尺寸"
        value={25}
        onValueChange={onValueChange}
      />,
    );
    const input = screen.getByRole("spinbutton", { name: "尺寸" });

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "" } });

    expect(input).toHaveValue(null);
    expect(onValueChange).not.toHaveBeenCalled();

    fireEvent.blur(input);
    expect(input).toHaveValue(25);
  });

  it("commits finite values and follows external values when idle", () => {
    const onValueChange = vi.fn();
    const { rerender } = render(
      <DraftNumberInput
        aria-label="尺寸"
        value={25}
        onValueChange={onValueChange}
      />,
    );
    const input = screen.getByRole("spinbutton", { name: "尺寸" });

    fireEvent.change(input, { target: { value: "42.5" } });
    expect(onValueChange).toHaveBeenCalledWith(42.5);
    fireEvent.blur(input);

    rerender(
      <DraftNumberInput
        aria-label="尺寸"
        value={30}
        onValueChange={onValueChange}
      />,
    );
    expect(input).toHaveValue(30);
  });

  it("keeps the in-progress text when the external value changes while focused", () => {
    const onValueChange = vi.fn();
    const { rerender } = render(
      <DraftNumberInput
        aria-label="尺寸"
        value={25}
        onValueChange={onValueChange}
      />,
    );
    const input = screen.getByRole("spinbutton", { name: "尺寸" });

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "30" } });
    rerender(
      <DraftNumberInput
        aria-label="尺寸"
        value={40}
        onValueChange={onValueChange}
      />,
    );

    expect(input).toHaveValue(30);
  });
});

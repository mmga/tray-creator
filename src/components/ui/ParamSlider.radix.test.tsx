import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ParamSlider } from "@/components/ui/ParamSlider";

describe("ParamSlider with Radix Slider", () => {
  it("键盘跳转只提交一次离散编辑，不开启悬挂的连续预览", () => {
    const onChange = vi.fn();
    const begin = vi.fn();
    const preview = vi.fn();
    render(<ParamSlider label="行数" value={5} config={{ min: 1, max: 30, step: 1 }}
      onChange={onChange} onContinuousChangeStart={begin} onContinuousChange={preview} />);
    fireEvent.keyDown(screen.getByRole("slider"), { key: "End" });
    expect(onChange).toHaveBeenCalledExactlyOnceWith(30);
    expect(begin).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
  });

  it("does not call onChange while rendering a controlled value", () => {
    const onChange = vi.fn();

    render(
      <ParamSlider
        label="列数"
        value={30}
        config={{ min: 1, max: 30, step: 1 }}
        onChange={onChange}
        unit="个"
      />,
    );

    expect(onChange).not.toHaveBeenCalled();
  });

  it("does not loop when the parent stores slider changes in state", () => {
    const onRender = vi.fn();

    function StatefulHarness() {
      const [value, setValue] = useState(30);
      onRender(value);
      return (
        <ParamSlider
          label="列数"
          value={value}
          config={{ min: 1, max: 30, step: 1 }}
          onChange={setValue}
          unit="个"
        />
      );
    }

    render(<StatefulHarness />);

    expect(onRender).toHaveBeenCalledTimes(1);
  });
});

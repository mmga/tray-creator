import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BottomHollowingConfig } from "@/components/BottomHollowingConfig";
import { CUSTOM_LAYOUT_DEFAULTS } from "@/lib/custom-config";
import { planCustomBottomHollowing } from "@/lib/custom-bottom-hollowing";
import type { CustomLayoutParams } from "@/types/custom-tray";

function createParams(overrides: Partial<CustomLayoutParams> = {}): CustomLayoutParams {
  return {
    ...CUSTOM_LAYOUT_DEFAULTS,
    traySizingMode: "fixed",
    trayWidth: 120,
    trayDepth: 120,
    slots: [{
      id: "slot-1",
      x: 60,
      y: 60,
      width: 60,
      height: 60,
      rotation: 0,
      shape: "circle",
      slotWidth: 60,
      slotHeight: 60,
    }],
    bottomHollowing: {
      enabled: true,
      rimWidth: 2,
      ribWidth: 2,
      magnetWallThickness: 1,
      magnetDiameter: 5,
      magnetDepth: 2,
      magnetsBySlotId: { "slot-1": [{ id: "magnet-1", offsetX: 4, offsetY: -3 }] },
    },
    ...overrides,
  } as CustomLayoutParams;
}

function renderConfig(params = createParams()) {
  const layout = planCustomBottomHollowing({ params, centerX: 60, centerY: 60 });
  const props = {
    params,
    layout,
    selectedSlotIds: ["slot-1"],
    onOpenPatterns: vi.fn(),
    onEnabledChange: vi.fn(),
    onParamChange: vi.fn(),
    onFixBaseThickness: vi.fn(),
  };
  return { ...render(<BottomHollowingConfig {...props} />), props, layout };
}

describe("BottomHollowingConfig", () => {
  it("默认关闭时展示开关但不展示编排", () => {
    const params = createParams({
      bottomHollowing: { ...createParams().bottomHollowing!, enabled: false },
    });
    const { props } = renderConfig(params);
    const toggle = screen.getByRole("switch", { name: "启用底部镂空" });
    expect(toggle).not.toBeChecked();
    expect(screen.queryByRole("button", { name: "编辑磁铁孔" })).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(props.onEnabledChange).toHaveBeenCalledWith(true);
  });

  it("开启后展示公共结构尺寸并允许修改", () => {
    const { props } = renderConfig();
    expect(screen.getByRole("switch", { name: "启用底部镂空" })).toBeChecked();
    expect(screen.getByText("承托圈宽度")).toBeInTheDocument();
    expect(screen.getByText("连接筋宽度")).toBeInTheDocument();
    expect(screen.getByText("磁铁座侧壁厚度")).toBeInTheDocument();
    expect(screen.queryByLabelText("磁铁孔径")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("磁铁孔深")).not.toBeInTheDocument();
    expect(screen.getByText(/磁铁盲孔从凹槽面向下开孔/)).toBeInTheDocument();
    const ribInput = screen.getByLabelText("连接筋宽度") as HTMLInputElement;
    fireEvent.focus(ribInput);
    fireEvent.change(ribInput, { target: { value: "3" } });
    fireEvent.keyDown(ribInput, { key: "Enter" });
    expect(props.onParamChange).toHaveBeenCalledWith("ribWidth", 3);
  });

  it("主面板汇总孔位，并提供独立编辑入口", () => {
    const { props } = renderConfig();
    expect(screen.getByText("全盘 1 个托盘槽位 · 1 个镂空磁孔")).toBeInTheDocument();
    expect(screen.getByText("选中 1 个托盘槽位 · 1 个镂空磁孔")).toBeInTheDocument();
    expect(screen.getByText("磁铁盲孔 ⌀5 × 2 mm")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "编辑磁铁孔" }));
    expect(props.onOpenPatterns).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: "磁铁孔样式库" }));
    expect(props.onOpenPatterns).toHaveBeenCalledWith(false);
  });

  it("零磁铁槽位提示保留基础十字筋", () => {
    const params = createParams({
      bottomHollowing: {
        ...createParams().bottomHollowing!,
        magnetsBySlotId: { "slot-1": [] },
      },
    });
    renderConfig(params);
    expect(screen.getByText("选中 1 个托盘槽位 · 0 个镂空磁孔")).toBeInTheDocument();
    expect(screen.getByText("当前没有磁铁槽，保留基础十字筋")).toBeInTheDocument();
  });

  it("分开统计全盘和选中托盘槽位，空覆盖不计入镂空磁孔", () => {
    const params = createParams({ baseThickness: 3, trayWidth: 180 });
    params.slots.push({ ...params.slots[0], id: "slot-2", x: 130 });
    params.bottomHollowing!.magnetPostHoles = {
      schemaVersion: 1,
      defaultPattern: { diameter: 4, depth: 1.5, holes: [{ id: "h", offsetX: 0, offsetY: 0 }] },
      overridesByTargetId: { "slot-1": { diameter: 4, depth: 1.5, holes: [] } },
    };
    const { props, rerender } = renderConfig(params);
    expect(screen.getByText("全盘 2 个托盘槽位 · 1 个镂空磁孔")).toBeInTheDocument();
    expect(screen.getByText("选中 1 个托盘槽位 · 0 个镂空磁孔")).toBeInTheDocument();
    rerender(<BottomHollowingConfig {...props} selectedSlotIds={["slot-1", "slot-2", "已删除"]} />);
    expect(screen.getByText("选中 2 个托盘槽位 · 1 个镂空磁孔")).toBeInTheDocument();
  });

  it("结构参数无效时不把原始配置或空计划当成磁孔数量", () => {
    const params = createParams();
    params.bottomHollowing!.magnetDiameter = 0;
    const { layout } = renderConfig(params);
    expect(layout.blocked).toBe(true);
    expect(screen.getByText(/镂空结构待修正/)).toBeInTheDocument();
    expect(screen.queryByText(/个镂空磁孔/)).not.toBeInTheDocument();
  });

  it("底壁不足时显示原因并提供显式修正操作", () => {
    const params = createParams({ baseThickness: 2 });
    const { props } = renderConfig(params);
    expect(screen.getByText(/底板厚度至少需要孔深 \+ 1mm/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /将底板厚度提高到 3mm/ }));
    expect(props.onFixBaseThickness).toHaveBeenCalledWith(3);
  });

  it("未选中槽位时提示先选槽位", () => {
    const layout = planCustomBottomHollowing({
      params: createParams(),
      centerX: 60,
      centerY: 60,
    });
    render(
      <BottomHollowingConfig
        params={createParams()}
        layout={layout}
        onOpenPatterns={vi.fn()}
        onEnabledChange={vi.fn()}
        onParamChange={vi.fn()}
        onFixBaseThickness={vi.fn()}
      />,
    );
    expect(screen.getByText("选中槽位后可编辑或套用样式")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "编辑磁铁孔" })).toBeDisabled();
  });
});

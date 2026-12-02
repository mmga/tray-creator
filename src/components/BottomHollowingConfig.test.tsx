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
    selectedSlotId: "slot-1",
    selectedMagnet: null,
    onEnabledChange: vi.fn(),
    onParamChange: vi.fn(),
    onAddMagnet: vi.fn(),
    onRemoveMagnet: vi.fn(),
    onSelectMagnet: vi.fn(),
    onMagnetOffsetLive: vi.fn(),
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
    expect(screen.queryByText("磁铁槽编排")).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(props.onEnabledChange).toHaveBeenCalledWith(true);
  });

  it("开启后展示公共结构尺寸并允许修改", () => {
    const { props } = renderConfig();
    expect(screen.getByRole("switch", { name: "启用底部镂空" })).toBeChecked();
    expect(screen.getByText("承托圈宽度")).toBeInTheDocument();
    expect(screen.getByText("连接筋宽度")).toBeInTheDocument();
    expect(screen.getByText("磁铁座侧壁厚度")).toBeInTheDocument();
    expect(screen.getByText("磁铁孔径")).toBeInTheDocument();
    expect(screen.getByText("磁铁孔深")).toBeInTheDocument();
    expect(screen.getByText(/磁铁盲孔从凹槽面向下开孔/)).toBeInTheDocument();
    const ribInput = screen.getByLabelText("连接筋宽度") as HTMLInputElement;
    fireEvent.focus(ribInput);
    fireEvent.change(ribInput, { target: { value: "3" } });
    fireEvent.keyDown(ribInput, { key: "Enter" });
    expect(props.onParamChange).toHaveBeenCalledWith("ribWidth", 3);
  });

  it("展示选中槽位的磁铁列表并支持增删与局部偏移", () => {
    const { props } = renderConfig();
    expect(screen.getByText("磁铁 1")).toBeInTheDocument();
    expect(screen.getByLabelText("磁铁 1 局部 X 偏移")).toHaveValue(4);
    expect(screen.getByLabelText("磁铁 1 局部 Y 偏移")).toHaveValue(-3);

    fireEvent.change(screen.getByLabelText("磁铁 1 局部 X 偏移"), {
      target: { value: "5.5" },
    });
    expect(props.onMagnetOffsetLive).toHaveBeenCalledWith("slot-1", "magnet-1", 5.5, -3);

    fireEvent.click(screen.getByRole("button", { name: "添加磁铁槽" }));
    expect(props.onAddMagnet).toHaveBeenCalledWith("slot-1");

    fireEvent.click(screen.getByRole("button", { name: "删除第 1 个磁铁槽" }));
    expect(props.onRemoveMagnet).toHaveBeenCalledWith("slot-1", "magnet-1");
  });

  it("零磁铁槽位提示保留基础十字筋", () => {
    const params = createParams({
      bottomHollowing: {
        ...createParams().bottomHollowing!,
        magnetsBySlotId: { "slot-1": [] },
      },
    });
    renderConfig(params);
    expect(screen.getByText(/没有磁铁槽，将保留基础十字筋/)).toBeInTheDocument();
    expect(screen.getByText("当前没有磁铁槽，保留基础十字筋")).toBeInTheDocument();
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
        selectedSlotId={undefined}
        selectedMagnet={null}
        onEnabledChange={vi.fn()}
        onParamChange={vi.fn()}
        onAddMagnet={vi.fn()}
        onRemoveMagnet={vi.fn()}
        onSelectMagnet={vi.fn()}
        onMagnetOffsetLive={vi.fn()}
        onFixBaseThickness={vi.fn()}
      />,
    );
    expect(screen.getByText("先选中一个槽位再编排磁铁槽")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "添加磁铁槽" })).toBeDisabled();
  });
});
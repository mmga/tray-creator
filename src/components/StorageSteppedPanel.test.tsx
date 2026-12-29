import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StorageSteppedPanel } from "@/components/StorageSteppedPanel";
import type { UseStorageSteppedReturn } from "@/hooks/useStorageStepped";
import {
  createDefaultStorageSteppedParams,
  withStorageSteppedHeightSpec,
} from "@/lib/storage-stepped-config";
import {
  deriveStorageSteppedPlan,
  validateStorageSteppedParams,
} from "@/lib/storage-stepped-plan";
import type { StorageSteppedParams } from "@/types/storage-stepped";
import { prepareStorageSteppedLayoutImport } from "@/lib/storage-stepped-layout-import";

function createModel(params: StorageSteppedParams = createDefaultStorageSteppedParams()) {
  const plan = deriveStorageSteppedPlan(params);
  const validation = validateStorageSteppedParams(params);
  const model = {
    params,
    persistedParams: params,
    currentTray: params.trays[0],
    plan,
    validation,
    blockingReason: null,
    transactionRevision: 0,
    currentStepIndex: 0,
    parts: [],
    missingPartLabels: [],
    volume: 0,
    workerErrors: {},
    isGenerating: false,
    isExporting: false,
    isPreviewStale: false,
    canUndo: false,
    canRedo: false,
    undo: vi.fn(),
    redo: vi.fn(),
    liftedStepIndex: null,
    viewMode: "assembly",
    selectedPartId: "body",
    setHeightSpec: vi.fn(),
    setDepthPreset: vi.fn(),
    setCurrentStepIndex: vi.fn(),
    applyPreset: vi.fn(),
    addSlot: vi.fn(),
    removeSlots: vi.fn(),
    copyTrayToStep: vi.fn(),
    copyTrayFromStep: vi.fn(),
    updateInterface: vi.fn(),
    updateSlotSpacing: vi.fn(),
    updateSlotBoundarySpacing: vi.fn(),
    setHoleDepth: vi.fn(),
    updateBaseHole: vi.fn(),
    handleGenerate: vi.fn(async () => {}),
    getPartBlockingReason: vi.fn(() => null),
    prepareLayoutImport: vi.fn(),
    applyLayoutImport: vi.fn(),
  } as unknown as UseStorageSteppedReturn;
  return model;
}

function renderPanel(model: UseStorageSteppedReturn) {
  return render(
    <StorageSteppedPanel
      model={model}
      selectedSlotIds={[]}
      actions={<div data-testid="actions" />}
    />,
  );
}

describe("StorageSteppedPanel", () => {
  it("当前托盘选择封闭磁吸孔时提示复核支撑与封顶层", () => {
    const params = createDefaultStorageSteppedParams();
    params.trays[0].baseHoleStructure = "magnetic-base-hole";
    renderPanel(createModel(params));
    expect(screen.getByText(/腔内无支撑/)).toBeInTheDocument();
  });

  it("参数目录列出主体、当前托盘、槽位规则、接口与校验", async () => {
    renderPanel(createModel());
    fireEvent.pointerDown(screen.getByRole("button", { name: "参数目录" }), { button: 0, ctrlKey: false });

    const labels = (await screen.findAllByRole("menuitem"))
      .map((item) => item.getAttribute("aria-label")?.split(" · ")[0]);
    expect(labels).toEqual([
      "主体规格",
      "当前托盘",
      "槽位规则",
      "接口打样参数",
      "校验",
    ]);
  });

  it("显示主体、托盘、仓净高与理论容积摘要", () => {
    renderPanel(createModel());
    const summary = within(screen.getByTestId("panel-summary"));
    expect(summary.getByText("阶梯收纳展示台")).toBeInTheDocument();
    expect(summary.getByText("240×240×110")).toBeInTheDocument();
    expect(summary.getByText("235.4×75.4×6")).toBeInTheDocument();
    expect(summary.getByText("21.6 / 61.6 / 101.6")).toBeInTheDocument();
    expect(summary.getByText("3.087 L")).toBeInTheDocument();
    expect(within(screen.getByTestId("panel-scroll-region")).getByText("3.087 L")).toBeInTheDocument();
    expect(screen.getByTestId("actions")).toBeInTheDocument();
    expect(screen.getByText("校验通过")).toBeInTheDocument();
  });

  it("切换高度规格与当前阶", () => {
    const model = createModel();
    renderPanel(model);
    fireEvent.click(screen.getByRole("button", { name: /收纳高度.*40\/80\/120/ }));
    expect(model.setHeightSpec).toHaveBeenCalledWith("storage");

    fireEvent.click(screen.getByRole("button", { name: /^第 3 阶/ }));
    expect(model.setCurrentStepIndex).toHaveBeenCalledWith(2);
  });

  it("可以从主体规格选择 300 mm 四阶深度预设", () => {
    Element.prototype.scrollIntoView ??= vi.fn();
    const model = createModel();
    renderPanel(model);
    fireEvent.keyDown(screen.getByRole("combobox", { name: /深度预设/ }), { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("option", { name: "300 mm · 60 / 80 / 80 / 80" }));
    expect(model.setDepthPreset).toHaveBeenCalledWith("300-60-80-80-80");
  });

  it("浅阶显示单排六槽的容量，并可重新应用已选预设", () => {
    Element.prototype.scrollIntoView ??= vi.fn();
    const params = createDefaultStorageSteppedParams();
    params.interface.moduleDepth = 60;
    params.trays[0].presetId = "circle-32-five";
    const model = createModel(params);
    renderPanel(model);

    const preset = screen.getByRole("combobox", { name: "预设" });
    expect(preset).toHaveTextContent(/32 mm 单排.*最多 6 槽/);
    fireEvent.click(screen.getByRole("button", { name: "重新应用" }));
    expect(model.applyPreset).toHaveBeenCalledWith("circle-32-five");
  });

  it("添加槽位使用所选槽位定义的成品规格", () => {
    const model = createModel();
    renderPanel(model);
    fireEvent.click(screen.getByRole("button", { name: /^添加$/ }));
    expect(model.addSlot).toHaveBeenCalledWith(32);
  });

  it("非法托盘显示参数位置与错误说明，并把摘要标为错误", () => {
    const base = createDefaultStorageSteppedParams();
    const params: StorageSteppedParams = {
      ...base,
      trays: base.trays.map((tray) =>
        tray.stepIndex === 0
          ? { ...tray, holeDepth: 6.2 }
          : tray,
      ),
    };
    renderPanel(createModel(params));
    expect(screen.getByText(/1 项错误/)).toBeInTheDocument();
    expect(
      screen.getByText(/槽深必须在 0.6–5mm 之间/),
    ).toBeInTheDocument();
  });

  it("重做按钮只在有重做记录时启用", () => {
    const model = createModel();
    model.canRedo = true;
    renderPanel(model);
    expect(screen.getByRole("button", { name: "撤销" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "重做" }));
    expect(model.redo).toHaveBeenCalledOnce();
  });

  it("导入托盘布局时显示平移预览与冲突，成功后提交", async () => {
    const base = createDefaultStorageSteppedParams();
    const model = createModel(base);
    const applyMock = vi.fn();
    model.applyLayoutImport = applyMock;
    let idCounter = 0;
    model.prepareLayoutImport = vi.fn((data: unknown) =>
      prepareStorageSteppedLayoutImport(data, {
        params: base,
        stepIndex: 0,
        idFactory: { createId: () => `imported-${++idCounter}` },
      }),
    );
    const { container } = renderPanel(model);

    const customParams = {
      version: 1,
      mode: "custom",
      params: {
        trayWidth: 120,
        trayDepth: 80,
        spacing: 5,
        boundarySpacing: 5,
        baseThickness: 2,
        holeDepth: 3,
        cornerRadius: 2,
        sideBevelWidth: 0,
        slots: [
          { id: "a", x: 30, y: 40, shape: "circle", width: 25, height: 25, rotation: 0 },
          { id: "b", x: 90, y: 40, shape: "circle", width: 25, height: 25, rotation: 0 },
        ],
      },
    };
    const file = new File([JSON.stringify(customParams)], "custom.json", {
      type: "application/json",
    });
    Object.defineProperty(file, "text", {
      value: async () => JSON.stringify(customParams),
    });
    const input = container.querySelector('input[type="file"]');
    expect(input).not.toBeNull();
    fireEvent.change(input!, { target: { files: [file] } });

    await waitFor(() => {
      expect(
        screen.getByRole("img", { name: "导入布局预览" }),
      ).toBeInTheDocument();
    });
    expect(screen.getAllByText(/整体平移/).length).toBeGreaterThan(0);
    expect(screen.getByText(/布局可导入/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "确认导入" }));
    expect(applyMock).toHaveBeenCalledTimes(1);
  });

  it("接口偏离默认值时显示警告并提示不能与默认接口无条件互换", async () => {
    const base = createDefaultStorageSteppedParams();
    const params: StorageSteppedParams = {
      ...withStorageSteppedHeightSpec(base, "standard"),
      interface: { ...base.interface, bodyWidth: 260 },
    };
    renderPanel(createModel(params));
    expect(
      screen.getByText(/接口参数已偏离打样默认值/),
    ).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole("button", { name: "参数目录" }), { button: 0, ctrlKey: false });
    expect(await screen.findByRole("menuitem", {
      name: /^接口打样参数 · 偏离打样默认值 · 装配间隙 .* · 警告$/,
    })).toBeInTheDocument();
  });

  it("目录朗读接口错误，摘要一致且可跳到折叠组", async () => {
    const base = createDefaultStorageSteppedParams();
    renderPanel(createModel({
      ...base,
      interface: { ...base.interface, rimThickness: base.interface.lowerWallThickness },
    }));
    const summary = `接口校验失败 · 装配间隙 ${base.interface.assemblyClearance} mm`;
    const heading = screen.getByRole("button", { name: "接口打样参数" });
    expect(heading).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText(summary)).toBeInTheDocument();
    expect(screen.getByText(/上沿厚度必须小于下部壁厚/)).toBeInTheDocument();

    fireEvent.pointerDown(screen.getByRole("button", { name: "参数目录" }), { button: 0, ctrlKey: false });
    const item = await screen.findByRole("menuitem", { name: `接口打样参数 · ${summary} · 错误` });
    expect(within(item).getByText(summary)).toBeInTheDocument();
    expect(within(item).getByText("错误")).toBeInTheDocument();
    fireEvent.click(item);
    await waitFor(() => expect(heading).toHaveFocus());
    expect(heading).toHaveAttribute("aria-expanded", "true");
  });
});

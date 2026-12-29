import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import BaseConverterPanel from "@/components/BaseConverterPanel";
import { ToastProvider, Toaster } from "@/hooks/useToast";
import {
  BASE_CONVERTER_DEFAULTS,
  SOURCE_BASE_STANDARDS,
  SQUARE_BASE_STANDARDS,
  TARGET_BASE_STANDARDS,
  createConversionGeometrySnapshot,
} from "@/lib/base-converter-config";

function renderPanel(
  params = BASE_CONVERTER_DEFAULTS,
  overrides: Partial<React.ComponentProps<typeof BaseConverterPanel>> = {},
) {
  const props: React.ComponentProps<typeof BaseConverterPanel> = {
    params,
    updateParam: vi.fn(),
    updateParams: vi.fn(),
    beginContinuousEdit: vi.fn(() => true),
    previewParam: vi.fn(),
    commitContinuousEdit: vi.fn(),
    cancelContinuousEdit: vi.fn(),
    undo: vi.fn(),
    canUndo: false,
    actions: <div>操作区</div>,
    isGenerating: false,
    isPreviewStale: false,
    volume: 0,
    ...overrides,
  };
  return {
    ...render(
      <ToastProvider>
        <BaseConverterPanel {...props} />
        <Toaster />
      </ToastProvider>,
    ),
    props,
  };
}

describe("BaseConverterPanel", () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    window.localStorage.clear();
  });

  it("参数目录随生成类型切换可见分组", async () => {
    renderPanel();
    fireEvent.pointerDown(screen.getByRole("button", { name: "参数目录" }), { button: 0, ctrlKey: false });

    expect(
      await screen.findByRole("menuitem", { name: /底盘生成类型 · 转换底盘/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /^底盘转换 · / })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /结构参数 · 间隙 0.2 mm/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /自定义与个人规格 · \d+ 个个人规格/ })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /底盘参数/ })).toBeNull();
  });

  it.each([
    ["plain", "circle", false, true],
    ["plain", "square", false, true],
    ["push-fit", "circle", false, true],
    ["conversion", "circle", false, false],
    ["plain", "circle", true, false],
  ] as const)("按底盘类型 %s/%s 和桩孔开关 %s 提示试切朝向", (generationKind, plainBaseShape, enabled, show) => {
    renderPanel({ ...BASE_CONVERTER_DEFAULTS, generationKind, plainBaseShape, magnetPostHolesEnabled: enabled });
    expect(Boolean(screen.queryByText(/底腔朝上/))).toBe(show);
  });

  it("普通与简版只列出各自的底盘参数组", async () => {
    renderPanel({ ...BASE_CONVERTER_DEFAULTS, generationKind: "plain" });
    fireEvent.pointerDown(screen.getByRole("button", { name: "参数目录" }), { button: 0, ctrlKey: false });

    expect(
      await screen.findByRole("menuitem", { name: /普通底盘参数 · / }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /底盘转换/ })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /结构参数/ })).toBeNull();
  });

  it("简版参数摘要使用圆形规格，即使普通底盘保留的是方形", async () => {
    const params = { ...BASE_CONVERTER_DEFAULTS, generationKind: "push-fit" as const, plainBaseShape: "square" as const };
    renderPanel(params);
    fireEvent.pointerDown(screen.getByRole("button", { name: "参数目录" }), { button: 0, ctrlKey: false });

    expect(await screen.findByRole("menuitem", {
      name: `简版底盘参数 · ${params.roundBaseSnapshot.name} / 高 ${params.roundBaseSnapshot.height}mm`,
    })).toBeInTheDocument();
  });

  it("shows adjustable clearance, all structure controls, and incompatible targets remain selectable", () => {
    const source = SOURCE_BASE_STANDARDS.find((item) => item.id === "source-50x100")!;
    const target = TARGET_BASE_STANDARDS.find((item) => item.id === "target-ellipse-70x105")!;
    renderPanel({
      ...BASE_CONVERTER_DEFAULTS,
      sourceStandardId: source.id,
      targetStandardId: target.id,
      geometrySnapshot: createConversionGeometrySnapshot(source, target),
    });

    expect(screen.getAllByText("0.20 mm").length).toBeGreaterThan(0);
    expect(screen.getByText("50.40 × 100.40 mm")).toBeInTheDocument();
    expect(screen.getByText("底部保留厚度")).toBeInTheDocument();
    expect(screen.getByText("凹槽深度 / 挡边高度")).toBeInTheDocument();
    expect(screen.getByText("侧面斜面宽度")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("combobox", { name: "目标底盘" }));
    const incompatibleOption = screen
      .getAllByText("标准 · 圆形 · Ø25mm")
      .map((element) => element.closest('[role="option"]'))
      .find(Boolean);
    expect(incompatibleOption).not.toHaveAttribute("data-disabled");
  });

  it("可选用 40×40 mm 方形目标底盘", () => {
    const updateParams = vi.fn();
    renderPanel(BASE_CONVERTER_DEFAULTS, { updateParams });

    fireEvent.click(screen.getByRole("combobox", { name: "目标底盘" }));
    fireEvent.click(screen.getByRole("option", { name: "标准 · 方形 / 矩形 · 40 × 40mm" }));

    expect(updateParams.mock.calls[0][0](BASE_CONVERTER_DEFAULTS)).toMatchObject({
      targetStandardId: "target-rectangle-40x40",
      geometrySnapshot: { target: { shape: "rectangle", width: 40, depth: 40 } },
    });
  });

  it("保存并重新编辑自定义方形目标底盘", () => {
    const updateParams = vi.fn();
    const panel = renderPanel(BASE_CONVERTER_DEFAULTS, { updateParams });

    fireEvent.click(screen.getByRole("button", { name: /自定义与个人规格/ }));
    fireEvent.click(screen.getByRole("combobox", { name: "自定义目标形状" }));
    fireEvent.click(screen.getByRole("option", { name: "方形 / 矩形" }));
    fireEvent.change(screen.getByLabelText("自定义目标规格名称"), { target: { value: "自定义方底" } });
    fireEvent.change(screen.getByLabelText("短边 mm"), { target: { value: "45" } });
    fireEvent.change(screen.getByLabelText("长边 mm"), { target: { value: "45" } });
    expect(screen.queryByLabelText("丰满度指数")).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "保存并应用" })[1]);
    expect(updateParams.mock.calls[0][0](BASE_CONVERTER_DEFAULTS)).toMatchObject({
      geometrySnapshot: { target: { shape: "rectangle", width: 45, depth: 45 } },
    });
    panel.unmount();

    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "编辑个人规格 自定义方底" }));
    expect(screen.getByRole("combobox", { name: "自定义目标形状" })).toHaveTextContent("方形 / 矩形");
    expect(screen.getByLabelText("短边 mm")).toHaveValue(45);
    expect(screen.getByLabelText("长边 mm")).toHaveValue(45);
  });

  it("applies custom target axes in short-to-long order with the shared fullness default", () => {
    const updateParams = vi.fn();
    renderPanel(BASE_CONVERTER_DEFAULTS, { updateParams });

    fireEvent.click(screen.getByRole("button", { name: /自定义与个人规格/ }));
    const shortAxis = screen.getByLabelText("短轴 mm");
    const longAxis = screen.getByLabelText("长轴 mm");
    fireEvent.change(shortAxis, { target: { value: "80" } });
    fireEvent.change(longAxis, { target: { value: "40" } });
    const applyButtons = screen.getAllByRole("button", { name: "应用" });
    fireEvent.click(applyButtons[1]);

    const mutate = updateParams.mock.calls[0][0] as (
      params: typeof BASE_CONVERTER_DEFAULTS,
    ) => typeof BASE_CONVERTER_DEFAULTS;
    const next = mutate(BASE_CONVERTER_DEFAULTS);
    expect(next.geometrySnapshot.target).toMatchObject({
      shape: "ellipse",
      width: 40,
      depth: 80,
      profileExponent: 2.6,
    });
  });

  it("exposes undo without mixing personal-library deletion into parameter edits", () => {
    const undo = vi.fn();
    renderPanel(BASE_CONVERTER_DEFAULTS, { undo, canUndo: true });

    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it("switches among plain, push-fit, and conversion bases as one parameter edit", () => {
    const updateParam = vi.fn();
    renderPanel(BASE_CONVERTER_DEFAULTS, { updateParam });

    expect(screen.getByRole("button", { name: "转换底盘" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "普通底盘" }));
    fireEvent.click(screen.getByRole("button", { name: "简版底盘" }));

    expect(updateParam).toHaveBeenNthCalledWith(1, "generationKind", "plain");
    expect(updateParam).toHaveBeenNthCalledWith(2, "generationKind", "push-fit");
  });

  it("edits one of the five round base profiles without exposing conversion controls", () => {
    const updateParams = vi.fn();
    renderPanel(
      { ...BASE_CONVERTER_DEFAULTS, generationKind: "plain" },
      { updateParams },
    );

    expect(screen.getByText("首版参考值")).toBeInTheDocument();
    expect(screen.getByText("底部开腔 · 顶板/侧壁 1.2mm")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "战锤圆形底盘规格" })).toBeInTheDocument();
    expect(screen.getByLabelText("底盘总高 mm")).toHaveValue(4);
    expect(screen.getByLabelText("顶部单边内缩 mm")).toHaveValue(1.5);
    expect(screen.queryByLabelText("原底盘")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("combobox", { name: "战锤圆形底盘规格" }));
    expect(screen.getAllByRole("option")).toHaveLength(5);
    expect(screen.getByRole("option", { name: "Ø28.5mm" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "Ø40mm" }));
    const mutate = updateParams.mock.calls[0][0] as (
      params: typeof BASE_CONVERTER_DEFAULTS,
    ) => typeof BASE_CONVERTER_DEFAULTS;
    expect(mutate(BASE_CONVERTER_DEFAULTS)).toMatchObject({
      roundBaseStandardId: "round-40",
      roundBaseSnapshot: { nominalDiameter: 40, height: 4, topInset: 1.5 },
    });
  });

  it("switches a plain base to the square shape from the grid presets", () => {
    const updateParam = vi.fn();
    const updateParams = vi.fn();
    const circlePanel = renderPanel(
      { ...BASE_CONVERTER_DEFAULTS, generationKind: "plain" },
      { updateParam, updateParams },
    );

    expect(screen.getByLabelText("普通底盘底面形状")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "圆形" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "方形 / 矩形" }));
    expect(updateParam).toHaveBeenCalledWith("plainBaseShape", "square");
    circlePanel.unmount();

    renderPanel({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "plain",
      plainBaseShape: "square",
    }, { updateParams });

    expect(screen.queryByRole("combobox", { name: "战锤圆形底盘规格" }))
      .not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("combobox", { name: "战锤方形 / 矩形底盘规格" }),
    );
    expect(screen.getAllByRole("option")).toHaveLength(
      SQUARE_BASE_STANDARDS.length,
    );
    fireEvent.click(screen.getByRole("option", { name: "50 × 100mm" }));
    const mutate = updateParams.mock.calls[0][0] as (
      params: typeof BASE_CONVERTER_DEFAULTS,
    ) => typeof BASE_CONVERTER_DEFAULTS;
    expect(mutate(BASE_CONVERTER_DEFAULTS)).toMatchObject({
      squareBaseStandardId: "old-world-50x100",
      squareBaseSnapshot: { width: 50, depth: 100 },
    });
  });

  it("offers the shape switch only for the plain base", () => {
    renderPanel({ ...BASE_CONVERTER_DEFAULTS, generationKind: "push-fit" });

    expect(screen.queryByLabelText("普通底盘底面形状")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "战锤圆形底盘规格" }))
      .toBeInTheDocument();
  });

  it("shows editable hex-hole dimensions and offsets only for push-fit bases", () => {
    renderPanel({ ...BASE_CONVERTER_DEFAULTS, generationKind: "push-fit" });

    expect(screen.getByLabelText("六边孔对边距 mm")).toHaveValue(3.6);
    expect(screen.getByLabelText("孔位 X mm")).toHaveValue(7);
    expect(screen.getByLabelText("孔位 Y mm")).toHaveValue(5);
    expect(screen.getByText(/右为 \+X，上为 \+Y/)).toBeInTheDocument();
  });

  it("keeps an invalid manually entered push-fit hole editable with a clear warning", () => {
    renderPanel({
      ...BASE_CONVERTER_DEFAULTS,
      generationKind: "push-fit",
      pushFitHexHole: { acrossFlats: 3, offsetX: 30, offsetY: 0 },
    });

    expect(screen.getByRole("alert")).toHaveTextContent("至少 0.6mm 顶面壁厚");
    expect(screen.getByLabelText("孔位 X mm")).toHaveValue(30);
  });

  it("offers circular source standards", () => {
    const source = SOURCE_BASE_STANDARDS.find((item) =>
      item.id === "source-circle-20")!;
    const target = TARGET_BASE_STANDARDS.find((item) =>
      item.id === "target-circle-25")!;
    renderPanel({
      ...BASE_CONVERTER_DEFAULTS,
      sourceStandardId: source.id,
      targetStandardId: target.id,
      geometrySnapshot: createConversionGeometrySnapshot(source, target),
    });

    fireEvent.click(screen.getByRole("combobox", { name: "原底盘" }));
    expect(
      screen.getAllByText("标准 · 圆形 · Ø20mm")
        .some((element) => element.closest('[role="option"]')),
    ).toBe(true);
  });

  it.each([30, 60])("可选用 30×%i mm 方形或矩形原底盘", (depth) => {
    const updateParams = vi.fn();
    renderPanel(BASE_CONVERTER_DEFAULTS, { updateParams });

    fireEvent.click(screen.getByRole("combobox", { name: "原底盘" }));
    fireEvent.click(screen.getByRole("option", { name: `标准 · 方形 / 矩形 · 30 × ${depth}mm` }));

    const mutate = updateParams.mock.calls[0][0] as (
      params: typeof BASE_CONVERTER_DEFAULTS,
    ) => typeof BASE_CONVERTER_DEFAULTS;
    expect(mutate(BASE_CONVERTER_DEFAULTS)).toMatchObject({
      sourceStandardId: `source-30x${depth}`,
      geometrySnapshot: { source: { shape: "rectangle", fitWidth: 30, fitDepth: depth } },
    });
  });

  it("does not apply a personal specification when browser storage rejects it", () => {
    const updateParams = vi.fn();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota exceeded");
    });
    renderPanel(BASE_CONVERTER_DEFAULTS, { updateParams });

    fireEvent.click(screen.getByRole("button", { name: /自定义与个人规格/ }));
    fireEvent.click(screen.getAllByRole("button", { name: "保存并应用" })[0]);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "个人规格保存失败：quota exceeded",
    );
    expect(updateParams).not.toHaveBeenCalled();
    expect(screen.queryByText("个人规格库")).not.toBeInTheDocument();
  });
});

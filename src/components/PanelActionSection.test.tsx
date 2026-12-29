import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PanelActionSection } from "@/components/PanelActionSection";
import { MagnetHoleSummaryDialog } from "@/components/MagnetHoleSummaryDialog";
import { browserDownloadPort } from "@/lib/download-port";
import { planGridTrayConstruction } from "@/lib/flat-tray-construction";
import { DEFAULT_TRAY_PARAMS } from "@/lib/grid-config";
import type {
  ManualDraftActionAreaAdapter,
  SteppedDraftActionAreaAdapter,
  StorageSteppedDraftActionAreaAdapter,
} from "@/workspaces/draft-action-area";

const success = { status: "success" } as const;

describe("PanelActionSection", () => {
  it("固定展示锻造、导出和状态提示，并只发送意图", () => {
    const perform = vi.fn(async () => success);
    const adapter: ManualDraftActionAreaAdapter = {
      kind: "manual",
      state: {
        currentDraftId: null,
        hasUnsavedChanges: true,
        stale: true,
        generate: { state: "available" },
        exportWhole: { state: "available" },
        preview: { kind: "manual" },
      },
      perform,
    };

    render(<PanelActionSection adapter={adapter} />);
    fireEvent.click(screen.getByRole("button", { name: "开始锻造" }));
    fireEvent.click(screen.getByRole("button", { name: "导出" }));

    expect(perform).toHaveBeenCalledWith({ type: "generate" });
    expect(perform).toHaveBeenCalledWith({ type: "export-whole" });
    expect(screen.getByText("当前预览已过期，请重新锻造。")).toBeInTheDocument();
    expect(screen.getByText("有未保存修改")).toBeInTheDocument();
  });

  it("正在锻造时可发送取消意图，不会重复开始", () => {
    const perform = vi.fn(async () => success);
    const adapter: ManualDraftActionAreaAdapter = {
      kind: "manual", perform,
      state: {
        currentDraftId: null, hasUnsavedChanges: false, stale: true,
        generate: { state: "busy", label: "取消锻造" },
        exportWhole: { state: "available" }, preview: { kind: "manual" },
      },
    };
    render(<PanelActionSection adapter={adapter} />);
    fireEvent.click(screen.getByRole("button", { name: "取消锻造" }));
    expect(perform).toHaveBeenCalledExactlyOnceWith({ type: "cancel-generation" });
  });

  it("收纳展示台仅保留一个整套导出入口，注明独立零件与参数", async () => {
    const adapter: StorageSteppedDraftActionAreaAdapter = {
      kind: "storage-stepped", perform: vi.fn(async () => success),
      state: {
        currentDraftId: null, hasUnsavedChanges: false, stale: false, preview: { kind: "manual" },
        generate: { state: "available" }, exportWhole: { state: "available" },
        exportBody: { state: "available" }, exportTray: { state: "available" },
      },
    };
    render(<PanelActionSection adapter={adapter} />);
    fireEvent.pointerDown(screen.getByRole("button", { name: "导出" }), { button: 0, ctrlKey: false });
    const items = await screen.findAllByRole("menuitem");
    expect(items.map(item => item.textContent)).toEqual(["全部零件（STL + JSON）", "主体 STL", "当前托盘 STL"]);
    fireEvent.click(items[0]);
    expect(adapter.perform).toHaveBeenCalledExactlyOnceWith({ type: "export-whole" });
  });

  it("导出期间只禁用当前目标，保留取消锻造、分件与磁孔清单", async () => {
    const adapter: SteppedDraftActionAreaAdapter = {
      kind: "stepped", perform: vi.fn(async () => success),
      state: {
        currentDraftId: null, hasUnsavedChanges: false, stale: false,
        generate: { state: "busy", label: "取消锻造" }, preview: { kind: "manual" },
        exportWhole: { state: "busy", label: "导出中" }, exportSplit: { state: "available" },
      },
    };
    const plan = planGridTrayConstruction(DEFAULT_TRAY_PARAMS).baseHoles;
    render(<PanelActionSection adapter={adapter} magnetHoles={{ mode: "stepped", slotCount: 10, plan }} />);
    expect(screen.getByRole("button", { name: "取消锻造" })).toBeEnabled();
    const trigger = screen.getByRole("button", { name: "导出中" });
    expect(trigger).toHaveAttribute("aria-busy", "true");
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    expect(await screen.findByRole("menuitem", { name: "完整 STL" })).toHaveAttribute("data-disabled");
    fireEvent.click(screen.getByRole("menuitem", { name: "分件 STL" }));
    expect(adapter.perform).toHaveBeenCalledExactlyOnceWith({ type: "export-split" });
    fireEvent.pointerDown(screen.getByRole("button", { name: "更多操作" }), { button: 0, ctrlKey: false });
    expect(await screen.findByRole("menuitem", { name: "磁孔清单" })).not.toHaveAttribute("data-disabled");
  });

  it("阶梯分件能力将导出收拢为菜单，并直接消费分件 Availability", async () => {
    const adapter: SteppedDraftActionAreaAdapter = {
      kind: "stepped",
      state: {
        currentDraftId: null,
        hasUnsavedChanges: false,
        stale: false,
        generate: { state: "available" },
        exportWhole: { state: "available" },
        exportSplit: { state: "blocked", reason: "至少需要两个分组且存在凹槽" },
        preview: { kind: "manual" },
      },
      perform: vi.fn(async () => success),
    };

    render(<PanelActionSection adapter={adapter} />);
    fireEvent.pointerDown(screen.getByRole("button", { name: "导出" }), { button: 0, ctrlKey: false });

    expect(await screen.findByText("完整 STL")).toBeInTheDocument();
    const splitItem = screen.getByText("分件 STL").closest('[role="menuitem"]');
    expect(splitItem).toHaveAttribute("data-disabled");
    expect(splitItem).toHaveAttribute("title", "至少需要两个分组且存在凹槽");
    expect(screen.getByRole("status")).toHaveTextContent(
      "分件导出：至少需要两个分组且存在凹槽",
    );
  });

  it("相同阻断原因只读一次，不同原因分别标明操作，不能锻造时不催促重试", () => {
    const blocked = { state: "blocked", reason: "请先调整槽位" } as const;
    const adapter: SteppedDraftActionAreaAdapter = {
      kind: "stepped",
      state: {
        currentDraftId: null, hasUnsavedChanges: false, stale: true,
        generate: blocked, exportWhole: blocked,
        exportSplit: { state: "blocked", reason: "请启用分件" },
        preview: { kind: "manual" },
      },
      perform: vi.fn(async () => success),
    };
    render(<PanelActionSection adapter={adapter} />);
    expect(screen.getByRole("status").textContent)
      .toBe("暂不可操作：锻造、完整导出：请先调整槽位；分件导出：请启用分件");
    expect(screen.getByText("当前预览已过期。")).toBeInTheDocument();
  });

  it.each(["镂空磁孔", "磁铁桩孔"])("清单按实际孔型汇总%s并提示逐层核对盲孔深度", async label => {
    render(<MagnetHoleSummaryDialog
      summary={{ slotCount: 3, rows: [{ label, diameter: 4, depth: 1.5, count: 4, perStep: [] }] }}
      onClose={vi.fn()} returnFocus={vi.fn()}
    />);
    const dialog = await screen.findByRole("dialog", { name: "磁孔清单" });
    expect(dialog).toHaveTextContent(`3 个托盘槽位，共 4 个${label}`);
    expect(dialog).toHaveTextContent("逐层核对盲孔深度");
    expect(dialog).not.toHaveTextContent("腔内无支撑");
  });

  it("打开磁孔清单后保留这次统计，重新打开读取最新计划，空清单不提供下载", async () => {
    const adapter: ManualDraftActionAreaAdapter = {
      kind: "manual",
      state: {
        currentDraftId: null, hasUnsavedChanges: false, stale: true,
        generate: { state: "available" }, exportWhole: { state: "available" },
        preview: { kind: "manual" },
      },
      perform: vi.fn(async () => success),
    };
    const download = vi.spyOn(browserDownloadPort, "downloadBlob").mockImplementation(() => {});
    const plan = planGridTrayConstruction(DEFAULT_TRAY_PARAMS).baseHoles;
    const { rerender } = render(<PanelActionSection adapter={adapter} magnetHoles={{ mode: "grid", slotCount: 10, plan }} />);
    async function show() {
      fireEvent.pointerDown(screen.getByRole("button", { name: "更多操作" }), { button: 0, ctrlKey: false });
      fireEvent.click(await screen.findByRole("menuitem", { name: "磁孔清单" }));
      return screen.findByRole("dialog", { name: "磁孔清单" });
    }
    const dialog = await show();
    expect(dialog).toHaveTextContent("10 个托盘槽位，共 10 个磁吸孔（每槽 1 个）");
    expect(dialog).toHaveTextContent("腔底 1.2 mm · 腔顶 2.4 mm");
    expect(dialog).toHaveTextContent("腔内无支撑");
    expect(dialog).not.toHaveTextContent("盲孔深度");
    rerender(<PanelActionSection adapter={adapter} magnetHoles={{ mode: "grid", slotCount: 2, plan: { ...plan, instructions: [] } }} />);
    expect(dialog).toHaveTextContent("10 个托盘槽位");
    fireEvent.click(screen.getByRole("button", { name: "下载 CSV" }));
    expect(download).toHaveBeenCalledWith(expect.any(Blob), "磁孔清单.csv");
    fireEvent.click(screen.getByRole("button", { name: "关闭清单" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "更多操作" })).toHaveFocus());
    expect(await show()).toHaveTextContent("当前方案没有启用的磁孔");
    expect(screen.queryByText(/腔内无支撑/)).not.toBeInTheDocument();
    expect(screen.queryByText(/盲孔深度/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "下载 CSV" })).not.toBeInTheDocument();
    expect(adapter.perform).not.toHaveBeenCalled();
  });

  it("展示适配阻断原因并禁用锻造、完整导出与磁孔清单", async () => {
    const reason = "底板孔位不适配：侧壁不足";
    const adapter: ManualDraftActionAreaAdapter = {
      kind: "manual",
      state: {
        currentDraftId: null,
        hasUnsavedChanges: false,
        stale: false,
        generate: { state: "blocked", reason },
        exportWhole: { state: "blocked", reason },
        preview: { kind: "manual" },
      },
      perform: vi.fn(async () => success),
    };

    const plan = planGridTrayConstruction(DEFAULT_TRAY_PARAMS).baseHoles;
    render(<PanelActionSection adapter={adapter} magnetHoles={{ mode: "grid", slotCount: 10, plan }} />);

    expect(screen.getByRole("button", { name: "开始锻造" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "开始锻造" })).toHaveAttribute("title", reason);
    expect(screen.getByRole("button", { name: "导出" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "导出" })).toHaveAttribute("title", reason);
    expect(screen.getByRole("status").textContent).toBe(`暂不可操作：锻造、完整导出：${reason}`);
    fireEvent.pointerDown(screen.getByRole("button", { name: "更多操作" }), { button: 0, ctrlKey: false });
    const menuItem = await screen.findByRole("menuitem", { name: "磁孔清单" });
    expect(menuItem).toHaveAttribute("data-disabled");
    expect(menuItem).toHaveAttribute("title", reason);
  });
});

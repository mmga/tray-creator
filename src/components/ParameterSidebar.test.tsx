import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Ruler, Wrench } from "lucide-react";
import { PanelShell } from "@/components/PanelShell";
import { ParameterAnchor } from "@/components/ParameterSidebar";
import { PanelActionSection } from "@/components/PanelActionSection";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { ParamSlider } from "@/components/ui/ParamSlider";
import { parameterSidebarStorageKey } from "@/lib/parameter-sidebar-prefs";
import type { ManualDraftActionAreaAdapter } from "@/workspaces/draft-action-area";
import type { ParameterSectionEntry } from "@/types/parameter-sidebar";
import { useRef } from "react";

const SECTIONS: ParameterSectionEntry[] = [
  { id: "layout", label: "布局编辑", summary: "3 个凹槽", collapsible: true },
  { id: "manufacturing", label: "制造结构", summary: "底厚 3 mm", collapsible: true },
];

function renderPanel(mode = "custom", sections = SECTIONS, sessionKey?: number) {
  return render(
    <PanelShell
      summary={<div>结果摘要</div>}
      actions={<button type="button">开始锻造</button>}
      sidebar={{ mode, sections, sessionKey }}
    >
      <SectionHeader icon={Ruler} title="布局编辑" collapsible defaultOpen sectionId="layout">
        <div>布局内容</div>
      </SectionHeader>
      <SectionHeader icon={Wrench} title="制造结构" collapsible defaultOpen={false} sectionId="manufacturing">
        <div>制造内容</div>
      </SectionHeader>
    </PanelShell>,
  );
}

async function openDirectory() {
  const trigger = screen.getByRole("button", { name: "参数目录" });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  await screen.findByRole("menu");
  return trigger;
}

describe("PanelShell 参数目录", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("列出当前组摘要，选择后打开目标并聚焦标题", async () => {
    renderPanel();
    await openDirectory();

    const item = screen.getByRole("menuitem", { name: "制造结构 · 底厚 3 mm" });
    fireEvent.click(item);

    const heading = screen.getByRole("button", { name: "制造结构" });
    await waitFor(() => expect(heading).toHaveAttribute("aria-expanded", "true"));
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByText("制造内容")).toBeInTheDocument();
  });

  it("定位后手动收起分组时，不把滚动位置拉回原目标", async () => {
    renderPanel();
    await openDirectory();
    fireEvent.click(screen.getByRole("menuitem", { name: /布局编辑/ }));

    const heading = screen.getByRole("button", { name: "布局编辑" });
    await waitFor(() => expect(heading).toHaveFocus());
    fireEvent.click(heading);
    const region = screen.getByTestId("panel-scroll-region");
    region.scrollTop = 200;
    fireEvent.transitionEnd(screen.getByText("布局内容").closest("[data-parameter-section-content]")!);

    expect(region.scrollTop).toBe(200);
  });

  it("手动收起按模式记忆，目录临时展开不覆盖手动偏好", async () => {
    const first = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "制造结构" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "制造结构" })).toHaveAttribute("aria-expanded", "true"),
    );
    fireEvent.click(screen.getByRole("button", { name: "制造结构" }));
    expect(screen.getByRole("button", { name: "制造结构" })).toHaveAttribute("aria-expanded", "false");
    expect(JSON.parse(window.localStorage.getItem(parameterSidebarStorageKey("custom"))!)).toEqual({
      manufacturing: false,
    });

    await openDirectory();
    fireEvent.click(screen.getByRole("menuitem", { name: /制造结构/ }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "制造结构" })).toHaveAttribute("aria-expanded", "true"),
    );

    first.unmount();
    renderPanel();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "制造结构" })).toHaveAttribute("aria-expanded", "false"),
    );
  });

  it("不同模式的展开偏好互不覆盖", async () => {
    const first = renderPanel("custom");
    fireEvent.click(screen.getByRole("button", { name: "制造结构" }));
    expect(JSON.parse(window.localStorage.getItem(parameterSidebarStorageKey("custom"))!)).toEqual({
      manufacturing: true,
    });
    first.unmount();

    renderPanel("grid");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "制造结构" })).toHaveAttribute("aria-expanded", "false"),
    );
    expect(window.localStorage.getItem(parameterSidebarStorageKey("grid"))).toBeNull();
  });

  it("Esc 关闭目录后焦点回到目录按钮", async () => {
    renderPanel();
    const trigger = await openDirectory();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("会话替换后清理临时展开，保留手动偏好", async () => {
    const view = renderPanel("custom", SECTIONS, 1);
    await openDirectory();
    fireEvent.click(screen.getByRole("menuitem", { name: /制造结构/ }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "制造结构" })).toHaveAttribute("aria-expanded", "true"),
    );

    view.rerender(
      <PanelShell
        summary={<div>结果摘要</div>}
        actions={<button type="button">开始锻造</button>}
        sidebar={{ mode: "custom", sections: SECTIONS, sessionKey: 2 }}
      >
        <SectionHeader icon={Ruler} title="布局编辑" collapsible defaultOpen sectionId="layout">
          <div>布局内容</div>
        </SectionHeader>
        <SectionHeader icon={Wrench} title="制造结构" collapsible defaultOpen={false} sectionId="manufacturing">
          <div>制造内容</div>
        </SectionHeader>
      </PanelShell>,
    );

    expect(screen.getByRole("button", { name: "制造结构" })).toHaveAttribute("aria-expanded", "false");
  });

  it("从目录定位间距时展开布局并聚焦对应数值框", async () => {
    render(
      <PanelShell summary="结果" actions={null} sidebar={{ mode: "grid", sections: [
        { id: "layout", label: "布局", collapsible: true },
        { id: "spacing", label: "X 轴凹槽间距", parentSectionId: "layout" },
      ] }}>
        <SectionHeader icon={Ruler} title="布局" collapsible defaultOpen={false} sectionId="layout">
          <ParamSlider sectionId="spacing" label="X 轴凹槽间距" value={0}
            config={{ min: 0, max: 10, step: 0.1 }} onChange={vi.fn()} />
        </SectionHeader>
      </PanelShell>,
    );
    await openDirectory();
    fireEvent.click(screen.getByRole("menuitem", { name: "X 轴凹槽间距" }));
    await waitFor(() => expect(screen.getByRole("spinbutton", { name: "X 轴凹槽间距" })).toHaveFocus());
  });

  it("目标锚点缺失时退到仍可见的父组标题", async () => {
    render(
      <PanelShell
        summary={<div>结果摘要</div>}
        actions={<div />}
        sidebar={{
          mode: "stepped",
          sections: [
            { id: "groups", label: "分组管理", collapsible: true },
            {
              id: "current-group",
              label: "当前组设置",
              parentSectionId: "groups",
            },
          ],
        }}
      >
        <SectionHeader icon={Wrench} title="分组管理" collapsible defaultOpen={false} sectionId="groups">
          <div>分组内容</div>
        </SectionHeader>
      </PanelShell>,
    );

    await openDirectory();
    fireEvent.click(screen.getByRole("menuitem", { name: "当前组设置" }));

    const groupsHeading = screen.getByRole("button", { name: "分组管理" });
    await waitFor(() => expect(groupsHeading).toHaveFocus());
    expect(groupsHeading).toHaveAttribute("aria-expanded", "true");
  });

  it("面板根组件可用桥接锚点定位 Provider 之外的控件", async () => {
    function PanelWithAnchor() {
      const buttonRef = useRef<HTMLButtonElement>(null);
      return (
        <PanelShell
          summary={<div>结果摘要</div>}
          actions={<div />}
          sidebar={{
            mode: "stepped",
            sections: [
              { id: "groups", label: "分组管理", collapsible: true },
              {
                id: "current-group",
                label: "当前组设置",
                summary: "组 1",
                parentSectionId: "groups",
              },
            ],
          }}
        >
          <ParameterAnchor id="current-group" target={buttonRef} targetKey="group-1" />
          <button ref={buttonRef} type="button">组 1</button>
          <SectionHeader icon={Wrench} title="分组管理" collapsible defaultOpen={false} sectionId="groups">
            <div>分组内容</div>
          </SectionHeader>
        </PanelShell>
      );
    }
    render(<PanelWithAnchor />);

    await openDirectory();
    fireEvent.click(screen.getByRole("menuitem", { name: "当前组设置 · 组 1" }));

    const groupButton = screen.getByRole("button", { name: "组 1" });
    await waitFor(() => expect(groupButton).toHaveFocus());
    expect(screen.getByRole("button", { name: "分组管理" })).toHaveAttribute("aria-expanded", "true");
  });

  it("锻造区的可定位诊断一步打开目标组", async () => {
    const adapter: ManualDraftActionAreaAdapter = {
      kind: "manual",
      state: {
        currentDraftId: null,
        hasUnsavedChanges: false,
        stale: false,
        generate: { state: "blocked", reason: "底壁不足" },
        exportWhole: { state: "blocked", reason: "底壁不足" },
        preview: { kind: "manual" },
      },
      perform: vi.fn(async () => ({ status: "success" as const })),
    };

    render(
      <PanelShell
        summary={<div>结果摘要</div>}
        actions={<PanelActionSection adapter={adapter} />}
        sidebar={{
          mode: "custom",
          sections: SECTIONS,
          issue: { message: "底壁不足", severity: "error", sectionId: "manufacturing" },
        }}
      >
        <SectionHeader icon={Wrench} title="制造结构" collapsible defaultOpen={false} sectionId="manufacturing">
          <div>制造内容</div>
        </SectionHeader>
      </PanelShell>,
    );

    const actionBar = within(screen.getByTestId("panel-action-bar"));
    expect(actionBar.queryByText(/暂不可操作/)).toBeNull();
    fireEvent.click(actionBar.getByRole("button", { name: "查看参数" }));

    const heading = screen.getByRole("button", { name: "制造结构" });
    await waitFor(() => expect(heading).toHaveAttribute("aria-expanded", "true"));
    await waitFor(() => expect(heading).toHaveFocus());
  });
});

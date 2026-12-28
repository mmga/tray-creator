import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import MagnetPostHoleEditor from "./MagnetPostHoleEditor";
import { readMagnetHolePatternLibrary, writeMagnetHolePatternLibrary } from "@/lib/magnet-hole-pattern-library";

it("横向放不下时按独立孔径向纵向添加，一步撤销只移除新孔", () => {
  render(<MagnetPostHoleEditor onClose={vi.fn()}
    targetReference={{ shape: "rectangle", width: 8, height: 40 }}
    initialPattern={{ diameter: 5, depth: 2, holes: [{ id: "a", diameter: 8, offsetX: 0, offsetY: 0 }] }} />);
  fireEvent.click(screen.getByRole("button", { name: "添加孔" }));
  expect(screen.getByLabelText("孔 2 X")).toHaveValue(0);
  expect(screen.getByLabelText("孔 2 Y")).toHaveValue(7.1);
  fireEvent.click(screen.getByRole("button", { name: "撤销孔位编辑" }));
  expect(screen.getByLabelText("孔 1 X")).toHaveValue(0);
  expect(screen.queryByLabelText("孔 2 X")).toBeNull();
});

it.each([
  { shape: "circle" as const, width: 18, height: 18, count: 5 },
  { shape: "circle" as const, width: 25.2, height: 25.2, count: 9 },
  { shape: "rectangle" as const, width: 80, height: 3, count: 0 },
])("自动放孔不超出 $width × $height 参考轮廓", ({ count, ...reference }) => {
  render(<MagnetPostHoleEditor onClose={vi.fn()} targetReference={reference} />);
  const add = screen.getByRole("button", { name: "添加孔" });
  for (let i = 0; i <= count; i++) fireEvent.click(add);
  expect(screen.getByRole("img", { name: "孔位预览" }).querySelectorAll("circle")).toHaveLength(count);
  expect(screen.getByText(/没有自动放置位置/)).toBeInTheDocument();
});

function saveStyle(offsetX: number) {
  const storage = window.localStorage;
  writeMagnetHolePatternLibrary(storage, readMagnetHolePatternLibrary(storage), [{
    id: "existing", name: "偏心孔",
    geometry: { diameter: 5, depth: 2, holes: [{ id: "h", offsetX, offsetY: 0 }] },
  }]);
}

it("跨会话变更后重新读取保留本地稿，未重新选择前不能覆盖或删除新版本", () => {
  window.localStorage.clear();
  saveStyle(2);
  render(<MagnetPostHoleEditor onClose={vi.fn()} apply={vi.fn()} />);
  const button = (name: string) => screen.getByRole("button", { name });
  fireEvent.click(button("样式"));
  const styles = screen.getByLabelText("样式库");
  fireEvent.change(styles, { target: { value: "existing" } });
  fireEvent.change(screen.getByLabelText("孔 1 X"), { target: { value: "1.5" } });
  fireEvent.click(button("重新读取"));
  expect(styles).toHaveValue("existing");
  saveStyle(3);
  fireEvent.click(button("覆盖样式"));
  expect(screen.getByRole("status")).toHaveTextContent("样式库已更新");
  fireEvent.click(button("重新读取"));
  expect(screen.getByLabelText("孔 1 X")).toHaveValue(1.5);
  expect(styles).toHaveValue("");
  expect(button("删除样式")).toBeDisabled();
  expect(button("覆盖样式")).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent("已保留编辑稿");
  fireEvent.change(screen.getByLabelText("样式名称"), { target: { value: "我的版本" } });
  fireEvent.click(button("另存为样式"));
  expect(readMagnetHolePatternLibrary(window.localStorage).items.map((item) => item.geometry.holes[0].offsetX))
    .toEqual([3, 1.5]);
});

it("独立样式库保存后可在模型编辑器读取，保存与应用互不触发", () => {
  const storage = window.localStorage;
  storage.clear();
  const first = render(<MagnetPostHoleEditor onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "添加孔" }));
  fireEvent.change(screen.getByLabelText("孔 1 X"), { target: { value: "4.25" } });
  fireEvent.click(screen.getByLabelText("自定义单孔孔深"));
  fireEvent.change(screen.getByLabelText("单孔孔深"), { target: { value: "1.5" } });
  fireEvent.change(screen.getByLabelText("样式名称"), { target: { value: "偏心孔" } });
  fireEvent.click(screen.getByRole("button", { name: "保存样式" }));
  expect(screen.getByRole("status")).toHaveTextContent("已保存样式");
  expect(screen.queryByRole("button", { name: "应用" })).toBeNull();
  const saved = readMagnetHolePatternLibrary(storage);
  first.unmount();
  const apply = vi.fn();
  render(<MagnetPostHoleEditor onClose={vi.fn()} apply={apply} />);
  fireEvent.click(screen.getByRole("button", { name: /^样式$/ }));
  fireEvent.change(screen.getByLabelText("样式库"), { target: { value: saved.items[0].id } });
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "应用" }));
  expect(apply).toHaveBeenCalledWith(expect.objectContaining({
    operation: "replace", pattern: expect.objectContaining({ holes: [
      expect.objectContaining({ offsetX: 4.25, offsetY: 0, depth: 1.5 }),
    ] }),
  }));
  expect(readMagnetHolePatternLibrary(storage)).toEqual(saved);
});

it("混合孔位要求指定样式，激活整盘前要求显式确认", () => {
  const reference = { shape: "circle" as const, width: 40, height: 40 };
  const pattern = { diameter: 5, depth: 2, holes: [] };
  const apply = vi.fn();
  render(<MagnetPostHoleEditor onClose={vi.fn()} apply={apply}
    preview={() => ({ status: "confirm", otherHoleCount: 2, replacesMagneticBaseHoles: true })}
    targets={[
      { id: "a", label: "第 1 行第 1 列", row: 0, column: 0, pattern, reference },
      { id: "b", label: "第 2 行第 1 列", row: 1, column: 0, reference,
        pattern: { ...pattern, holes: [{ id: "h", offsetX: 0, offsetY: 0 }] } },
    ]} />);
  const applyButton = screen.getByRole("button", { name: "应用到 2 个槽位" });
  expect(applyButton).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "以预览槽位为样式" }));
  expect(applyButton).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/启用整盘磁铁桩孔/));
  fireEvent.click(applyButton);
  expect(apply).toHaveBeenCalledWith(expect.objectContaining({ pattern, targetIds: ["a", "b"], confirmActivation: true }));
});

it("混合选区能直接清空或恢复，预览和提交不带入未保存样式", () => {
  const pattern = { diameter: 5, depth: 2, holes: [{ id: "h", offsetX: 0, offsetY: 0 }] };
  const defaultPattern = { ...pattern, holes: [{ id: "d", offsetX: 2, offsetY: 0 }] };
  const reference = { shape: "circle" as const, width: 40, height: 40 };
  const apply = vi.fn();
  const preview = vi.fn(() => ({ status: "ready" as const }));
  render(<MagnetPostHoleEditor apply={apply} preview={preview} onClose={vi.fn()} targets={[
    { id: "a", label: "槽位 1", reference, pattern, defaultPattern },
    { id: "b", label: "槽位 2", reference, pattern: { ...pattern, holes: [] }, defaultPattern },
  ]} />);
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  const radio = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));
  const x = () => screen.getByLabelText("孔 1 X");
  fireEvent.focus(x());
  fireEvent.change(x(), { target: { value: "4.25" } });
  fireEvent.blur(x());
  click("替换");
  radio("清空孔位");
  expect(preview).toHaveBeenLastCalledWith({ operation: "clear", targetIds: ["a", "b"] });
  expect(screen.queryByLabelText("孔 1 X")).toBeNull();
  expect(screen.getByRole("button", { name: "添加孔" })).toBeDisabled();
  radio("恢复默认");
  expect(x()).toHaveValue(2);
  expect(x()).toBeDisabled();
  click("应用到 2 个槽位");
  expect(apply).not.toHaveBeenCalled();
  click("继续编辑");
  radio("替换");
  expect(x()).toHaveValue(4.25);
  radio("恢复默认");
  click("应用到 2 个槽位");
  click("放弃并应用");
  expect(apply).toHaveBeenCalledExactlyOnceWith({
    operation: "restore", targetIds: ["a", "b"], confirmActivation: false,
  });
});

it("切换预览、清空重选和混合确认都保留手动编辑，撤销只改编辑稿", () => {
  const reference = { shape: "circle" as const, width: 40, height: 40 };
  const pattern = { diameter: 5, depth: 2, holes: [{ id: "h", offsetX: 0, offsetY: 0 }] };
  const apply = vi.fn();
  render(<MagnetPostHoleEditor apply={apply} onClose={vi.fn()} targets={[
    { id: "a", label: "槽位 1", reference, pattern },
    { id: "b", label: "槽位 2", reference, pattern: { ...pattern, holes: [] } },
  ]} />);
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  const preview = screen.getByRole("combobox", { name: /预览槽位/ });
  fireEvent.change(preview, { target: { value: "b" } });
  expect(screen.queryByLabelText("孔 1 X")).toBeNull();
  fireEvent.change(preview, { target: { value: "a" } });
  const input = screen.getByLabelText("孔 1 X");
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "4.25" } });
  fireEvent.blur(input);
  fireEvent.change(preview, { target: { value: "b" } });
  expect(screen.getByLabelText("孔 1 X")).toHaveValue(4.25);
  click("更改目标");
  click("清除选择");
  click("全选");
  expect(screen.getByRole("button", { name: "应用到 2 个槽位" })).toBeDisabled();
  click("以当前编辑稿为样式");
  expect(screen.getByLabelText("孔 1 X")).toHaveValue(4.25);
  expect(screen.getByRole("button", { name: "应用到 2 个槽位" })).toBeEnabled();
  click("撤销孔位编辑");
  expect(screen.getByLabelText("孔 1 X")).toHaveValue(0);
  expect(apply).not.toHaveBeenCalled();
});

it("切换样式前保护未保存的孔位、名称和本地撤销，明确放弃后才加载", () => {
  window.localStorage.clear();
  saveStyle(-2);
  const apply = vi.fn();
  render(<MagnetPostHoleEditor onClose={vi.fn()} apply={apply}
    initialPattern={{ diameter: 5, depth: 2, holes: [{ id: "h", offsetX: 0, offsetY: 0 }] }} />);
  const button = (name: string) => screen.getByRole("button", { name });
  fireEvent.click(button("样式"));
  const select = screen.getByLabelText("样式库");
  const choose = () => fireEvent.change(select, { target: { value: "existing" } });
  const x = screen.getByLabelText("孔 1 X");
  fireEvent.focus(x);
  fireEvent.change(x, { target: { value: "4.25" } });
  fireEvent.blur(x);
  choose();
  expect(x).toHaveValue(4.25);
  expect(select).toHaveValue("");
  fireEvent.click(button("继续编辑"));
  fireEvent.click(button("撤销孔位编辑"));
  expect(x).toHaveValue(0);
  fireEvent.change(screen.getByLabelText("样式名称"), { target: { value: "我的草稿" } });
  choose();
  expect(screen.getByLabelText("样式名称")).toHaveValue("我的草稿");
  fireEvent.click(button("放弃并切换"));
  expect(select).toHaveValue("existing");
  expect(screen.getByLabelText("样式名称")).toHaveValue("偏心孔");
  expect(x).toHaveValue(-2);
  expect(button("撤销孔位编辑")).toBeDisabled();
  expect(apply).not.toHaveBeenCalled();
});

it("关闭未保存编辑稿需要确认，局部撤销不触发模型应用", () => {
  const close = vi.fn();
  const apply = vi.fn();
  render(<MagnetPostHoleEditor onClose={close} apply={apply} />);
  fireEvent.click(screen.getByRole("button", { name: "添加孔" }));
  fireEvent.click(screen.getByRole("button", { name: "返回" }));
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "继续编辑" }));
  fireEvent.click(screen.getByRole("button", { name: "撤销孔位编辑" }));
  expect(screen.queryByLabelText("孔 1 X")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "返回" }));
  expect(close).toHaveBeenCalledOnce();
  expect(apply).not.toHaveBeenCalled();
});

it("目标面板按需展开，清除选择会拦截应用并更新按钮", () => {
  const reference = { shape: "circle" as const, width: 40, height: 40 };
  const pattern = { diameter: 5, depth: 2, holes: [] };
  const apply = vi.fn();
  render(<MagnetPostHoleEditor apply={apply} onClose={vi.fn()} targets={[
    { id: "a", label: "槽位 1", reference, pattern },
    { id: "b", label: "槽位 2", reference, pattern },
  ]} />);
  expect(screen.queryByRole("checkbox", { name: "槽位 1" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "更改目标" }));
  expect(screen.getByRole("checkbox", { name: "槽位 1" })).toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "清除选择" }));
  expect(screen.getByRole("button", { name: "应用孔位" })).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox", { name: "槽位 2" }));
  fireEvent.click(screen.getByRole("button", { name: "完成选择" }));
  fireEvent.click(screen.getByRole("button", { name: "应用到 1 个槽位" }));
  expect(apply).toHaveBeenCalledWith(expect.objectContaining({ pattern, targetIds: ["b"] }));
});

it("批量启用定位未选中槽的孔，编辑稿自身重叠时指出冲突孔号", () => {
  const reference = { shape: "circle" as const, width: 40, height: 40 };
  const pattern = { diameter: 5, depth: 2, holes: [{ id: "a", offsetX: 0, offsetY: 0 }] };
  const apply = vi.fn();
  render(<MagnetPostHoleEditor apply={apply} onClose={vi.fn()} preselectedTargetIds={["a"]}
    preview={() => ({ status: "invalid", message: "孔口越界", locations: [{ slotId: "b", holeNumber: 2 }] })}
    targets={[
      { id: "a", label: "槽位 1", pattern, reference },
      { id: "b", label: "槽位 2", pattern, reference },
    ]} />);
  expect(screen.getByRole("alert")).toHaveTextContent(/槽位 2.*孔 2.*未选中.*孔口越界/);
  fireEvent.click(screen.getByRole("button", { name: "添加孔" }));
  fireEvent.change(screen.getByLabelText("孔 2 X"), { target: { value: "0" } });
  expect(screen.getByRole("alert")).toHaveTextContent(/孔 1.*孔 2.*隔墙/);
  expect(screen.getByRole("button", { name: "应用到 1 个槽位" })).toBeDisabled();
  expect(apply).not.toHaveBeenCalled();
});

it("单底盘不显示批量目标和预览控件，校验错误直接出现在页脚", () => {
  render(<MagnetPostHoleEditor singlePart apply={vi.fn()} onClose={vi.fn()}
    preview={() => ({ status: "invalid", message: "底壁不足" })}
    targets={[{ id: "base", label: "当前底盘",
      reference: { shape: "circle", width: 40, height: 40 },
      pattern: { diameter: 5, depth: 2, holes: [] } }]} />);
  expect(screen.queryByRole("button", { name: "更改目标" })).toBeNull();
  expect(screen.queryByLabelText("预览槽位")).toBeNull();
  expect(screen.getByRole("alert")).toHaveTextContent("底壁不足");
  expect(screen.getByRole("button", { name: "应用到当前底盘" })).toBeDisabled();
});

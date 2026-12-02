import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import MagnetPostHoleEditor from "./MagnetPostHoleEditor";
import { readMagnetHolePatternLibrary } from "@/lib/magnet-hole-pattern-library";

it("独立样式库保存后可在模型编辑器读取，保存与应用互不触发", () => {
  const storage = window.localStorage;
  storage.clear();
  const first = render(<MagnetPostHoleEditor onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "添加孔" }));
  fireEvent.change(screen.getByLabelText("孔 1 X"), { target: { value: "4.25" } });
  fireEvent.click(screen.getByLabelText("自定义单孔孔深"));
  fireEvent.change(screen.getByLabelText("单孔孔深"), { target: { value: "1.5" } });
  fireEvent.change(screen.getByLabelText("样式名称"), { target: { value: "偏心孔" } });
  fireEvent.click(screen.getByRole("button", { name: "另存" }));
  expect(screen.getByRole("status")).toHaveTextContent("已保存样式");
  expect(screen.queryByRole("button", { name: "应用" })).toBeNull();
  const saved = readMagnetHolePatternLibrary(storage);
  first.unmount();
  const apply = vi.fn();
  render(<MagnetPostHoleEditor onClose={vi.fn()} apply={apply} />);
  fireEvent.change(screen.getByLabelText("样式库"), { target: { value: saved.items[0].id } });
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "应用" }));
  expect(apply).toHaveBeenCalledWith(expect.objectContaining({ holes: [
    expect.objectContaining({ offsetX: 4.25, offsetY: 0, depth: 1.5 }),
  ] }), expect.objectContaining({ operation: "replace" }));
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
  const applyButton = screen.getByRole("button", { name: "应用" });
  expect(applyButton).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "以预览槽位为样式" }));
  expect(applyButton).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/启用整盘磁铁桩孔/));
  fireEvent.click(applyButton);
  expect(apply).toHaveBeenCalledWith(pattern, expect.objectContaining({ targetIds: ["a", "b"], confirmActivation: true }));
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

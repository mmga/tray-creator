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
  ] }));
  expect(readMagnetHolePatternLibrary(storage)).toEqual(saved);
});

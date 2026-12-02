import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MagnetPatternEditor from "@/components/MagnetPatternEditor";
import { useCustomLayout } from "@/hooks/useCustomLayout";
import { CUSTOM_LAYOUT_DEFAULTS, createDefaultBottomHollowingParams } from "@/lib/custom-config";
import { createFreeSlotInstance } from "@/lib/slot-instance-factory";
import { buildCurrentParamArtifact } from "@/lib/current-param-artifact-encoder";
import { readDraftParamArtifact } from "@/lib/historical-param-artifact-reader";
import type { CustomLayoutParams } from "@/types/custom-tray";

function tray(): CustomLayoutParams {
  return {
    ...CUSTOM_LAYOUT_DEFAULTS,
    slots: [
      createFreeSlotInstance({ id: "a", x: 30, y: 40, width: 40 }),
      createFreeSlotInstance({ id: "b", x: 100, y: 40, width: 60, height: 32, rotation: 90 }),
    ],
    bottomHollowing: {
      ...createDefaultBottomHollowingParams(),
      enabled: true,
      magnetsBySlotId: { a: [{ id: "original", offsetX: 0, offsetY: 0 }], b: [] },
    },
  };
}

describe("磁铁孔样式", () => {
  beforeEach(() => window.localStorage.clear());

  it("独立保存样式，重新打开后可批量应用并显式确认更新整盘规格", () => {
    const model = {
      persistedParams: tray(),
      contouredFootprintState: { status: "inactive" as const },
      applyMagnetPattern: vi.fn(() => null),
    };
    const onClose = vi.fn();
    const library = render(<MagnetPatternEditor model={model} slotIds={[]} onClose={onClose} />);
    fireEvent.change(screen.getByLabelText("孔 1 X"), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText("磁铁孔径（mm）"), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText("样式名称"), { target: { value: "偏心孔" } });
    fireEvent.click(screen.getByRole("button", { name: "另存为样式" }));
    expect(screen.getByRole("status")).toHaveTextContent("已保存「偏心孔」");
    expect(model.applyMagnetPattern).not.toHaveBeenCalled();
    const option = screen.getByRole<HTMLOptionElement>("option", { name: /偏心孔/ });
    library.unmount();

    render(<MagnetPatternEditor model={model} slotIds={["a", "b"]} onClose={onClose} />);
    fireEvent.change(screen.getByLabelText("已保存样式"), { target: { value: option.value } });
    const apply = screen.getByRole("button", { name: "应用到当前托盘" });
    expect(apply).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /更新整盘孔径和孔深/ }));
    fireEvent.click(apply);
    expect(model.applyMagnetPattern).toHaveBeenCalledWith(["a", "b"], {
      magnetDiameter: 4, magnetDepth: 2, offsets: [{ offsetX: 4, offsetY: 0 }],
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("批量校验失败保持原参数，成功后一次撤销恢复全部槽位", () => {
    const { result } = renderHook(() => useCustomLayout());
    act(() => result.current.setParams(tray()));
    const original = result.current.persistedParams;
    act(() => {
      expect(result.current.applyMagnetPattern(["a", "b"], {
        magnetDiameter: 5, magnetDepth: 2, offsets: [{ offsetX: 25, offsetY: 0 }],
      })).toContain("超出槽位轮廓");
    });
    expect(result.current.persistedParams).toEqual(original);
    act(() => {
      expect(result.current.applyMagnetPattern(["a", "b"], {
        magnetDiameter: 5, magnetDepth: 2, offsets: [{ offsetX: 4, offsetY: 0 }],
      })).toBeNull();
    });
    const { a, b } = result.current.persistedParams.bottomHollowing!.magnetsBySlotId;
    expect(a[0].id).not.toBe(b[0].id);
    expect([a[0].offsetX, b[0].offsetX]).toEqual([4, 4]);
    const holes = result.current.bottomHollowingLayout.holes;
    expect(holes[1].x - holes[0].x).toBeCloseTo(66);
    expect(holes[1].y - holes[0].y).toBeCloseTo(4);
    act(() => result.current.undo());
    expect(result.current.persistedParams).toEqual(original);
  });

  it("零孔样式只清空目标槽位，托盘参数独立保留结果", () => {
    const { result } = renderHook(() => useCustomLayout());
    act(() => result.current.setParams(tray()));
    act(() => {
      expect(result.current.applyMagnetPattern(["a"], {
        magnetDiameter: 3, magnetDepth: 1, offsets: [],
      })).toBeNull();
    });
    const artifact = buildCurrentParamArtifact({ mode: "custom", params: result.current.persistedParams });
    const standalone = readDraftParamArtifact(JSON.parse(JSON.stringify(artifact)), "custom");
    expect(standalone.bottomHollowing).toMatchObject({
      magnetDiameter: 5, magnetDepth: 2, magnetsBySlotId: { a: [], b: [] },
    });
  });
});

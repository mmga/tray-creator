import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { GridLayoutPreview } from "@/components/GridLayoutPreview";
import {
  createOldWorldGridSlotSnapshot,
  DEFAULT_TRAY_PARAMS,
} from "@/lib/grid-config";

describe("GridLayoutPreview", () => {
  it("独立轴间距按实际圆角只标红四角槽，单行和单槽不重复", () => {
    const params = { ...DEFAULT_TRAY_PARAMS,
      ...createOldWorldGridSlotSnapshot({ id: "old-world-25x50", name: "矩形", width: 25, height: 50 }),
      rows: 3, columns: 4, spacingIndependent: true, spacingX: 1, spacingY: 1.5, cornerRadius: 5 };
    const { container, rerender } = render(<GridLayoutPreview params={params} />);
    const marked = () => container.querySelectorAll('rect[fill="#ef4444"]');
    expect(marked()).toHaveLength(4);
    for (const [rows, columns, count] of [[1, 4, 2], [3, 1, 2], [1, 1, 1]]) {
      rerender(<GridLayoutPreview params={{ ...params, rows, columns }} />);
      expect(marked()).toHaveLength(count);
    }
    rerender(<GridLayoutPreview params={{ ...params, spacingY: 3 }} />);
    expect(marked()).toHaveLength(0);
  });

  it("按模型孔位和孔径绘制只读标记", () => {
    const { container } = render(<GridLayoutPreview params={{
      ...DEFAULT_TRAY_PARAMS, rows: 1, columns: 1, baseHoleStructure: "magnet-post-hole",
      magnetPostHoles: {
        schemaVersion: 1,
        defaultPattern: { diameter: 5, depth: 2, holes: [{ id: "h", offsetX: 2, offsetY: 3, diameter: 4 }] },
        overridesByTargetId: {},
      },
    }} />);
    const slot = container.querySelector('circle[fill="#eab308"]')!;
    const layer = container.querySelector('[aria-label="磁铁桩孔"]');
    const hole = layer?.querySelector("circle");
    expect(layer).toHaveAttribute("pointer-events", "none");
    expect(hole).toHaveAttribute("r", "2");
    expect(Number(hole?.getAttribute("cx")) - Number(slot.getAttribute("cx"))).toBeCloseTo(2);
    expect(Number(hole?.getAttribute("cy")) - Number(slot.getAttribute("cy"))).toBeCloseTo(-3);
  });

  it("shows the removed island only when both effective spacings are zero", () => {
    const { container, rerender } = render(
      <GridLayoutPreview
        params={{
          ...DEFAULT_TRAY_PARAMS,
          rows: 2,
          columns: 2,
          spacing: 0,
        }}
      />,
    );

    expect(container.querySelector("[data-grid-island-cut]")).toBeInTheDocument();

    rerender(
      <GridLayoutPreview
        params={{
          ...DEFAULT_TRAY_PARAMS,
          rows: 2,
          columns: 2,
          spacingIndependent: true,
          spacingX: 0,
          spacingY: 0.1,
        }}
      />,
    );

    expect(container.querySelector("[data-grid-island-cut]")).not.toBeInTheDocument();
  });

  it("uses nominal Old World base pitch for zero-spacing ranked arrays", () => {
    const { container, getByText } = render(
      <GridLayoutPreview
        params={{
          ...DEFAULT_TRAY_PARAMS,
          ...createOldWorldGridSlotSnapshot({
            id: "old-world-25x25",
            name: "旧世界 25×25mm",
            width: 25,
            height: 25,
          }),
          rows: 1,
          columns: 2,
          spacing: 0,
        }}
      />,
    );

    const slots = [...container.querySelectorAll('rect[fill="#eab308"]')];
    const firstX = Number(slots[0]?.getAttribute("x"));
    const secondX = Number(slots[1]?.getAttribute("x"));

    expect(secondX - firstX).toBeCloseTo(25, 5);
    expect(getByText("51.0 × 26.0 mm")).toBeInTheDocument();
  });

  it("renders Old World slots as rectangles instead of circles", () => {
    const { container } = render(
      <GridLayoutPreview
        params={{
          ...DEFAULT_TRAY_PARAMS,
          ...createOldWorldGridSlotSnapshot({
            id: "old-world-30x60",
            name: "旧世界 30×60mm",
            width: 30,
            height: 60,
          }),
          dualMagneticBaseHoles: true,
          rows: 1,
          columns: 2,
        }}
      />,
    );

    expect(container.querySelectorAll('circle[fill="#eab308"]')).toHaveLength(0);
    expect(container.querySelectorAll('rect[fill="#eab308"]')).toHaveLength(2);
    const plates = container.querySelectorAll('[aria-label="内嵌铁片"] circle');
    expect(plates).toHaveLength(4);
    expect(Number(plates[0].getAttribute("cy")) - Number(plates[1].getAttribute("cy"))).toBeCloseTo(30);
    expect(plates[0]).toHaveAttribute("r", "12.6");
  });

  it("uses box outer dimensions and renders its usable opening", () => {
    const { container } = render(
      <GridLayoutPreview
        params={{
          ...DEFAULT_TRAY_PARAMS,
          rows: 1,
          columns: 1,
          stackableBox: {
            ...DEFAULT_TRAY_PARAMS.stackableBox!,
            enabled: true,
            outerWidth: 120,
            outerDepth: 100,
            outerHeight: 50,
          },
        }}
      />,
    );

    expect(container.querySelector('[data-box-frame="true"]')).toBeTruthy();
    const usableArea = container.querySelector('[data-box-usable-area="true"]');
    expect(usableArea?.getAttribute("x")).toBe("8");
    expect(usableArea?.getAttribute("width")).toBe("104");
    expect(container.textContent).toContain("120.0 × 100.0 mm");
  });
});

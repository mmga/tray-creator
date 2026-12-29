import type { TrayParams } from "@/types/tray";

type GridLayout = Pick<TrayParams, "columns" | "rows" | "basePlateOnly">;

export function gridLayoutName({ columns, rows, basePlateOnly }: GridLayout): string {
  return `${columns}x${rows}${basePlateOnly ? "_plate" : ""}`;
}

/**
 * 根据自定义托盘参数生成 STL 文件名。
 */
export function generateCustomSTLFilename(
  width: number,
  depth: number,
  slotCount: number,
): string {
  return `tray_custom_${width}x${depth}_${slotCount}slots.stl`;
}

/**
 * 生成网格堆叠盒体的 body / lid STL 文件名。
 */
export function generateGridBoxSTLFilename(
  width: number,
  depth: number,
  height: number,
  layout: GridLayout,
  part: "body" | "lid",
): string {
  return `box_grid_${width}x${depth}x${height}_${gridLayoutName(layout)}_${part}.stl`;
}

/**
 * 生成自由布局堆叠盒体的 body / lid STL 文件名。
 */
export function generateCustomBoxSTLFilename(
  width: number,
  depth: number,
  height: number,
  slotCount: number,
  part: "body" | "lid",
): string {
  return `box_custom_${width}x${depth}x${height}_${slotCount}slots_${part}.stl`;
}

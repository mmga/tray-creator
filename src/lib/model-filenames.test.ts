import { describe, expect, it } from "vitest";
import {
  generateCustomBoxSTLFilename,
  generateCustomSTLFilename,
  generateGridBoxSTLFilename,
  gridLayoutName,
} from "@/lib/model-filenames";

describe("model filenames", () => {
  it("generates stable filenames for grid and custom exports", () => {
    expect(gridLayoutName({ columns: 3, rows: 4, basePlateOnly: false })).toBe("3x4");
    expect(generateCustomSTLFilename(120, 90, 5)).toBe(
      "tray_custom_120x90_5slots.stl",
    );
  });

  it("generates body and lid filenames for box exports", () => {
    const layout = { columns: 3, rows: 2, basePlateOnly: false };
    expect(generateGridBoxSTLFilename(200, 150, 50, layout, "body")).toBe(
      "box_grid_200x150x50_3x2_body.stl",
    );
    expect(generateGridBoxSTLFilename(200, 150, 50, layout, "lid")).toBe(
      "box_grid_200x150x50_3x2_lid.stl",
    );
    expect(generateGridBoxSTLFilename(200, 150, 50, { ...layout, basePlateOnly: true }, "body")).toBe(
      "box_grid_200x150x50_3x2_plate_body.stl",
    );
    expect(generateCustomBoxSTLFilename(200, 150, 50, 4, "body")).toBe(
      "box_custom_200x150x50_4slots_body.stl",
    );
    expect(generateCustomBoxSTLFilename(200, 150, 50, 4, "lid")).toBe(
      "box_custom_200x150x50_4slots_lid.stl",
    );
  });
});

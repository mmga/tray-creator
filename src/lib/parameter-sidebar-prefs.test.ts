import { afterEach, describe, expect, it, vi } from "vitest";
import {
  commitParameterSidebarPreference,
  getParameterSidebarPreferencesSnapshot,
  parameterSidebarStorageKey,
  readParameterSidebarPreferences,
  writeParameterSidebarPreferences,
} from "@/lib/parameter-sidebar-prefs";

describe("parameter-sidebar-prefs", () => {
  afterEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("往返读写并按模式隔离", () => {
    writeParameterSidebarPreferences("custom", { manufacturing: false });
    writeParameterSidebarPreferences("grid", { manufacturing: true });

    expect(readParameterSidebarPreferences("custom", ["manufacturing"])).toEqual({
      manufacturing: false,
    });
    expect(readParameterSidebarPreferences("grid", ["manufacturing"])).toEqual({
      manufacturing: true,
    });
    expect(parameterSidebarStorageKey("custom")).toBe(
      "tray-creator:parameter-sidebar:custom:v1",
    );
  });

  it("写入单个组时保留当前不可见的组偏好", () => {
    window.localStorage.setItem(
      parameterSidebarStorageKey("custom"),
      JSON.stringify({ box: false, manufacturing: true }),
    );

    commitParameterSidebarPreference("custom", "manufacturing", false);

    expect(JSON.parse(window.localStorage.getItem(parameterSidebarStorageKey("custom"))!)).toEqual({
      box: false,
      manufacturing: false,
    });
    expect(readParameterSidebarPreferences("custom", ["manufacturing"])).toEqual({
      manufacturing: false,
    });
  });

  it("只接受已登记的可折叠组和布尔值", () => {
    window.localStorage.setItem(
      parameterSidebarStorageKey("custom"),
      JSON.stringify({ manufacturing: true, unknown: true, layout: "yes" }),
    );

    expect(readParameterSidebarPreferences("custom", ["manufacturing", "layout"])).toEqual({
      manufacturing: true,
    });
  });

  it("非法 JSON 和不可用存储回退到空偏好", () => {
    window.localStorage.setItem(parameterSidebarStorageKey("custom"), "{");
    expect(readParameterSidebarPreferences("custom", ["manufacturing"])).toEqual({});

    window.localStorage.setItem(parameterSidebarStorageKey("custom"), "[]");
    expect(readParameterSidebarPreferences("custom", ["manufacturing"])).toEqual({});

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readParameterSidebarPreferences("custom", ["manufacturing"])).toEqual({});
  });

  it("写入失败时的内存偏好可连续更新，并在可见组变化时保留", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    commitParameterSidebarPreference("custom", "manufacturing", true);
    expect(getParameterSidebarPreferencesSnapshot("custom", "box|manufacturing")).toEqual({ manufacturing: true });

    commitParameterSidebarPreference("custom", "box", true);
    expect(getParameterSidebarPreferencesSnapshot("custom", "box|manufacturing")).toEqual({ box: true, manufacturing: true });
    expect(getParameterSidebarPreferencesSnapshot("custom", "manufacturing")).toEqual({ manufacturing: true });

    commitParameterSidebarPreference("custom", "manufacturing", false);
    expect(getParameterSidebarPreferencesSnapshot("custom", "box|manufacturing")).toEqual({ box: true, manufacturing: false });
    expect(getParameterSidebarPreferencesSnapshot("grid", "manufacturing")).toEqual({});
  });
});

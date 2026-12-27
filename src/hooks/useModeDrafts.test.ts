import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_TRAY_PARAMS } from "@/lib/grid-config";
import * as encoder from "@/lib/current-param-artifact-encoder";
import * as snapshots from "@/lib/mode-param-snapshot";
import { buildDraftBackup, getDraft, prepareDraftRestore } from "@/lib/local-drafts";
import { ToastProvider } from "./useToast";
import { useModeDrafts } from "./useModeDrafts";

function setup() {
  return renderHook((rows: number) => useModeDrafts({
    mode: "grid", params: { ...DEFAULT_TRAY_PARAMS, rows },
  }), { initialProps: 2, wrapper: ToastProvider });
}

describe("草稿绑定与编辑快照", () => {
  beforeEach(() => {
    localStorage.clear();
    let id = 0;
    vi.spyOn(crypto, "randomUUID").mockImplementation(() => `grid-${++id}`);
  });

  it("未绑定时的编辑跳过复制与序列化，保存后仍能跟踪未保存修改", () => {
    const serialize = vi.spyOn(encoder, "serializeCurrentParamArtifact");
    const capture = vi.spyOn(snapshots, "captureModeParamSnapshot");
    const { result, rerender } = setup();
    rerender(3);
    expect(capture).not.toHaveBeenCalled();
    expect(serialize).not.toHaveBeenCalled();
    act(() => result.current.saveAsNewDraft("行数"));
    const id = result.current.currentDraftId!;
    expect(getDraft("grid", id)?.paramFile.params.rows).toBe(3);
    expect(result.current.hasUnsavedChanges).toBe(false);
    capture.mockClear();
    rerender(4);
    expect(capture).not.toHaveBeenCalled();
    expect(result.current.hasUnsavedChanges).toBe(true);
    rerender(3);
    expect(result.current.hasUnsavedChanges).toBe(false);
    rerender(5);
    act(() => result.current.saveCurrentDraft());
    expect(result.current.hasUnsavedChanges).toBe(false);
    expect(getDraft("grid", id)?.item.title).toBe("行数");
    expect(getDraft("grid", id)?.paramFile.params.rows).toBe(5);
  });

  it("恢复副本不切换当前草稿，只有明确加载才绑定新编号", () => {
    const { result, rerender } = setup();
    act(() => result.current.saveAsNewDraft("模板"));
    const original = result.current.currentDraftId!;
    rerender(4);
    prepareDraftRestore("grid", buildDraftBackup("grid")).restore();
    const copy = result.current.getDraftList().find(item => item.id !== original)!;
    const prepared = result.current.prepareDraftLoad(copy.id)!;
    expect(prepared.snapshot.params.rows).toBe(2);
    expect(result.current.currentDraftId).toBe(original);
    expect(result.current.hasUnsavedChanges).toBe(true);
    act(() => result.current.commitLoadedDraftBinding(prepared));
    expect(result.current.currentDraftId).toBe(copy.id);
  });
});

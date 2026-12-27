import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_TRAY_PARAMS } from "@/lib/grid-config";
import { buildDraftBackup, createDraft, listDrafts, MAX_DRAFTS_PER_MODE } from "@/lib/local-drafts";
import { browserDownloadPort } from "@/lib/download-port";
import { DraftBackupControls } from "./DraftBackupControls";

function selectFile(value: unknown) {
  const file = new File([JSON.stringify(value)], "草稿.json", { type: "application/json" });
  fireEvent.change(screen.getByLabelText("选择草稿备份文件"), { target: { files: [file] } });
}

describe("草稿备份和恢复预览", () => {
  beforeEach(() => {
    localStorage.clear();
    let id = 0;
    vi.spyOn(crypto, "randomUUID").mockImplementation(() => `grid-${++id}`);
    createDraft("原稿", { mode: "grid", params: DEFAULT_TRAY_PARAMS });
  });

  it("导出整个模式，选择文件后先预览，取消后同一文件可重新选取", async () => {
    const download = vi.spyOn(browserDownloadPort, "downloadBlob").mockImplementation(() => {});
    const onRestored = vi.fn();
    render(<DraftBackupControls mode="grid" count={1} onRestored={onRestored} />);
    fireEvent.click(screen.getByRole("button", { name: "备份全部" }));
    expect(download).toHaveBeenCalledWith(expect.any(Blob), expect.stringMatching(/^tray-grid-drafts-.*\.json$/));
    const data = buildDraftBackup("grid");
    selectFile(data);
    expect(await screen.findByText("原稿")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "取消恢复" }));
    expect(onRestored).not.toHaveBeenCalled();
    expect(listDrafts("grid")).toHaveLength(1);
    selectFile(data);
    fireEvent.click(await screen.findByRole("button", { name: "确认恢复" }));
    expect(onRestored).toHaveBeenCalledOnce();
    expect(listDrafts("grid")).toHaveLength(2);
    expect(screen.getByRole("status")).toHaveTextContent("已新增 1 份草稿");
  });

  it("跨模式、格式错误、文件过大和名额不足时均不允许提交", async () => {
    const onRestored = vi.fn();
    render(<DraftBackupControls mode="grid" count={MAX_DRAFTS_PER_MODE} onRestored={onRestored} />);
    const data = buildDraftBackup("grid");
    selectFile({ ...data, mode: "custom" });
    expect(await screen.findByRole("alert")).toHaveTextContent("模式不匹配");
    selectFile(null);
    expect(await screen.findByText(/请选择草稿备份文件/)).toBeVisible();
    fireEvent.change(screen.getByLabelText("选择草稿备份文件"), { target: { files: [{ size: 17 * 1024 * 1024 }] } });
    expect(await screen.findByText(/备份文件不能超过/)).toBeVisible();
    selectFile(data);
    expect(await screen.findByRole("button", { name: "确认恢复" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("剩余名额不足");
    expect(onRestored).not.toHaveBeenCalled();
    expect(listDrafts("grid")).toHaveLength(1);
  });
});

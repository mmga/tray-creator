"use client";

import { useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { browserDownloadPort } from "@/lib/download-port";
import { readJsonFile } from "@/lib/param-io";
import {
  buildDraftBackup, formatDraftTime, MAX_DRAFTS_PER_MODE, prepareDraftRestore,
  type DraftMode, type DraftRestorePreview,
} from "@/lib/local-drafts";

const MAX_BACKUP_BYTES = 16 * 1024 * 1024;

export function DraftBackupControls({ mode, count, onRestored }: {
  mode: DraftMode;
  count: number;
  onRestored: () => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [preview, setPreview] = useState<DraftRestorePreview | null>(null);
  const [feedback, setFeedback] = useState<{ error: boolean; message: string } | null>(null);
  const available = MAX_DRAFTS_PER_MODE - count;

  function reportError(error: unknown) {
    setFeedback({ error: true, message: error instanceof Error ? error.message : "草稿操作失败" });
  }

  function backup() {
    try {
      const data = buildDraftBackup(mode);
      const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
      if (blob.size > MAX_BACKUP_BYTES) throw new Error("备份超过 16 MiB，请分份导出草稿");
      const date = formatDraftTime(new Date().toISOString()).slice(0, 10);
      browserDownloadPort.downloadBlob(blob, `tray-${mode}-drafts-${date}.json`);
      setFeedback({ error: false, message: `已生成 ${data.drafts.length} 份草稿的备份文件` });
    } catch (error) {
      reportError(error);
    }
  }

  async function openBackup(file: File) {
    setReading(true);
    setFeedback(null);
    try {
      const data = await readJsonFile(file, MAX_BACKUP_BYTES, "备份");
      setPreview(prepareDraftRestore(mode, data));
    } catch (error) {
      reportError(error);
    } finally {
      setReading(false);
    }
  }

  function restore() {
    if (!preview) return;
    try {
      const restored = preview.restore();
      setPreview(null);
      setFeedback({ error: false, message: `已新增 ${restored} 份草稿，当前编辑内容已保留` });
      onRestored();
    } catch (error) {
      reportError(error);
    }
  }

  return (
    <div className="space-y-2 text-xs">
      <input type="file" ref={fileInput} hidden aria-label="选择草稿备份文件" accept=".json,application/json"
        onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void openBackup(file);
        }} />
      {preview ? (
        <section aria-label="恢复预览" className="space-y-2 rounded border border-[#5a4a2a] bg-[#1f1a12] p-3">
          <h3 className="font-semibold text-primary">将新增 {preview.titles.length} 份草稿</h3>
          <ol className="max-h-28 list-decimal space-y-1 overflow-y-auto pl-5">
            {preview.titles.map((title, index) => <li key={index} className="break-all">{title}</li>)}
          </ol>
          <p className="leading-relaxed text-muted-foreground">同名草稿会加上“副本”标记。已有草稿和当前编辑内容都会保留。</p>
          {available < preview.titles.length && (
            <p role="alert" className="text-red-300">还可添加 {available} 份，剩余名额不足。</p>
          )}
          <div className="flex justify-end gap-2">
            <Button autoFocus size="sm" variant="ghost" onClick={() => { setPreview(null); setFeedback(null); }}>取消恢复</Button>
            <Button size="sm" disabled={available < preview.titles.length} onClick={restore}>确认恢复</Button>
          </div>
        </section>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" size="sm" className="border-[#3d372e] bg-[#1c1a16] text-xs"
            disabled={!count || reading} onClick={backup}>
            <Download aria-hidden="true" />备份全部
          </Button>
          <Button variant="outline" size="sm" className="border-[#3d372e] bg-[#1c1a16] text-xs"
            disabled={reading} onClick={() => fileInput.current?.click()}>
            <Upload aria-hidden="true" />{reading ? "正在检查…" : "恢复备份"}
          </Button>
        </div>
      )}
      {feedback && (
        <p role={feedback.error ? "alert" : "status"} className={feedback.error ? "break-all text-red-300" : "text-[#a8d49a]"}>
          {feedback.message}
        </p>
      )}
    </div>
  );
}
